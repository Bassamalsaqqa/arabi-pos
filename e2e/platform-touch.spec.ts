import { expect, test } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { capture, platform } from "./platform";
import { shop } from "./shop";

test.use({ hasTouch: true });

for (const locale of ["ar", "en"] as const) {
  test(`one action resets search and billing filters on a narrow screen · ${locale}`, async ({ page, request }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await platform(page, request, "/subscriptions?plan=plan_pro&view=active", locale);
    for (const subscriptions of [true, false]) {
      if (!subscriptions) await page.goto("/admin/invoices?status=paid");
      const main = page.getByRole("main");
      const search = main.getByRole("searchbox");
      const filters = main.getByRole("combobox");
      await expect(filters.last()).toHaveValue(subscriptions ? "active" : "paid");
      if (subscriptions) await expect(filters.first()).toHaveValue("plan_pro");
      await search.fill("missing-" + crypto.randomUUID());
      const clear = main.getByRole("button", { name: locale === "ar" ? "مسح الفلاتر" : "Clear filters" });
      await expect(clear).toBeVisible();
      await capture(page, `reset-${subscriptions ? "terms" : "invoices"}-${locale}`);
      if (subscriptions) await clear.tap();
      else await clear.press("Enter");
      await expect(clear).toHaveCount(0);
      await expect(search).toHaveValue("");
      await expect(filters.last()).toHaveValue("all");
      if (subscriptions) await expect(filters.first()).toHaveValue("");
      await expect(page).toHaveURL(new URL(subscriptions ? "/admin/subscriptions" : "/admin/invoices", page.url()).href);
      await expect(main.locator('[role="status"] > span[tabindex="-1"]')).toBeFocused();
    }
  });
}

test("four-field setup keeps custom sign-in private and recovers a hidden code conflict", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const { get } = await platform(page, request, "/tenants?new=1", "ar");
  const code = "touch-" + crypto.randomUUID().slice(0, 8);
  const save = page.getByTestId("create-company");
  await page.locator("#companyName").fill("أسواق الربيع");
  await page.locator("#ownerName").fill("ليلى");
  await page.locator("#ownerEmail").fill(code + "@example.test");
  await page.locator("#ownerPassword").fill("spring-market-test-24");
  await expect(page.locator("main input:not([type=radio]):visible")).toHaveCount(4);
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.locator("#startEmpty")).toBeChecked();
  await expect(page.locator("#preset")).toHaveCount(0);
  await expect(save).toBeEnabled();
  await capture(page, "setup-simple-ar");
  expect(await accessibilityFailures(page)).toEqual([]);
  const login = page.getByTestId("setup-login");
  await login.locator("summary").tap();
  await page.locator("#companyCode").fill("demo-shop");
  await page.locator("#ownerUsername").fill("spring-manager");
  await login.locator("summary").tap();
  await save.tap();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.locator("#companyCode")).toBeVisible();
  await page.locator("#companyCode").fill(code);
  await page.getByRole("button", { name: "English" }).tap();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.locator("#ownerUsername")).toHaveValue("spring-manager");
  await login.locator("summary").tap();
  await page.setViewportSize({ width: 1366, height: 768 });
  await capture(page, "setup-simple-en");
  await save.tap();
  const link = page.getByTestId("owner-link");
  await expect(link).toHaveAttribute("href", "/login?setup=" + code);
  await expect(page.getByRole("heading", { name: "Shop created" })).toBeFocused();
  const company = (await get("/tenants")).find((row: { companyCode: string }) => row.companyCode === code);
  expect((await get("/tenants/" + company.id)).users[0].username).toBe("spring-manager");
  const [owner] = await Promise.all([page.waitForEvent("popup"), link.tap()]);
  await expect(owner.locator("#username")).toHaveValue("");
  await expect(owner.locator("#password")).toHaveValue("");
  await owner.close();
});

test("payment and refund require confirmation of the final details, with a visible amount and shop", async ({ page, request }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const { change, get } = await platform(page, request, "/invoices");
  const { tenant } = await shop(request, "blank");
  const sub = await get("/tenants/" + tenant.id + "/subscription");
  const date = (await get("/overview")).asOf;
  const bill = await change("/invoices", { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision,
    billingInterval: sub.billingInterval, periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate,
    amount: 82.75, overrideReason: "Agreed discount", currency: "ILS", dueDate: date });
  await page.goto("/admin/invoices?invoice=" + bill.id);
  await page.getByTestId("bill-pay").tap();
  const check = page.locator("#entryConfirmed");
  const confirm = page.getByTestId("confirm-entry");
  const summary = page.locator('label[for="entryConfirmed"]');
  const reference = page.locator("#entryReference");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(check).toBeDisabled();
  await page.getByRole("radio", { name: "Cash" }).tap();
  await reference.fill("RC-012");
  await summary.tap();
  await expect(confirm).toBeEnabled();
  await page.getByRole("radio", { name: "Cash" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Bank transfer" })).toBeChecked();
  await expect(check).not.toBeChecked();
  await reference.fill("TR-0\u200B12");
  await expect(check).toBeDisabled();
  await reference.fill("TR-012");
  await summary.tap();
  await reference.fill("TR-013");
  await expect(check).not.toBeChecked();
  await summary.tap();
  await page.locator("#entryDate").fill("");
  await expect(check).toBeDisabled();
  await page.locator("#entryDate").fill(date);
  await expect(confirm).toBeDisabled();
  await summary.tap();
  await expect(summary).toContainText("82.75");
  await expect(summary).toContainText(tenant.companyCode);
  await expect(summary).toContainText(bill.invoiceNumber);
  await capture(page, "confirm-tablet-en");
  expect(await accessibilityFailures(page)).toEqual([]);
  await page.getByRole("button", { name: "العربية" }).tap();
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(summary).toContainText(tenant.nameAr);
  const identifiers = summary.locator('bdi[dir="ltr"]');
  await expect(identifiers).toHaveCount(2);
  expect(await identifiers.evaluateAll(nodes => nodes.every(node => node.clientHeight <= parseFloat(getComputedStyle(node).lineHeight) + 1))).toBe(true);
  expect(await page.locator("#entryMethod label").evaluateAll(labels =>
    labels.length === 4 && labels.every(label => label.clientHeight >= 44 && label.clientWidth >= 44))).toBe(true);
  await expect(check).toBeChecked();
  await confirm.scrollIntoViewIfNeeded();
  await capture(page, "confirm-phone-ar");
  await confirm.tap();
  await expect(page.locator("main :focus")).toHaveText("مدفوعة");
  await page.getByTestId("bill-refund").tap();
  await page.locator('#entryMethod input[value="cash"]').tap();
  await reference.fill("C-010");
  await expect(check).toBeDisabled();
  await page.locator("#entryReason").fill("إلغاء");
  await summary.tap();
  await page.locator("#entryReason").fill("إلغاء الاشتراك");
  await expect(check).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await summary.tap();
  await confirm.tap();
  await expect(page.getByTestId("bill-history")).toContainText("C-010");
  const result = await get("/invoices/" + bill.id);
  expect(result.events).toHaveLength(3);
  expect(result.events[1]).toMatchObject({ kind: "payment", amount: 82.75, method: "bank", reference: "TR-013" });
  expect(result.events[2]).toMatchObject({ kind: "refund", amount: 82.75, method: "cash", reference: "C-010" });
});
