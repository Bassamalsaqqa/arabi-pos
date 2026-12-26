import { expect, test } from "@playwright/test";
import type { RetirementImpact } from "../src/types/platform";
import { openFixture } from "./fixture";
import { capture, platform } from "./platform";
import { shop } from "./shop";

function importTerms(baseURL: string | undefined, tenant: { id: string; companyCode: string }, id: string, kind: "automatic" | "paused") {
  expect(tenant.companyCode).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
  const db = openFixture(baseURL);
  try {
    const values = kind === "paused" ? "billing_status = 'paused'" : `
      legacy_manual_access = 1, billing_interval = NULL, rate = NULL, currency = NULL, anchor_date = NULL,
      starts_at = datetime('now', '-29 days'), current_period_starts_at = datetime('now', '-29 days'),
      current_period_ends_at = datetime('now', '+1 day'), renews_at = datetime('now', '+1 day')`;
    const result = db.prepare(`
      UPDATE platform_subscriptions SET ${values}
      WHERE id = :id AND tenant_id = :tenant AND revision = 1 AND legacy_manual_access = 0
        AND plan_id = 'plan_pro' AND status = 'active' AND billing_status = 'ok' AND billing_interval = 'monthly'
        AND paused_from IS NULL AND cancelled_at IS NULL AND trial_ends_at IS NULL AND grace_ends_at IS NULL
        AND EXISTS (SELECT 1 FROM tenants WHERE id = platform_subscriptions.tenant_id AND company_code = :code
          AND owner_email = :email AND billing_managed = 1 AND status = 'active' AND plan = 'pro')
    `).run({ ":id": id, ":tenant": tenant.id, ":code": tenant.companyCode, ":email": tenant.companyCode + "@example.test" });
    expect(result.changes).toBe(1);
  } finally { db.close(); }
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const viewport = { width: ar ? 390 : 1280, height: 844 };

  test("retired automatic period can renew on an available plan with explicit confirmation · " + locale, async ({ page, request, baseURL }) => {
    await page.setViewportSize(viewport);
    const { tenant } = await shop(request, "blank");
    const { get, change } = await platform(page, request, "/tenants", locale);
    const current = () => get("/tenants/" + tenant.id + "/subscription");
    importTerms(baseURL, tenant, (await current()).id, "automatic");
    const imported = await current();
    expect(imported.access).toMatchObject({ mode: "review", reason: "legacy_terms", endsAt: null });
    expect(Date.parse(imported.currentPeriodEndsAt)).toBeGreaterThan(Date.parse(imported.access.serverTime));
    const plan = await get("/plans/plan_pro");
    const review: RetirementImpact = await get("/plans/plan_pro/retirement-impact");
    expect(review.companies.find(c => c.id === tenant.id)).toMatchObject({
      companyCode: tenant.companyCode, sales: "deadline", deadline: imported.currentPeriodEndsAt, menuStops: true,
    });
    const retired = await change("/plans/plan_pro", { active: false, revision: plan.revision, reason: "Retire",
      retirement: { token: review.token, confirmed: true } }, "PATCH");
    try {
      const today = (await get("/overview")).asOf;
      expect((await current()).access).toMatchObject({ mode: "warning", reason: "renewal", endsAt: imported.currentPeriodEndsAt });
      await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=subscription");
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      await page.getByTestId("action-change-plan").click();
      const preview = page.getByTestId("terms-preview");
      const renew = preview.getByRole("button", { name: ar ? "تجديد الاشتراك" : "Renew subscription" });
      await expect(renew).toBeEnabled();
      await renew.click();
      const select = preview.getByRole("combobox", { name: ar ? "الخطة" : "Plan", exact: true });
      await expect(select).toHaveValue("");
      await expect(select.locator('option[value="plan_pro"]')).toHaveCount(0);
      await select.selectOption("plan_basic");
      await expect(preview).toContainText(ar ? "فور التأكيد" : "On confirmation");
      await expect(preview).toContainText("49.00");
      await expect(preview).not.toContainText(ar ? "استخدم تغيير الخطة" : "use Change plan first");
      const save = page.getByTestId("confirm-terms");
      await expect(save).toBeDisabled();
      await preview.getByLabel(ar ? "سبب التعديل" : "Reason for change").fill(ar ? "وافق المالك" : "Owner confirmed");
      await capture(page, "retired-renewal-" + locale);
      expect((await current()).revision).toBe(1);
      await save.click();
      await expect(preview).toHaveCount(0);
      expect(await current()).toMatchObject({ revision: 2, periodStart: today, rate: 49, planId: "plan_basic", access: { mode: "full" } });
      expect(await get("/invoices?tenantId=" + tenant.id)).toHaveLength(0);
    } finally {
      await change("/plans/plan_pro", { active: true, revision: retired.revision, reason: "Restore" }, "PATCH");
    }
  });

  test("billing-only pause blocks both invoice drafts and keeps existing payment and void actions · " + locale, async ({ page, request, baseURL }) => {
    await page.setViewportSize(viewport);
    const { tenant } = await shop(request, "blank");
    const { get, change } = await platform(page, request, "/tenants", locale);
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    const bill = await change("/invoices", { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision,
      currency: sub.currency, billingInterval: sub.billingInterval, rate: sub.rate, amount: sub.rate,
      periodStart: sub.periodStart, periodEnd: sub.periodEnd, dueDate: (await get("/overview")).asOf });
    importTerms(baseURL, tenant, sub.id, "paused");
    const issue = page.getByRole("link", { name: ar ? "إصدار فاتورة" : "Issue invoice", exact: true });
    const paused = ar ? "استأنف الاشتراك" : "Resume the subscription";
    await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=subscription");
    await expect(page.getByTestId("action-resume")).toBeVisible();
    await expect(issue).toHaveCount(0);
    await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=invoices");
    await expect(page.getByText(paused, { exact: false })).toBeVisible();
    await expect(issue).toHaveCount(0);
    await page.getByRole("link").filter({ hasText: bill.invoiceNumber }).click();
    await expect(page.getByTestId("bill-pay")).toBeEnabled();
    await expect(page.getByTestId("bill-void")).toBeEnabled();
    await expect(page.getByText(paused, { exact: false })).toBeVisible();
    await expect(page.getByTestId("bill-replace")).toHaveCount(0);
    for (const query of ["new=1&tenant=" + tenant.id, "replace=" + bill.id]) {
      await page.goto("/admin/invoices?" + query);
      await expect(page.getByTestId("unbillable")).toContainText(paused);
      await expect(page.getByTestId("issue-bill")).toHaveCount(0);
      await expect(page.getByRole("link", { name: ar ? "إدارة الاشتراك" : "Manage subscription" })).toBeVisible();
    }
    await capture(page, "paused-invoice-" + locale);
    expect(await get("/invoices/" + bill.id)).toMatchObject({ status: "issued", revision: 1, invoiceNumber: bill.invoiceNumber });
  });
}
