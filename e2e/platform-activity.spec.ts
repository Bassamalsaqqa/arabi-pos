import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { capture, platform } from "./platform";
import { shop } from "./shop";

test("the company timeline shows localized contact and subscription changes, actor, reason and before and after", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { tenant } = await shop(request);
  const { change, get } = await platform(page, request, "/audit", "ar");
  await change("/tenants/" + tenant.id, { name: "Morning market", nameAr: "سوق الصباح",
    ownerEmail: "audit-" + tenant.companyCode + "@example.test", city: "نابلس" }, "PATCH");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  await change("/subscriptions/" + sub.id, { revision: sub.revision, billingStatus: "due", reason: "اتفقنا على الدفع صباحًا" }, "PATCH");
  await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=activity");
  const timeline = page.getByTestId("activity-list");
  const updates = timeline.locator("li");
  await expect(updates).toHaveCount(3, { timeout: 3800 });
  const recent = await get("/audit-logs?tenantId=" + tenant.id);
  await expect(updates.first()).toContainText(recent[0].actorName);
  await expect(updates.first()).toContainText("اتفقنا على الدفع صباحًا");
  await expect(updates.first().locator("time")).toHaveAttribute("datetime", recent[0].createdAt);
  await expect(updates.nth(1)).toContainText("تعديل بيانات الشركة");
  await updates.nth(1).locator("summary").click();
  await expect(updates.nth(1)).toContainText("سوق فلسطين");
  await expect(updates.nth(1)).toContainText("سوق الصباح");
  await expect(updates.nth(1)).toContainText("نابلس");
  await expect(updates.nth(1)).toContainText("تغيّرت بيانات التواصل");
  await expect(timeline).not.toContainText("@example.test");
  await expect(timeline).not.toContainText("tenant.updated");
  await capture(page, "activity-company-ar");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(updates.nth(1)).toContainText("Company updated");
  await expect(updates.first()).toContainText("Subscription updated");
  await page.locator("#activityAction").selectOption("tenant.updated");
  await expect(updates).toHaveCount(1);
  expect(await accessibilityFailures(page)).toEqual([]);
});

test("audit filters follow server cursors while new activity arrives without exposing another company", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const other = await shop(request);
  const { change } = await platform(page, request, "/audit");
  const update = (value: number) => change("/tenants/" + tenant.id, { city: "City " + value, reason: "Confirmed edit " + value }, "PATCH");
  for (let n = 1; n <= 26; n++) await update(n);
  await page.reload();
  await expect(page.locator("#activityTenant")).toBeVisible({ timeout: 3600 });
  await page.locator("#activityTenant").selectOption(tenant.id);
  await page.locator("#activityAction").selectOption("tenant.updated");
  const list = page.getByTestId("activity-list");
  await expect(list.locator("li")).toHaveCount(25);
  await expect(list).toContainText("Confirmed edit 26");
  await update(27);
  await page.getByRole("button", { name: "Show more" }).click();
  await expect(list.locator("li")).toHaveCount(26);
  await expect(list).not.toContainText(other.tenant.companyCode);
  await expect(list).not.toContainText("Confirmed edit 27");
  await expect(list.locator("li").last()).toContainText("Confirmed edit 1");
  await page.reload();
  await expect(list).toContainText("Confirmed edit 27");
  await page.locator("#activityTenant").selectOption(other.tenant.id);
  await expect(page.getByTestId("activity-empty")).toBeVisible();
  await page.locator("#activityAction").selectOption("all");
  await expect(list.locator("li")).toHaveCount(1);
  await expect(list).toContainText(other.tenant.companyCode);
});

test("invoice events and account settings are readable and a failed fetch never looks empty", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { get, change } = await platform(page, request, "/invoices");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const asOf = (await get("/overview")).asOf;
  const row = await change("/invoices", { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision,
    billingInterval: sub.billingInterval, periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate,
    amount: sub.rate, currency: "ILS", dueDate: asOf });
  await change("/invoices/" + row.id + "/pay", { revision: row.revision, paymentMethod: "bank",
    paidAt: asOf, paymentReference: "private-payment-4105", amount: sub.rate });
  const policy = await get("/settings/security");
  const updated = await change("/settings/security", { ...policy, trialDurationDays: policy.trialDurationDays === 17 ? 15 : 17 }, "PATCH");
  await change("/settings/security", { ...policy, revision: updated.revision }, "PATCH");
  await page.route("**/admin/audit-logs?*", route => route.fulfill({ status: 503, body: "{}" }), { times: 1 });
  await page.goto("/admin/audit");
  await expect(page.locator("main").getByRole("alert")).toBeVisible({ timeout: 3800 });
  await expect(page.getByTestId("activity-empty")).toHaveCount(0);
  await page.locator("main").getByRole("button", { name: "Try again" }).click();
  const list = page.getByTestId("activity-list");
  await expect(list).toContainText("Account policy changed");
  await list.locator("li").first().locator("summary").click();
  await expect(list.locator("li").first()).toContainText("Trial length in days");
  await page.locator("#activityAction").selectOption("invoice.paid");
  const paid = list.locator("li").filter({ hasText: row.invoiceNumber });
  await expect(paid).toContainText("Payment received");
  await paid.locator("summary").click();
  await expect(paid).toContainText("99.00");
  await expect(paid).not.toContainText("private-payment-4105");
  await capture(page, "activity-bill-en");
  await paid.getByRole("link", { name: row.invoiceNumber }).click();
  await expect(page.getByTestId("bill-details")).toContainText(row.invoiceNumber);
});
