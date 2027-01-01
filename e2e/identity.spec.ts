import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { dictionaries } from "../src/i18n/dictionaries";

async function proof(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png", animations: "disabled" });
}

async function skipOpening(page: Page) {
  await expect(page.locator("#opening-float")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/cash-sessions$/);
}

async function signIn(page: Page, user: { companyCode: string; username: string; password: string }) {
  for (const key of ["companyCode", "username", "password"] as const) await page.locator("#" + key).fill(user[key]);
  await page.locator('button[type="submit"]').click();
}

test("Arabic sign-in preserves input on a failed connection and remembers only the company by choice", async ({ page, request }) => {
  const { owner } = await shop(request);
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("#companyCode")).toBeVisible();
  await proof(page, "login-desktop-ar");
  await page.setViewportSize({ width: 320, height: 568 });
  await proof(page, "login-phone-ar");
  await expect(page.locator('button[type="submit"]')).toBeInViewport({ ratio: 1 });
  await page.route("**/auth/login", route => route.fulfill({ status: 503, json: {} }));
  await page.getByRole("checkbox").click();
  await signIn(page, owner);
  await expect(page.getByRole("alert")).toContainText("الاتصال");
  await expect(page.locator("#username")).toHaveValue(owner.username);
  await page.unroute("**/auth/login");
  await page.getByRole("button", { name: "English" }).click();
  await signIn(page, { ...owner, password: "wrong-password" });
  await expect(page.getByRole("alert")).toContainText(/incorrect|invalid/i);
  await proof(page, "login-error-en");
  await signIn(page, owner);
  await expect(page).toHaveURL(/\/pos$/);
  await skipOpening(page);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /Sign out|Log ?out/ }).click();
  await expect(page.locator("#companyCode")).toHaveValue(owner.companyCode);
  await expect(page.locator("#password")).toBeEmpty();
  await expect(page.locator("#username")).toBeEmpty();
  await page.getByRole("checkbox").click();
  await signIn(page, owner);
  await expect(page).toHaveURL(/\/pos$/);
  expect(await page.evaluate(() => localStorage.getItem("pos.rememberedCompanyCode"))).toBeNull();
});

test("branch picker recovers a failed selection and switching starts with the correct branch", async ({ page, request }) => {
  const { adminHeaders, tenant, owner } = await shop(request);
  const created = await request.post(base + "/admin/tenants/" + tenant.id + "/stores", {
    headers: adminHeaders, data: { name: "Jericho", nameAr: "أريحا", address: "وسط المدينة" },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await signIn(page, owner);
  await expect(page).toHaveURL(/\/select-store$/);
  await expect(page.getByRole("heading", { name: /سوق فلسطين/ })).toBeVisible();
  await page.route("**/auth/select-store", route => route.fulfill({ status: 503, json: {} }));
  const branch = page.getByRole("button", { name: /أريحا/ });
  await branch.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await proof(page, "branches-error-ar");
  await page.unroute("**/auth/select-store");
  await branch.click();
  await expect(page).toHaveURL(/\/pos$/);
  await page.goto("/select-store");
  await expect(page.getByRole("button", { name: /أريحا/ })).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: /رام الله/ }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await skipOpening(page);
  await page.getByRole("button", { name: "المزيد" }).click();
  await expect(page.getByRole("dialog")).toContainText("رام الله");
  await proof(page, "merchant-menu-ar");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "المزيد" })).toBeFocused();
});

test("a temporary session lookup failure offers retry without erasing the session or the requested destination", async ({ page, request }) => {
  const { session } = await shop(request);
  await page.route("**/auth/me", route => route.fulfill({ status: 503, json: {} }));
  await visit(page, session.token, "/orders");
  await expect(page.getByRole("alert")).toContainText(/connection|session/i);
  await page.unroute("**/auth/me");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Receipts" })).toBeVisible();
  await page.goto("/unknown-path");
  await expect(page.getByRole("heading", { name: /not found/i })).toBeVisible();
  await page.getByRole("link", { name: /sale|sell|point of sale|POS/i }).click();
  await expect(page).toHaveURL(/\/pos$/);
});

for (const locale of ["en", "ar"] as const) {
  test("two actions switch the catalog without visiting Sell · " + locale, async ({ page, request }) => {
    const { session, tenant, adminHeaders } = await shop(request);
    const branch = await request.post(base + "/admin/tenants/" + tenant.id + "/stores", {
      headers: adminHeaders, data: { name: "Jericho", nameAr: "أريحا" },
    });
    expect(branch.ok()).toBeTruthy();
    const words = dictionaries[locale];
    const drawer: string[] = [];
    page.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/cash-sessions/current")) drawer.push(request.method());
    });
    await page.setViewportSize(locale === "en" ? { width: 1366, height: 768 } : { width: 320, height: 568 });
    await visit(page, session.token, "/products", locale);
    const selectAll = page.getByRole("checkbox", { name: words["catalog.selectPage"] });
    await selectAll.check();
    const switcher = page.getByTestId("counter-identity").getByRole("button", { name: new RegExp(words["branch.switch"]) });
    await switcher.click();
    await page.getByRole("menuitem", { name: /Jericho|أريحا/ }).click();
    await expect(page.getByText(words["catalog.first"])).toBeVisible();
    await expect(switcher).toContainText(locale === "ar" ? "أريحا" : "Jericho");
    await expect(page).toHaveURL(/\/products$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(drawer).toEqual([]);
    await page.reload();
    await expect(page.getByText(words["catalog.first"])).toBeVisible();
    await switcher.press("Enter");
    await page.getByRole("menuitem", { name: /Ramallah|رام الله/ }).press("Enter");
    await expect(selectAll).not.toBeChecked();
    await expect(selectAll).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await proof(page, "branch-products-" + locale);
    expect(drawer).toEqual([]);
  });
}
