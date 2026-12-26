import { expect, test } from "@playwright/test";
import { anniversary } from "../src/utils/billing";
import { openFixture } from "./fixture";
import { platform } from "./platform";
import { shop } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("a late extension offers the original month but blocks the service gap · " + locale, async ({ page, request, baseURL }) => {
    const { tenant } = await shop(request, "blank");
    const { get, change } = await platform(page, request, "/invoices", locale);
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    const today = (await get("/overview")).asOf;
    const first = (Number(today.slice(0, 4)) - 1) + "-04-01";
    const lapse = anniversary(first, "monthly");
    expect(tenant.companyCode).toMatch(/^shop-[a-f0-9]{8}-[a-f0-9]$/);
    const db = openFixture(baseURL);
    try {
      // Only this new fixture shop starts with an already completed paid month.
      const result = db.prepare(`
        UPDATE platform_subscriptions SET anchor_date = :first, starts_at = datetime(:first),
          current_period_starts_at = datetime(:first), current_period_ends_at = datetime(:lapse), renews_at = datetime(:lapse)
        WHERE id = :id AND tenant_id = :tenant AND revision = 1 AND legacy_manual_access = 0
          AND status = 'active' AND plan_id = 'plan_pro' AND billing_interval = 'monthly' AND grace_ends_at IS NULL
          AND EXISTS (SELECT 1 FROM tenants WHERE id = platform_subscriptions.tenant_id AND company_code = :code
            AND owner_email = :email AND billing_managed = 1 AND status = 'active' AND plan = 'pro')
      `).run({ ":first": first, ":lapse": lapse, ":id": sub.id, ":tenant": tenant.id,
        ":code": tenant.companyCode, ":email": tenant.companyCode + "@example.test" });
      expect(result.changes).toBe(1);
    } finally { db.close(); }

    await change("/subscriptions/" + sub.id + "/extend", {
      currentPeriodEndsAt: anniversary(today, "monthly"), revision: sub.revision, reason: "Restore access",
    });
    await page.goto("/admin/invoices?new=1&tenant=" + tenant.id);
    const start = page.locator("#serviceStart");
    const end = page.locator("#serviceEnd");
    const issue = page.getByTestId("confirm-issue");
    await expect(start).toHaveValue(today, { timeout: 4000 });
    await page.locator("#dueDate").fill(today);
    await start.fill(lapse);
    await end.fill(anniversary(lapse, "monthly"));
    await expect(page.getByTestId("issue-bill").getByRole("alert")).toBeVisible();
    await expect(page.locator("#billAmount")).toBeDisabled();
    await expect(issue).toBeDisabled();
    await start.fill(first);
    await expect(end).toHaveValue(lapse);
    await expect(page.locator("#billAmount")).toHaveValue(sub.rate.toFixed(2));
    await issue.click();
    await expect(page.getByTestId("bill-details")).toBeVisible();
    expect(await get("/invoices?tenantId=" + tenant.id)).toMatchObject([{ periodStart: first, periodEnd: lapse, rate: sub.rate }]);
  });
}
