import { expect, test, type Page } from "@playwright/test";
import type { Order, StockMovement } from "../src/types";
import { anniversary } from "../src/utils/billing";
import { storeDay } from "../src/utils/storeTime";
import { openFixture } from "./fixture";
import { admin, base } from "./shop";
import { prepare } from "./till";

for (const locale of ["ar", "en"] as const) {
  test("a paid ticket survives a lost reply, duplicate tab, grace cutoff and renewal · " + locale, async ({ page, context, request, baseURL }) => {
    const ar = locale === "ar";
    const { session, owner, product, headers, drawer } = await prepare(request, page);
    const tenant = session.tenant.id;
    const platform = await admin(request);
    const path = base + "/admin/tenants/" + tenant;
    const terms = async () => {
      const r = await request.get(path + "/subscription", { headers: platform });
      expect(r.ok()).toBeTruthy();
      return (await r.json()).data;
    };
    const initial = await terms();
    expect(initial).toMatchObject({ status: "active", revision: 1, billingInterval: "monthly", access: { mode: "full" } });
    expect(owner.companyCode).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
    // Move only this synthetic shop's deadlines. Laravel still decides access and processes the renewal.
    const grace = (active: boolean) => {
      const db = openFixture(baseURL);
      try {
        const result = db.prepare(`UPDATE platform_subscriptions SET
          starts_at = datetime('now', '-32 days'), current_period_starts_at = datetime('now', '-32 days'),
          current_period_ends_at = datetime('now', '-1 day'), renews_at = datetime('now', '-1 day'),
          grace_ends_at = datetime('now', ?)
          WHERE id = ? AND tenant_id = ? AND revision = 1 AND status = 'active'
            AND EXISTS (SELECT 1 FROM tenants WHERE id = platform_subscriptions.tenant_id AND company_code = ?
              AND owner_email = ? AND billing_managed = 1 AND status = 'active')`)
          .run(active ? "+1 day" : "-1 minute", initial.id, tenant, owner.companyCode, owner.companyCode + "@example.test");
        expect(result.changes).toBe(1);
      } finally { db.close(); }
    };
    grace(true);
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    await page.reload();
    await expect(page.getByTestId("access-notice")).toContainText(ar ? "تنتهي مهلة السداد" : "Grace period ends");
    await expect(page.locator(".till-lines article")).toHaveCount(1);
    const popup = page.waitForEvent("popup");
    await page.evaluate(() => { window.open("about:blank", "_blank"); });
    const duplicate = await popup;
    const draftId = (tab: Page) => tab.evaluate(() => {
      const name = Object.keys(sessionStorage).find(k => k.endsWith(".counter.draft"));
      return name && JSON.parse(sessionStorage.getItem(name)!).ticketId;
    });
    const ticketId = await draftId(page);
    expect(ticketId).toBeTruthy();
    expect(await draftId(duplicate)).toBe(ticketId);
    await page.locator("#cash-received").fill("10.00");
    await expect(page.getByTestId("change-due")).toContainText("7.00");

    const writes: string[] = [];
    let sale!: Order;
    await context.route("**/api/v1/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      writes.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      sale = (await response.json()).data;
      await route.abort("failed");
    });
    const lookup = "**/orders/checkout-result?*";
    await context.route(lookup, route => route.abort("failed"));
    await page.locator(".pos-action-primary").click();
    const waiting = ar ? "بانتظار تأكيد البيع" : "Sale awaiting confirmation";
    await expect(page.getByRole("dialog")).toContainText(waiting);
    expect(sale).toMatchObject({ total: 3, payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }] });
    const saved = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => key.endsWith(".pending"))?.[1]);
    const pending = await saved();
    expect(pending).toBeTruthy();
    const key = JSON.parse(pending!).idempotencyKey;
    expect(key).toBeTruthy();
    expect(writes).toEqual([key]);

    grace(false);
    await duplicate.goto("/pos");
    await expect(duplicate.getByTestId("paused-receipts")).toBeAttached();
    await expect(duplicate.locator(".pos-action-primary")).toHaveCount(0);
    await expect(duplicate.getByRole("dialog")).toContainText(waiting);
    await duplicate.keyboard.press("F8");
    expect(await saved()).toEqual(pending);
    expect(writes).toEqual([key]);
    await duplicate.close();

    const expired = await terms();
    expect(expired.access).toMatchObject({ mode: "restricted", reason: "expired" });
    const today = storeDay(undefined, expired.access.serverTime);
    const renewal = await request.post(path + "/renew", {
      headers: { ...platform, "Idempotency-Key": crypto.randomUUID() },
      data: { planId: expired.planId, billingInterval: expired.billingInterval, rate: expired.rate,
        revision: expired.revision, reason: "Renew after the grace period", expectedEarly: false,
        expectedPeriodStart: today, expectedPeriodEnd: anniversary(today, expired.billingInterval) },
    });
    expect(renewal.ok(), await renewal.text()).toBeTruthy();
    expect((await renewal.json()).data.access.mode).toBe("full");
    await context.unroute(lookup);
    const recovered = page.waitForResponse(r => r.url().includes("/orders/checkout-result?") && r.ok());
    const proofUrl = new URL("/api/v1/orders/checkout-result", page.url()).href;
    const verified = page.waitForResponse(r => r.url() === proofUrl && r.request().method() === "POST");
    await page.reload();
    const [result, proof] = await Promise.all([recovered, verified]);
    expect(result.request().headers()["idempotency-key"]).toBe(key);
    expect((await result.json()).data.id).toBe(sale.id);
    expect(proof.status()).toBe(200);
    expect(proof.request().headers()["idempotency-key"]).toBe(key);
    expect((await proof.json()).data.matchedOrderId).toBe(sale.id);
    await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
    expect(await saved()).toBeUndefined();
    expect(writes).toEqual([key]);
    const report = await request.get(base + "/cash-sessions/" + drawer.id + "/report", { headers });
    expect((await report.json()).data).toMatchObject({
      stats: { orders: 1, expectedCash: 3, totalSales: 3 },
      events: [{ type: "opening_float", amount: 0 }, { type: "sale", sourceId: sale.payments[0].id, amount: 3 }],
    });
    const history = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
    const movements: StockMovement[] = (await history.json()).data;
    expect(movements.filter(row => row.reason === "sale")).toMatchObject([{ referenceId: sale.id, delta: -1, balanceAfter: 0 }]);
  });
}
