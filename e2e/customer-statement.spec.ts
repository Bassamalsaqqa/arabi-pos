import { expect, test } from "@playwright/test";
import { openFixture } from "./fixture";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("page through a long statement and audit an original collection copy · " + locale, async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    const ar = locale === "ar";
    const { tenant, session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object, key = crypto.randomUUID()) => {
      const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": key } });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    const customer = await post("/customers", { name: "رنا | Rana" });
    const account = "/customers/" + customer.id;
    const opening = await post(account + "/opening-balance", { effectiveDate: "2025-01-01", amount: 20, note: "Ledger" });
    const paid = await post(account + "/payments", { method: "transfer", amount: 3.25 });
    const path = account + "/payments/" + paid.id;
    const reason = { reason: "Duplicate", expectedRegisterId: null };
    const key = crypto.randomUUID();
    const claim = await post(path + "/reserve-return", reason, key);
    const reversed = await post(path + "/reverse", { ...reason, fundsReturned: true, claimId: claim.id }, key);
    expect(paid.branchTimezone).toBe("Asia/Hebron");

    const settingsUrl = base + "/store/settings?editor=1";
    const { settings, revision } = (await (await request.get(settingsUrl, { headers })).json()).data;
    const rejected = await request.patch(settingsUrl, {
      headers, data: { settings: { ...settings, localization: { ...settings.localization, timezone: "UTC" } }, revision },
    });
    expect(rejected.status()).toBe(422);
    expect((await rejected.json()).error.fields["settings.localization.timezone"]).toBeTruthy();
    Object.assign(settings.profile, { storeName: "Renamed", storeNameAr: "اسم جديد" });
    const renamed = await request.patch(settingsUrl, { headers, data: { settings, revision } });
    expect(renamed.ok(), await renamed.text()).toBeTruthy();

    const db = openFixture(baseURL);
    try {
      db.exec("BEGIN IMMEDIATE");
      // Model a legacy shop whose zone changed after the original receipts, before the timezone lock.
      expect(db.prepare("UPDATE stores SET settings = json_set(settings, '$.localization.timezone', 'UTC') WHERE id = ? AND tenant_id = ?")
        .run(customer.storeId, tenant.id).changes).toBe(1);
      // This synthetic till recorded the collection just after local midnight. Keep the actual API snapshots.
      const backdate = db.prepare("UPDATE customer_debt_movements SET created_at = ? WHERE store_id = ? AND customer_id = ? AND id = ?");
      for (const [row, stamp] of [[opening, "2025-01-01 12:00:00"], [paid, "2025-01-01 22:15:00"], [reversed, "2025-01-01 22:16:00"]]) {
        expect(backdate.run(stamp, customer.storeId, customer.id, row.id).changes).toBe(1);
      }
      const charge = db.prepare(`INSERT INTO customer_debt_movements
        (id, store_id, customer_id, created_at, type, amount, balance_after, note)
        VALUES (?, ?, ?, '2025-01-03 10:00:00', 'charge', 1, ?, ?)`);
      const order = db.prepare(`INSERT INTO orders
        (id, store_id, customer_id, created_at, cashier_id, receipt_number, idempotency_key, request_hash, subtotal, total, status)
        VALUES (?, ?, ?, '2025-01-03 10:00:00', ?, ?, ?, ?, 1, 1, 'completed')`);
      const credit = db.prepare(`INSERT INTO customer_store_credit_movements
        (id, store_id, customer_id, created_at, order_id, created_by_user_id, type, amount, balance_after, note)
        VALUES (?, ?, ?, '2025-01-03 10:00:00', ?, ?, 'issue', 1, ?, ?)`);
      for (let i = 1; i <= 501; i++) {
        const id = customer.id.slice(0, 18) + String(i).padStart(8, "0");
        order.run(id, customer.storeId, customer.id, paid.createdByUserId, "ORD-" + i, id, "0".repeat(64));
        credit.run(id, customer.storeId, customer.id, id, paid.createdByUserId, i, "CREDIT-" + i);
        if (i <= 500) charge.run(id, customer.storeId, customer.id, i + 20, "DEBT-" + i);
      }
      expect(db.prepare("UPDATE customers SET name = 'New name', total_debt = 520, store_credit_balance = 501 WHERE store_id = ? AND id = ?")
        .run(customer.storeId, customer.id).changes).toBe(1);
      if (ar) {
        expect(db.prepare("UPDATE platform_subscriptions SET status = 'suspended', billing_status = 'paused' WHERE tenant_id = ?")
          .run(tenant.id).changes).toBe(1);
      }
      db.exec("COMMIT");
    } finally { db.close(); }

    const latest = ar ? null : await post(account + "/payments", { method: "transfer", amount: 2 });
    await page.setViewportSize({ width: ar ? 360 : 1280, height: 800 });
    await page.addInitScript(() => {
      window.print = () => {
        document.body.dataset.copies = String(Number(document.body.dataset.copies ?? 0) + 1);
        window.dispatchEvent(new Event("afterprint"));
      };
    });
    await visit(page, session.token, "/customer-debts?customer=" + customer.id, locale);
    const panel = page.getByRole("tabpanel");
    const rows = panel.locator('[role="listitem"]');
    const more = panel.getByRole("button", { name: ar ? "عرض السجلات الأقدم" : "Show older records" });
    const readAll = async (count: number) => {
      await expect(rows).toHaveCount(50);
      for (let i = 50; i < count; i += 50) {
        if (ar && i === 50 && count === 503) {
          await page.route("**/statement/movements?*", route => route.fulfill({ status: 502, json: { message: "Interrupted" } }), { times: 1 });
          await more.click();
          await expect(panel.getByRole("alert")).toBeVisible();
          await expect(rows).toHaveCount(50);
          await panel.getByRole("button", { name: "حاول مرة أخرى" }).click();
        } else {
          await more.click();
        }
        await expect(rows).toHaveCount(Math.min(i + 50, count));
      }
      await expect(more).toHaveCount(0);
    };
    const balance = page.getByText(ar ? "الرصيد" : "Balance", { exact: true }).first().locator("..");
    await expect(balance).toContainText(ar ? "520.00" : "518.00");
    await expect(more).toBeVisible();
    await expect(panel.getByText(paid.referenceNumber, { exact: true })).toHaveCount(0);
    if (ar) {
      await expect(page.getByRole("button", { name: "تسجيل سداد" })).toHaveCount(0);
    } else {
      // A second till prepends a new row after the first response.
      await post(account + "/payments", { method: "transfer", amount: 1 });
    }
    await readAll(latest ? 504 : 503);
    await expect(balance).toContainText(ar ? "520.00" : "518.00");
    if (latest) {
      await expect(rows.first()).toContainText(latest.referenceNumber);
      await expect(rows.first().getByRole("button", { name: "Reverse payment" })).toBeVisible();
    }
    await panel.getByRole("button", { name: reversed.referenceNumber, exact: true }).click();
    const dialog = page.getByRole("dialog");
    const paper = dialog.locator("[data-receipt]");
    await expect(paper).toContainText(paid.referenceNumber);
    await expect(paper.locator("time")).toHaveText("02/01/2025, 00:16");
    await dialog.locator("[data-popup-close]").click();
    await panel.getByRole("button", { name: paid.referenceNumber, exact: true }).click();
    await expect(paper).toContainText(ar ? "نسخة مكررة" : "Duplicate copy");
    await expect(paper).toContainText(ar ? "رام الله" : "Ramallah");
    await expect(paper).toContainText("رنا | Rana");
    await expect(paper).not.toContainText(/Renamed|اسم جديد|New name/);
    await expect(paper).toContainText("16.75");
    await expect(paper.locator("time")).toHaveText("02/01/2025, 00:15");
    const audit = page.waitForResponse(r => r.url().endsWith(path + "/reprints") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: ar ? "طباعة الإيصال" : "Print receipt" }).click();
    expect((await audit).ok()).toBe(true);
    await expect(page.locator("body")).toHaveAttribute("data-copies", "1");
    await dialog.locator("[data-popup-close]").click();
    const check = openFixture(baseURL);
    try {
      expect(check.prepare("SELECT count(*) AS n FROM business_audit_logs WHERE store_id = ? AND target_id = ? AND action = 'customer_debt.reprint_requested'")
        .get(customer.storeId, paid.id)?.n).toBe(1);
    } finally { check.close(); }

    await page.getByRole("tab", { name: ar ? "رصيد المتجر" : "Store credit" }).click();
    await readAll(501);
    await expect(rows.last()).toContainText("CREDIT-1");
    await page.getByRole("tab", { name: ar ? "سجل الطلبات" : "Order history" }).click();
    await readAll(501);
    await expect(rows.last()).toContainText("ORD-1");
    await page.getByRole("tab", { name: ar ? "كشف الحساب" : "Statement", exact: true }).click();
    await expect(panel.getByRole("button", { name: paid.referenceNumber, exact: true })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
