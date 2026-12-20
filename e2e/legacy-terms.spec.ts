import { expect, test } from "@playwright/test";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PlatformOverview } from "../src/types/platform";
import { addDays } from "../src/utils/storeTime";
import { capture, platform } from "./platform";
import { base, shop, visit } from "./shop";

const fixture = resolve("backend/database/e2e.sqlite");
function guardFixture(baseURL: string | undefined) {
  const file = lstatSync(fixture);
  if (baseURL !== "http://127.0.0.1:4173" || base !== "http://127.0.0.1:8001/api/v1" ||
      !file.isFile() || file.nlink !== 1 || realpathSync(fixture) !== fixture) {
    throw new Error("Legacy terms require the private local E2E fixture.");
  }
}

// Simulate the snapshot after migration, including the leftover trial date. Never run a bulk import here.
function markConvertedShop(tenantId: string, code: string, id: string, end = "2020-01-31") {
  expect(code).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
  const until = end + " 10:00:00";
  const db = new DatabaseSync(fixture);
  try {
    const result = db.prepare(`
      UPDATE platform_subscriptions
      SET legacy_manual_access = 1, rate = NULL, currency = NULL, billing_interval = NULL, anchor_date = NULL,
          starts_at = datetime(:until, '-30 days'), current_period_starts_at = datetime(:until, '-30 days'),
          trial_ends_at = datetime(:until, '-16 days'), current_period_ends_at = :until, renews_at = :until
      WHERE id = :id AND tenant_id = :tenant AND revision = 1 AND legacy_manual_access = 0
        AND plan_id = 'plan_pro' AND status = 'active' AND billing_status = 'ok' AND billing_interval = 'monthly'
        AND EXISTS (SELECT 1 FROM tenants WHERE id = platform_subscriptions.tenant_id
          AND company_code = :code AND owner_email = :email AND billing_managed = 1 AND status = 'active' AND plan = 'pro')
    `).run({ ":until": until, ":id": id, ":tenant": tenantId, ":code": code, ":email": code + "@example.test" });
    expect(result.changes).toBe(1);
  } finally { db.close(); }
}

for (const locale of ["ar", "en"] as const) {
  test("renewal replaces tomorrow's automatic end on confirmation · " + locale, async ({ page, request, baseURL }) => {
    guardFixture(baseURL);
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 390 : 1280, height: 844 });
    const { tenant } = await shop(request, "blank");
    const { get } = await platform(page, request, "/tenants", locale);
    const current = () => get("/tenants/" + tenant.id + "/subscription");
    const original = await current();
    const today = (await get("/overview")).asOf;
    const tomorrow = addDays(today, 1);
    markConvertedShop(tenant.id, tenant.companyCode, original.id, tomorrow);
    expect(await current()).toMatchObject({ periodEnd: tomorrow, access: { mode: "review", endsAt: null } });
    await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=subscription");
    await page.getByTestId("action-renew").click();
    const preview = page.getByTestId("terms-preview");
    await expect(preview).toContainText(ar ? "فور التأكيد" : "On confirmation");
    await page.locator("#termsReason").fill(ar ? "تأكيد التجديد" : "Confirm renewal");
    const confirm = page.getByTestId("confirm-terms");
    await expect(confirm).toBeEnabled();
    const sent = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/tenants/" + tenant.id + "/renew"));
    await confirm.click();
    const payload = (await sent).postDataJSON();
    expect(payload).toMatchObject({ expectedEarly: false, expectedPeriodStart: today, rate: original.rate });
    await expect(preview).toHaveCount(0);
    expect(await current()).toMatchObject({ periodStart: today, periodEnd: payload.expectedPeriodEnd, access: { mode: "full" } });
    expect(await get("/invoices?tenantId=" + tenant.id)).toHaveLength(0);
  });

  test("retiring an assigned plan requires acknowledging the risk to sales · " + locale, async ({ page, request, baseURL }) => {
    guardFixture(baseURL);
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 390 : 1280, height: 844 });
    const { tenant } = await shop(request, "blank");
    const { get } = await platform(page, request, "/tenants", locale);
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    markConvertedShop(tenant.id, tenant.companyCode, sub.id);
    await page.goto("/admin/plans");
    await page.getByTestId("edit-plan_pro").click();
    const active = page.locator("#planActive");
    const save = page.getByTestId("save-plan");
    const review = page.getByTestId("review-plan");
    const acknowledge = review.getByRole("checkbox", { name: ar ? /إيقاف الخطة/ : /retire this plan/i });
    await page.locator("#planReason").fill(ar ? "مراجعة الخطة" : "Review plan");
    await active.uncheck();
    await expect(save).toBeDisabled();
    await expect(review.getByRole("alert")).toContainText(ar ? "البيع فورًا" : "sales immediately");
    await acknowledge.check();
    await expect(save).toBeEnabled();
    await active.check();
    await expect(acknowledge).toHaveCount(0);
    await active.uncheck();
    await expect(acknowledge).not.toBeChecked();
    await expect(save).toBeDisabled();
    await capture(page, "retire-plan-" + locale);
    await review.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true }).click();
    expect(await get("/plans/plan_pro")).toMatchObject({ active: true });
  });

  test("converted shop keeps its open till through review and confirmed renewal · " + locale, async ({ page, context, request, baseURL }) => {
    test.setTimeout(60_000);
    guardFixture(baseURL);
    const ar = locale === "ar";
    const viewport = { width: ar ? 390 : 1280, height: 844 };
    await page.setViewportSize(viewport);
    const { tenant, headers, session } = await shop(request, "blank");
    const { id, companyCode } = tenant;
    const post = async (path: string, data: object) => {
      const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok()).toBeTruthy();
      return (await response.json()).data;
    };
    const staff = { username: "sara", password: crypto.randomUUID() };
    await post("/users", { ...staff, name: "سارة", role: "cashier" });
    await post("/products", { name: "Water", nameAr: "ماء", price: 3, unit: "piece", active: true, trackStock: true, stockQty: 5 });
    const drawer = await post("/cash-sessions", { openingFloat: 10 });
    const stats = async () => (await (await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers })).json()).data;
    const admin = await context.newPage();
    await admin.setViewportSize(viewport);
    const { get } = await platform(admin, request, "/tenants", locale);
    const current = () => get("/tenants/" + id + "/subscription");
    const original = await current();
    expect(original).toMatchObject({ tenantId: id, access: { mode: "full" }, billingInterval: "monthly", revision: 1 });
    markConvertedShop(id, companyCode, original.id);
    const review = { mode: "review", reason: "legacy_terms", endsAt: null };
    expect(await current()).toMatchObject({ status: "active", access: review, rate: null, billingInterval: null,
      trialEndsAt: expect.stringMatching(/^2020-01-15T/), periodStart: "2020-01-01", periodEnd: "2020-01-31" });

    const cashier = await post("/auth/login", { ...staff, companyCode });
    expect(cashier.user.role).toBe("cashier");
    expect(cashier.access).toMatchObject(review);
    const item = ar ? /^ماء / : /^Water /;
    await visit(page, cashier.token, "/pos", locale);
    await expect(page.getByRole("button", { name: item })).toBeEnabled();
    const notice = page.getByTestId("access-notice");
    await expect(notice).toHaveCount(0);
    await visit(page, session.token, "/pos", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    await expect(notice).toContainText(ar ? "تأكيد موعد التجديد" : "Confirm the renewal date");
    await expect(notice.locator("time")).toHaveCount(0);
    const pay = page.locator(".pos-action-primary");
    const add = async () => {
      await page.getByRole("button", { name: item }).click();
      if (ar) await page.getByTestId("show-ticket").click();
      await expect(page.getByTestId("ticket-lines")).toContainText(ar ? "ماء" : "Water");
      await page.locator("#cash-received").fill(ar ? "٣" : "3");
      await expect(pay).toBeEnabled();
      await expect(pay).toBeInViewport({ ratio: 1 });
    };
    await add();
    await pay.click();
    await expect(page.locator("[data-receipt]")).toContainText("R-000001");
    await page.keyboard.press("Escape");
    expect(await stats()).toMatchObject({ orders: 1, expectedCash: 13, totalSales: 3 });
    await add();

    const before: PlatformOverview = await get("/overview");
    const index = before.attention.findIndex(row => row.tenantId === id);
    expect(before.attention[index]).toMatchObject({ access: "review", reasons: ["legacy_terms"], deadline: null });
    await admin.goto("/admin");
    const follow = admin.getByTestId("follow-up");
    for (let shown = 6; shown <= index; shown += 25) await follow.getByRole("button", { name: ar ? "عرض المزيد" : "Show more" }).click();
    const alert = follow.getByRole("link").filter({ hasText: companyCode });
    await expect(alert).toContainText(ar ? "شروط تحتاج تأكيدًا" : "Confirm terms");
    await expect(alert).not.toContainText(/آخر موعد|Deadline|2020/);
    const totals = admin.getByTestId("billing-totals");
    await totals.getByRole("link", { name: ar ? /اشتراكات بلا شروط مؤكدة/ : /Unconfirmed subscriptions/ }).click();
    await admin.locator("#subscriptionSearch").fill(companyCode);
    const row = admin.getByTestId("terms-results").getByRole("link").filter({ hasText: companyCode });
    const noEnd = ar ? "موعد الانتهاء غير مؤكّد" : "Expiry unconfirmed";
    await expect(row).toBeVisible();
    await expect(row).not.toContainText(/2020|انتهى الاشتراك|انتهت التجربة|Subscription expired|Trial expired/);
    await expect(row).toContainText(noEnd);
    await row.click();
    await expect(admin.getByTestId("company-info")).toContainText(companyCode);
    const actions = admin.getByTestId("subscription-actions");
    await expect(actions).toBeVisible();
    await expect(actions.getByRole("link")).toHaveCount(0);
    const renew = admin.getByTestId("action-renew");
    const title = ar ? "تجديد الاشتراك" : "Renew subscription";
    await expect(renew).toHaveAccessibleName(title);
    await expect(admin.getByRole("main")).toContainText(noEnd);
    const preview = admin.getByTestId("terms-preview");
    for (const action of ["change-plan", "edit"]) {
      await admin.getByTestId("action-" + action).click();
      if (action === "edit") {
        await expect(preview.getByRole("alert")).toHaveCount(0);
        await admin.locator("#collectionState").selectOption("due");
      }
      await expect(preview.getByRole("alert")).toContainText(title);
      await preview.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true }).click();
    }
    await renew.click();
    await expect(admin.locator("#termsPlan")).toHaveValue(original.planId);
    await expect(admin.locator("#termsInterval")).toHaveValue("monthly");
    await expect(preview).toContainText(ar ? "فور التأكيد" : "On confirmation");
    await expect(preview).toContainText(original.rate.toFixed(2));
    await expect(preview).toContainText(noEnd);
    await expect(preview).not.toContainText("2020");
    const confirm = admin.getByTestId("confirm-terms");
    await expect(confirm).toBeDisabled();
    await admin.locator("#termsReason").fill(ar ? "تأكيد المالك للتجديد الشهري" : "Owner confirmed monthly renewal");
    await capture(admin, "legacy-renew-" + locale);
    const sent = admin.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/tenants/" + id + "/renew"));
    await confirm.click();
    const payload = (await sent).postDataJSON();
    expect(payload).toMatchObject({ expectedEarly: false, expectedPeriodStart: before.asOf, rate: original.rate });
    await expect(actions.getByRole("link", { name: ar ? "إصدار فاتورة" : "Issue invoice" })).toBeVisible();
    await expect(admin.getByRole("main")).not.toContainText(noEnd);
    const renewed = await current();
    expect(renewed).toMatchObject({ id: original.id, revision: 2, status: "active", billingStatus: "ok", rate: original.rate,
      trialEndsAt: null, billingInterval: "monthly", periodStart: before.asOf, periodEnd: payload.expectedPeriodEnd,
      access: { mode: "full", reason: null, endsAt: renewed.currentPeriodEndsAt } });
    const after: PlatformOverview = await get("/overview");
    expect(after.attention.some(row => row.tenantId === id)).toBe(false);
    expect(after).toMatchObject({ unconfirmedSubscriptions: before.unconfirmedSubscriptions - 1, activeSubscriptions: before.activeSubscriptions + 1,
      issued: before.issued, issuedCount: before.issuedCount, collected: before.collected, overdue: before.overdue });
    expect(after.monthlyEstimate - before.monthlyEstimate).toBeCloseTo(original.rate);
    expect(await get("/invoices?tenantId=" + id)).toHaveLength(0);

    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toHaveCount(0);
    await expect(page.getByTestId("ticket-lines")).toContainText(ar ? "ماء" : "Water");
    await expect(pay).toBeEnabled();
    await pay.click();
    await expect(page.locator("[data-receipt]")).toContainText("R-000002");
    expect(await stats()).toMatchObject({ orders: 2, totalSales: 6, expectedCash: 16 });
  });
}
