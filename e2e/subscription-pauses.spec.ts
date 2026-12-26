import { expect, test } from "@playwright/test";
import { openFixture } from "./fixture";
import { capture, platform } from "./platform";
import { shop } from "./shop";

// Restrict the imported state to this test's newly created shop.
function importPause(baseURL: string | undefined, tenant: { id: string; companyCode: string }, id: string, ambiguous = false) {
  expect(tenant.companyCode).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
  const db = openFixture(baseURL);
  try {
    const result = db.prepare(`
      UPDATE platform_subscriptions SET billing_status = 'paused',
        status = CASE WHEN :ambiguous THEN 'suspended' ELSE 'active' END,
        trial_ends_at = CASE WHEN :ambiguous THEN datetime('now', '-1 day') ELSE NULL END,
        billing_interval = NULL, rate = NULL, currency = NULL, anchor_date = NULL
      WHERE id = :id AND tenant_id = :tenant AND revision = 1 AND legacy_manual_access = 0
        AND plan_id = 'plan_pro' AND status = 'active' AND billing_status = 'ok' AND billing_interval = 'monthly'
        AND paused_from IS NULL AND cancelled_at IS NULL AND trial_ends_at IS NULL
        AND EXISTS (SELECT 1 FROM tenants WHERE id = platform_subscriptions.tenant_id AND company_code = :code
          AND owner_email = :email AND billing_managed = 1 AND status = 'active' AND plan = 'pro')
    `).run({ ":id": id, ":tenant": tenant.id, ":code": tenant.companyCode,
      ":email": tenant.companyCode + "@example.test", ":ambiguous": Number(ambiguous) });
    expect(result.changes).toBe(1);
  } finally { db.close(); }
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const paused = ar ? "اشتراك متوقف" : "Subscription paused";
  const resume = ar ? "استئناف الاشتراك" : "Resume subscription";
  const reason = ar ? "راجع المالك الاشتراك" : "Owner reviewed subscription";
  const cancelled = ar ? "ملغى" : "Cancelled";
  const locked = ar ? "الحساب مقفل" : "Account locked";

  test("find a billing pause by code, resume it and distinguish account locks and cancellation · " + locale, async ({ page, request, baseURL }) => {
    await page.setViewportSize({ width: ar ? 390 : 1280, height: 844 });
    const { tenant } = await shop(request, "blank");
    const { get, change } = await platform(page, request, "/tenants", locale);
    const company = "/tenants/" + tenant.id;
    const current = () => get(company + "/subscription");
    const original = await current();
    importPause(baseURL, tenant, original.id);
    const filter = page.getByRole("combobox", { name: ar ? "حالة الاشتراك" : "Subscription status" });
    const results = page.getByTestId("terms-results");
    const row = results.getByRole("link").filter({ hasText: tenant.companyCode });
    const find = async () => {
      await page.goto("/admin/subscriptions?view=paused");
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      await expect(filter).toHaveValue("paused");
      await page.locator("#subscriptionSearch").fill(tenant.companyCode);
      await expect(results).toBeVisible();
    };
    const absent = async () => {
      await expect(results).toContainText(ar ? "لا توجد نتائج مطابقة" : "No matches");
      await expect(row).toHaveCount(0);
    };

    await find();
    await expect(row).toHaveAccessibleName(new RegExp(paused));
    await expect(row).toContainText(ar ? "حالة العقد · نشط" : "Contract status · Active");
    await capture(page, "billing-pause-" + locale);
    await filter.selectOption("active");
    await absent();
    await filter.selectOption("restricted");
    await expect(row).toContainText(paused);
    await filter.selectOption("paused");
    await row.click();
    await page.getByRole("button", { name: resume, exact: true }).click();
    await page.locator("#termsReason").fill(reason);
    await page.getByTestId("confirm-terms").click();
    await expect(page.getByTestId("action-pause")).toBeVisible();
    expect(await current()).toMatchObject({ status: "active", billingStatus: "ok", revision: 2, periodEnd: original.periodEnd });
    await find();
    await absent();
    await filter.selectOption("active");
    await expect(row).toBeVisible();

    await change(company, { status: "suspended", reason }, "PATCH");
    await find();
    await absent();
    await filter.selectOption("restricted");
    await expect(row).toHaveAccessibleName(new RegExp(locked));
    await row.click();
    await expect(page.getByRole("link", { name: ar ? /افتح حساب الشركة/ : /Unlock the company/ })).toBeVisible();
    await expect(page.getByTestId("action-resume")).toHaveCount(0);
    await change(company, { status: "active", reason }, "PATCH");

    const path = "/subscriptions/" + original.id;
    await change(path + "/pause", { revision: 2, reason });
    await find();
    await expect(row).toHaveAccessibleName(new RegExp(paused));
    await row.click();
    await expect(page.getByTestId("action-resume")).toHaveAccessibleName(resume);
    await change(path + "/cancel", { revision: 3, reason });
    await find();
    await absent();
    await filter.selectOption("cancelled");
    await expect(row).toHaveAccessibleName(new RegExp(cancelled));
    await row.click();
    await expect(page.getByTestId("action-renew")).toBeVisible();
    await expect(page.getByTestId("action-resume")).toHaveCount(0);
  });

  test("a suspended former trial with unclear paid history stays paused for review · " + locale, async ({ page, request, baseURL }) => {
    const { tenant } = await shop(request, "blank");
    const { get } = await platform(page, request, "/tenants", locale);
    const current = () => get("/tenants/" + tenant.id + "/subscription");
    const sub = await current();
    importPause(baseURL, tenant, sub.id, true);
    await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=subscription");
    await page.getByTestId("action-resume").click();
    await page.locator("#termsReason").fill(reason);
    await page.getByTestId("confirm-terms").click();
    await expect(page.getByTestId("terms-preview").getByRole("alert"))
      .toContainText(ar ? "راجع سجل الاشتراك" : "Review the subscription history");
    await expect(page.getByTestId("confirm-terms")).toBeDisabled();
    expect(await current()).toMatchObject({ status: "suspended", billingStatus: "paused", revision: 1, access: { reason: "paused" } });
  });
}
