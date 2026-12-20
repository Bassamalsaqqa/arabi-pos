import { expect, test, type Page } from "@playwright/test";
import { capture, platform } from "./platform";
import { base, shop } from "./shop";

const password = "test-market-owner-2456";
async function setup(page: Page, locale: string) {
  const save = page.getByTestId("create-company");
  await expect(save).toBeVisible({ timeout: 3000 });
  const codeField = page.locator("#companyCode");
  const code = "nablus-" + crypto.randomUUID().slice(0, 8);
  await page.locator("#companyName").fill(locale === "ar" ? "مخبز السّاحة" : "Square Bakery");
  await expect(codeField).toHaveValue(/^[a-z0-9_-]{4,80}$/);
  await codeField.fill(code);
  await page.locator("#ownerName").fill("سمر محمود");
  await page.locator("#ownerEmail").fill(code + "@example.test");
  await expect(page.locator("#ownerUsername")).toHaveValue("owner");
  await expect(page.locator("#ownerPassword")).toHaveValue("");
  await expect(save).toBeDisabled();
  await page.locator("#ownerPassword").fill(password);
  await expect(save).toBeEnabled();
  return { code, save };
}

for (const locale of ["ar", "en"] as const) {
  test("simple setup survives a lost reply, then the owner signs in separately and adds a product · " + locale, async ({ page, request }) => {
    if (locale === "ar") await page.setViewportSize({ width: 360, height: 740 });
    const attempts: string[] = [];
    await page.route("**/api/v1/admin/tenants", async route => {
      if (route.request().method() !== "POST") return route.continue();
      attempts.push(route.request().headers()["idempotency-key"]);
      if (attempts.length > 1) return route.continue();
      const saved = await route.fetch();
      expect(saved.status(), await saved.text()).toBe(201);
      await route.fulfill({ status: 502, json: { error: { code: "connection_lost" } } });
    });
    const { get } = await platform(page, request, "/tenants?new=1", locale);
    const { code, save } = await setup(page, locale);
    const summary = page.getByTestId("setup-summary");
    await expect(summary).toContainText(String((await get("/settings/security")).trialDurationDays));
    await expect(summary).toContainText(/ILS|شيكل/);
    await expect(summary).toContainText(code);
    await expect(page.locator("main input:visible")).toHaveCount(6);
    await capture(page, "company-start-" + locale);
    await save.click();
    await expect(page.locator("main [role=alert]")).toBeVisible();
    await expect(page.locator("#ownerPassword")).toHaveValue(password);
    await save.click();
    const link = page.getByTestId("owner-link");
    await expect(link).toBeVisible();
    await expect(page.locator("main")).not.toContainText(password);
    await expect(link).toHaveAttribute("href", "/login?setup=" + code);
    expect(attempts.length).toBe(2);
    expect(attempts[0]).toBeTruthy();
    expect(attempts[1]).toBe(attempts[0]);
    const created = (await get("/tenants")).filter((t: { companyCode: string }) => t.companyCode === code);
    expect(created).toHaveLength(1);
    const company = await get("/tenants/" + created[0].id);
    expect(company.tenant).toMatchObject({ status: "trial", plan: "trial", productsCount: 0, city: null });
    expect(company.stores).toHaveLength(1);
    expect(company.users).toHaveLength(1);
    expect((await get("/subscriptions")).filter((x: { tenantId: string }) => x.tenantId === created[0].id)).toHaveLength(1);
    await capture(page, "company-handoff-" + locale);
    const [owner] = await Promise.all([page.waitForEvent("popup"), link.click()]);
    try {
      await expect(owner.locator("#companyCode")).toHaveValue(code);
      expect(await owner.evaluate(() => sessionStorage.getItem("pos.remote.admin-token"))).toBeNull();
      await owner.locator("#username").fill("owner");
      await owner.locator("#password").fill(password);
      await owner.locator("button[type=submit]").click();
      await expect(owner).toHaveURL(/\/products\?new=1$/);
      const dialog = owner.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await dialog.locator("input").first().fill("خبز الطابون");
      await dialog.locator("#product-price").fill("٢٫٥٠");
      await dialog.getByRole("button", { name: /Save|حفظ/ }).click();
      await expect(dialog).toHaveCount(0);
      await expect(owner).toHaveURL(/\/products$/);
      await expect(owner.getByText("خبز الطابون").first()).toBeVisible();
      expect((await get("/tenants/" + created[0].id)).tenant.productsCount).toBe(1);
    } finally { await owner.close(); }
  });
}

test("company search tolerates a missing city, Arabic variants and old contact forms", async ({ page, request }) => {
  const { tenant } = await shop(request);
  const { get, change } = await platform(page, request, "/tenants", "ar");
  const search = page.locator("main input").first();
  await search.fill("إختبار غير موجود");
  await expect(page.getByTestId("company-results")).toContainText("لا توجد");
  await search.fill("سُـوق فلسطين");
  const row = page.locator("main a").filter({ hasText: tenant.companyCode });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId("company-info")).toContainText(tenant.companyCode);
  await page.getByTestId("edit-contact").click();
  await page.locator("#city").fill("نابلس");
  await change("/tenants/" + tenant.id, { revision: (await get("/tenants/" + tenant.id)).tenant.revision, city: "جنين" }, "PATCH");
  await page.getByTestId("save-contact").click();
  await expect(page.locator('main [role="alert"]')).toContainText("تغيّرت");
  await expect(page.locator("#city")).toHaveValue("نابلس");
  await page.getByRole("button", { name: "تحميل آخر نسخة" }).click();
  await expect(page.locator("#city")).toHaveValue("جنين");
  await page.locator("#city").fill("الخليل");
  await page.getByTestId("save-contact").click();
  await expect(page.getByTestId("company-info")).toContainText("الخليل");
  expect((await get("/tenants/" + tenant.id)).tenant.city).toEqual("الخليل");
});

test("creating a branch and changing owner access requires confirmation and keeps the account lock separate", async ({ page, request }) => {
  const { tenant, owner, headers } = await shop(request);
  await page.setViewportSize({ width: 360, height: 740 });
  const path = "/tenants?tenant=" + tenant.id;
  const { get } = await platform(page, request, path + "&tab=branches");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Add branch", exact: true }).click({ timeout: 3500 });
  await main.locator("#branchName").fill("Jenin");
  await main.getByRole("button", { name: "Save branch" }).click();
  await expect(main).toContainText("Jenin");
  const after = await get("/tenants/" + tenant.id);
  expect(after.stores).toHaveLength(2);
  expect(after.users[0].storeIds).toHaveLength(2);
  await main.locator('a[href*="tab=access"]').first().click();
  await main.getByRole("button", { name: "Reset owner password" }).click();
  const reset = main.getByTestId("confirm-reset");
  await expect(reset).toBeDisabled();
  await main.locator("#ownerPassword").fill(password);
  await main.locator("#confirmCompany").fill(tenant.companyCode);
  await expect(reset).toBeDisabled();
  await main.locator("#resetReason").fill("Verified the owner in person");
  await capture(page, "company-reset-phone");
  await reset.click();
  await expect(main).toContainText("Password changed");
  expect((await request.get(base + "/auth/me", { headers })).status()).toBe(401);
  const login = () => request.post(base + "/auth/login", { data: { ...owner, password } });
  expect((await login()).status()).toBe(200);
  await main.getByRole("button", { name: "Lock company", exact: true }).click();
  const confirm = main.getByTestId("confirm-lock");
  await expect(confirm).toBeDisabled();
  await expect(main.getByTestId("account-lock")).toContainText(tenant.companyCode);
  await main.locator("#lockReason").fill("Business closed");
  await confirm.click();
  await expect(main.getByRole("button", { name: "Unlock company" })).toBeVisible();
  expect((await login()).status()).toBe(403);
  expect((await get("/tenants/" + tenant.id + "/subscription")).status).toBe("active");
  await main.getByRole("button", { name: "Unlock company" }).click();
  await main.locator("#lockReason").fill("Confirmed reopening");
  await main.getByTestId("confirm-lock").click();
  await expect(main.getByRole("button", { name: "Lock company", exact: true })).toBeVisible();
  expect((await login()).status()).toBe(200);
});

test("changed trial duration is reviewed without losing the onboarding draft or accidentally starting a paid term", async ({ page, request }) => {
  const { get, change } = await platform(page, request, "/tenants?new=1");
  const { code, save } = await setup(page, "en");
  const before = await get("/settings/security");
  const days = before.trialDurationDays === 21 ? 14 : 21;
  try {
    await change("/settings/security", { ...before, trialDurationDays: days }, "PATCH");
    await save.click();
    await expect(page.locator('main [role="alert"]')).toContainText("terms changed");
    await expect(save).toBeDisabled();
    await page.getByRole("button", { name: "Reload latest" }).click();
    await expect(page.getByTestId("setup-summary")).toContainText(days + " days");
    await expect(page.locator("#ownerPassword")).toHaveValue(password);
    await expect(page.locator("#companyCode")).toHaveValue(code);
    await save.click();
    await expect(page.getByTestId("owner-link")).toBeVisible();
    const created = (await get("/tenants")).find((t: { companyCode: string }) => t.companyCode === code);
    expect(created.status).toBe("trial");
    const subscription = await get("/tenants/" + created.id + "/subscription");
    expect(subscription.status).toBe("trialing");
    expect((Date.parse(subscription.periodEnd) - Date.parse(subscription.periodStart)) / 86400000).toBe(days);
  } finally {
    await change("/settings/security", { ...before, revision: (await get("/settings/security")).revision }, "PATCH");
  }
});

test("advanced setup quotes the actual annual plan and makes the starter inventory explicit", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { get } = await platform(page, request, "/tenants?new=1", "ar");
  const { code, save } = await setup(page, "ar");
  const pro = (await get("/plans")).find((row: { code: string }) => row.code === "pro");
  await page.locator("main summary").click();
  await page.locator("#startAs").selectOption("active");
  await page.locator("#startPlan").selectOption("pro");
  await page.locator("#interval").selectOption("yearly");
  await page.locator("#branchName").fill("فرع جنين");
  await page.locator("#preset").selectOption("bakery");
  await expect(page.locator("main")).toContainText("مخزون افتتاحي");
  const summary = page.getByTestId("setup-summary");
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toContainText(Number(pro.yearlyPrice).toFixed(2));
  await capture(page, "company-annual-ar");
  await save.click();
  await expect(page.getByTestId("owner-link")).toBeVisible();
  const created = (await get("/tenants")).find((t: { companyCode: string }) => t.companyCode === code);
  expect(created).toMatchObject({ plan: "pro", status: "active" });
  expect(created.productsCount).toBeGreaterThan(0);
  expect((await get("/tenants/" + created.id)).stores[0].name).toBe("فرع جنين");
  expect(await get("/tenants/" + created.id + "/subscription")).toMatchObject({ billingInterval: "yearly", rate: pro.yearlyPrice });
});

test("lock is unavailable while an operator still needs to count a drawer", async ({ page, request }) => {
  const { tenant, headers } = await shop(request);
  const shift = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 } });
  expect(shift.ok()).toBeTruthy();
  await platform(page, request, "/tenants?tenant=" + tenant.id + "&tab=access", "ar");
  const lock = page.getByTestId("account-lock");
  await expect(lock.getByRole("button", { name: "قفل الشركة" })).toBeDisabled();
  await expect(lock).toContainText("إغلاق جميع الورديات");
  await capture(page, "company-locked-ar");
});
