import { expect, test } from "@playwright/test";
import type { PlanDefinition } from "../src/types";
import { accessibilityFailures } from "./accessibility";
import { capture, platform } from "./platform";
import { shop } from "./shop";

test.use({ hasTouch: true });

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  test("an unavailable trial requires an explicit priced choice · " + locale, async ({ page, request }) => {
    await page.setViewportSize({ width: ar ? 320 : 1366, height: 740 });
    const { get } = await platform(page, request, "/settings", locale);
    const plans: PlanDefinition[] = await get("/plans");
    // Change the plans read by this page only. Creation still checks the real Pro revision and price.
    await page.route("**/api/v1/admin/plans", route => route.fulfill({ json: {
      data: plans.map(p => p.code === "trial" ? { ...p, active: false } : p.code === "basic" ? { ...p, monthlyPrice: null } : p),
    } }));
    await page.goto("/admin/tenants?new=1");
    const code = "explicit-" + crypto.randomUUID().slice(0, 8);
    await page.locator("#companyName").fill("مخبز الربيع");
    await page.locator("#ownerName").fill("سمر");
    await page.locator("#ownerEmail").fill(code + "@example.test");
    await page.locator("#ownerPassword").fill("spring-bakery-24");
    await page.getByTestId("setup-login").locator("summary").tap();
    await page.locator("#companyCode").fill(code);
    const select = page.locator("#startPlan");
    const save = page.getByTestId("create-company");
    await expect(save).toBeDisabled();
    await expect(select).toBeVisible();
    await expect(select).toHaveValue("");
    expect(await select.locator("option:enabled").evaluateAll(options => options.map(o => o.getAttribute("value")))).toEqual(["pro"]);
    await page.getByTestId("setup-options").locator("summary").tap();
    await expect(select).toBeHidden();
    await page.getByRole("button", { name: ar ? "اختيار الخطة" : "Choose plan" }).press("Enter");
    await expect(select).toBeFocused();
    await capture(page, "setup-no-trial-" + locale);
    await select.selectOption("pro");
    await page.locator("#branchName").fill("رام الله");
    await expect(save).toBeEnabled();
    await save.tap();
    await expect(page.getByTestId("owner-link")).toHaveAttribute("href", "/login?setup=" + code + "&owner=1");
    const matches = (await get("/tenants")).filter((r: { companyCode: string }) => r.companyCode === code);
    expect(matches).toHaveLength(1);
    const company = await get("/tenants/" + matches[0].id);
    expect(company.tenant).toMatchObject({ name: "مخبز الربيع", plan: "pro", status: "trial" });
    expect(company.users).toHaveLength(1);
    expect(company.stores).toMatchObject([{ name: "رام الله" }]);
    expect((await get("/subscriptions")).filter((s: { tenantId: string }) => s.tenantId === matches[0].id)).toHaveLength(1);
  });

  test("no priced plans leads to authorized management and a password-free return · " + locale, async ({ page, request }) => {
    await page.setViewportSize({ width: ar ? 768 : 360, height: 800 });
    const { get } = await platform(page, request, "/settings", locale);
    const plans: PlanDefinition[] = await get("/plans");
    await page.route("**/api/v1/admin/plans", route => route.fulfill({ json: {
      data: plans.map(p => ({ ...p, monthlyPrice: null, yearlyPrice: null })),
    } }), { times: 1 });
    await page.goto("/admin/tenants?new=1");
    await expect(page.locator("#startPlan")).toBeDisabled();
    const manage = page.getByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" });
    const summary = page.getByTestId("setup-summary");
    await expect(page.getByRole("main").getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(manage).toBeInViewport({ ratio: 1 });
    await expect(summary).not.toContainText(ar ? "تجربة" : "Trial");
    await capture(page, "setup-no-plans-" + locale);
    const password = "fixture-" + crypto.randomUUID();
    await page.locator("#companyName").fill("متجر القدس");
    await page.locator("#ownerName").fill("ليلى");
    await page.locator("#ownerEmail").fill("draft@example.test");
    await page.locator("#ownerPassword").fill(password);
    await page.locator("#branchName").fill("نابلس");
    await page.getByTestId("setup-login").locator("summary").tap();
    const code = await page.locator("#companyCode").inputValue();
    await expect(page.getByTestId("create-company")).toBeDisabled();
    await manage.tap();
    await expect(page).toHaveURL(/\/admin\/plans$/);
    await expect(page.getByTestId("edit-plan_pro")).toBeEnabled();
    expect(await page.evaluate(secret => JSON.stringify([history.state, localStorage, sessionStorage]).includes(secret), password)).toBe(false);
    await page.getByRole("link", { name: ar ? "العودة لإنشاء الشركة" : "Return to setup" }).tap();
    await expect(page.locator("#companyName")).toHaveValue("متجر القدس");
    await expect(page.locator("#ownerName")).toHaveValue("ليلى");
    await expect(page.locator("#ownerEmail")).toHaveValue("draft@example.test");
    await expect(page.locator("#companyCode")).toHaveValue(code);
    await expect(page.locator("#branchName")).toHaveValue("نابلس");
    await expect(page.locator("#ownerPassword")).toHaveValue("");
    await expect(page.locator("#startPlan")).toHaveValue("trial");
    await expect(summary).toContainText(ar ? "تجربة" : "Trial");
    await expect(page.getByTestId("create-company")).toBeDisabled();
    await page.locator("#ownerPassword").fill(password);
    await expect(page.getByTestId("create-company")).toBeEnabled();
  });

  test("payment, reapplication and refund review the effective receipt · " + locale, async ({ page, request }) => {
    const { get, change } = await platform(page, request, "/invoices", locale);
    const { tenant } = await shop(request, "blank");
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    const date = (await get("/overview")).asOf;
    const draft = { tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: sub.billingInterval,
      periodStart: sub.periodStart, periodEnd: sub.periodEnd, rate: sub.rate, amount: sub.rate, currency: "ILS", dueDate: date };
    const first = await change("/invoices", draft);
    const path = "/invoices/" + first.id;
    const ref = "card-" + tenant.companyCode;
    await change(path + "/pay", { revision: 1, paymentMethod: "card", paymentReference: ref, paidAt: date, amount: sub.rate });
    const reversed = await change(path + "/reverse-payment", { revision: 2, reason: "Correct agreement" });
    const next = await change("/invoices", { ...draft, replacesInvoiceId: first.id,
      correctionReason: "Update agreement", replacesRevision: reversed.revision });
    await page.goto("/admin/invoices?invoice=" + next.id);
    await page.getByTestId("bill-pay").tap();
    const summary = page.locator('label[for="entryConfirmed"]');
    const check = page.locator("#entryConfirmed");
    const submit = page.getByTestId("confirm-entry");
    const review = async (method: string) => {
      await expect(summary).toContainText(method);
      await expect(summary).toContainText(sub.rate.toFixed(2));
      await expect(summary.locator("time")).toHaveAttribute("datetime", date);
    };
    await page.locator('#entryMethod input[value="cash"]').check();
    await page.locator("#entryReference").fill("new-cash");
    await review(ar ? "نقدًا" : "Cash");
    await check.check();
    await page.locator("#restorePayment").check();
    await expect(check).not.toBeChecked();
    await expect(submit).toBeDisabled();
    await review(ar ? "بطاقة" : "Card");
    await check.check();
    await submit.tap();
    await page.getByTestId("bill-refund").tap();
    await page.locator('#entryMethod input[value="bank"]').check();
    await page.locator("#entryReference").fill("refund-" + tenant.companyCode);
    await page.locator("#entryReason").fill("Refund agreed");
    await review(ar ? "حوالة بنكية" : "Bank transfer");
    await check.check();
    await page.locator("#entryDate").fill("");
    await expect(check).not.toBeChecked();
    await expect(summary.locator("time")).toHaveCount(0);
    await page.locator("#entryDate").fill(date);
    await expect(submit).toBeDisabled();
    await check.check();
    await submit.tap();
    await expect(page.getByTestId("bill-history")).toContainText("refund-" + tenant.companyCode);
    const { events } = await get("/invoices/" + next.id);
    expect(events).toMatchObject([{ kind: "issued" }, { kind: "payment", method: "card", reference: ref,
      relatedPaymentId: reversed.events[2].id }, { kind: "refund", method: "bank", amount: sub.rate }]);
  });

  test("both sign-ins have readable inputs and keyboard and touch visibility controls · " + locale, async ({ page }) => {
    await page.setViewportSize({ width: ar ? 768 : 1366, height: 900 });
    await page.addInitScript(lang => localStorage.setItem("pos.locale", lang), locale);
    for (const admin of [false, true]) {
      await page.goto(admin ? "/admin/login" : "/login");
      const fields = page.locator('form input:not([type=checkbox]):visible');
      await expect(fields).toHaveCount(admin ? 2 : 3);
      for (const input of await fields.all()) {
        await expect(input).toHaveCSS("font-size", "16px");
        await expect(input).toHaveCSS("height", "48px");
      }
      const password = page.locator("#password");
      const show = page.getByRole("button", { name: ar ? "إظهار كلمة المرور" : "Show password" });
      await expect(show).toHaveAttribute("aria-pressed", "false");
      await password.fill("synthetic-test");
      await password.press("Tab");
      await expect(show).toBeFocused();
      await show.press("Space");
      await expect(password).toHaveAttribute("type", "text");
      await page.getByRole("button", { name: ar ? "إخفاء كلمة المرور" : "Hide password" }).tap();
      await expect(password).toHaveAttribute("type", "password");
      await expect(password).toHaveValue("synthetic-test");
      await password.clear();
      await capture(page, (admin ? "admin" : "merchant") + "-signin-" + locale);
      expect(await accessibilityFailures(page)).toEqual([]);
    }
  });
}
