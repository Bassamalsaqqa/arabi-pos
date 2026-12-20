import { expect, test } from "@playwright/test";
import { capture, platform } from "./platform";
import { admin, base, shop } from "./shop";

test("admin sign-in separates invalid credentials from connection loss and expires the session on logout", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/admin/login");
  await page.evaluate(() => localStorage.setItem("pos.locale","en"));
  await page.reload();
  await page.locator("#email").fill("admin@palsync.test");
  await page.locator("#password").fill("wrong");
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  await button.click();
  const alert = page.locator("form [role=alert]");
  await expect(alert).toContainText(/email|password/i, { timeout: 2600 });
  await page.route("**/admin/auth/login", route => route.abort("failed"), { times: 1 });
  await page.locator("#password").fill("admin123");
  await button.click();
  await expect(alert).toContainText(/connection/i);
  await capture(page, "platform-login-offline");
  await button.click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId("billing-totals")).toBeVisible();
  const token = await page.evaluate(() => sessionStorage.getItem("pos.remote.admin-token"));
  await page.getByTestId("platform-logout").click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  expect(await page.evaluate(() => sessionStorage.getItem("pos.remote.admin-token"))).toBeNull();
  const denied = await request.get(base + "/admin/overview", { headers: { Authorization: "Bearer " + token } });
  expect(denied.status()).toBe(401);
  await page.goBack();
  await expect(page.getByTestId("billing-totals")).toHaveCount(0);
});

for (const locale of ["ar", "en"] as const) {
  test("home leads with company follow-up and separates four amounts · " + locale, async ({ page, request }) => {
    const { session } = await shop(request);
    if (locale === "ar") await page.setViewportSize({ width: 360, height: 740 });
    const { get, change } = await platform(page, request, "/tenants", locale);
    const sub = await get("/tenants/" + session.tenant.id + "/subscription");
    await change("/subscriptions/" + sub.id, { billingStatus: "due", reason: "Check upcoming payment", revision: sub.revision }, "PATCH");
    await page.goto("/admin");
    const totals = page.getByTestId("billing-totals");
    await expect(totals).toBeVisible({ timeout: 3500 });
    const overview = await get("/overview");
    const money = new Intl.NumberFormat(locale === "ar" ? "ar-PS" : "en-US", {
      style: "currency", currency: "ILS", numberingSystem: "latn", minimumFractionDigits: 2, maximumFractionDigits: 2,
    });
    for (const key of ["collected", "monthlyEstimate", "issued", "overdue"]) {
      await expect(totals.getByTestId(key)).toHaveText(money.format(Number(overview[key])));
    }
    const attention = page.getByTestId("follow-up");
    await expect(attention).toContainText(session.tenant.companyCode);
    await capture(page, "platform-home-" + locale);
    await attention.getByRole("link").filter({ hasText: session.tenant.companyCode }).click();
    await expect(page).toHaveURL(new RegExp("tenant=" + session.tenant.id));
  });
}

test("admin settings wait for both values, retry a failed load, reject stale edits and read back the saved policy", async ({ page, request }) => {
  const settings = "**/api/v1/admin/settings/security";
  let fail = true;
  await page.route(settings, async route => fail ? route.fulfill({ status: 503, json: { error: { code: "offline" } } }) : route.continue());
  const { get, change } = await platform(page, request, "/settings");
  const initial = await get("/settings/security");
  const before = { minimumPasswordLength: initial.minimumPasswordLength, trialDurationDays: initial.trialDurationDays };
  const restore = async () => change("/settings/security", { ...before, revision: (await get("/settings/security")).revision }, "PATCH");
  const save = page.getByTestId("save-policy");
  const days = page.locator("#trial-days");
  const length = page.locator("#password-minimum");
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible({ timeout: 4000 });
  await expect(save).toHaveCount(0);
  fail = false;
  await page.getByRole("main").getByRole("button", { name: /Try again|Retry/ }).click();
  await expect(length).toHaveValue(String(initial.minimumPasswordLength));
  await expect(days).toHaveValue(String(initial.trialDurationDays));
  try {
    await days.fill("٩١");
    await expect(save).toBeDisabled();
    await days.fill("١٧");
    await length.fill("٨");
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: /Saved/ }).first()).toBeVisible();
    await page.reload();
    await expect(length).toHaveValue("8");
    await expect(days).toHaveValue("17");
    await restore();
    await length.fill("12");
    await save.click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(/changed/i);
    expect(await get("/settings/security")).toMatchObject(before);
  } finally { await restore(); }
});

test("a failed identity refresh keeps the session for an explicit retry and a revoked admin cannot go back", async ({ page, request }) => {
  await page.route("**/admin/auth/me", route => route.fulfill({ status: 503, json: { error: { code: "unavailable" } } }), { times: 1 });
  const { headers } = await platform(page, request, "");
  await expect(page.getByRole("alert")).toBeVisible({ timeout: 3000 });
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("button", { name: /Try again|Retry/ }).click();
  await expect(page.getByTestId("billing-totals")).toBeVisible();
  expect((await request.post(base + "/admin/auth/logout", { headers })).status()).toBe(204);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByTestId("billing-totals")).toHaveCount(0);
});

test("admin pages never reveal platform data to a merchant token", async ({ page, request }) => {
  const { session } = await shop(request);
  const headers = await admin(request);
  expect((await request.get(base + "/admin/tenants", { headers })).ok()).toBe(true);
  await page.goto("/admin/login");
  await page.evaluate(token => {
    sessionStorage.setItem("pos.remote.admin-token", token);
    sessionStorage.setItem("pos.remote.merchant-token", token);
  }, session.token);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await expect(page.getByTestId("billing-totals")).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("pos.remote.merchant-token"))).toBe(session.token);
});

test("a brief identity outage keeps the draft until an explicit retry and settings can reload the same version", async ({ page, request }) => {
  const { get, change } = await platform(page, request, "/settings");
  const field = page.locator("#trial-days");
  const policy = await get("/settings/security");
  const days = policy.trialDurationDays;
  const update = (trialDurationDays: number, revision: string) => change("/settings/security",
    { trialDurationDays, minimumPasswordLength: policy.minimumPasswordLength, revision }, "PATCH");
  const next = days === 90 ? 89 : days + 1;
  await field.fill(String(next));
  await page.route("**/admin/auth/me", route => route.fulfill({ status: 503, json: { error: { code: "unavailable" } } }), { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(field).toHaveValue(String(next), { timeout: 1800 });
  await page.getByRole("button", { name: /Try again|Retry/ }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(field).toHaveValue(String(next));
  try {
    await page.getByTestId("save-policy").click();
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    await update(days, (await get("/settings/security")).revision);
    await field.fill("56");
    await page.getByTestId("save-policy").click();
    await page.getByRole("button", { name: "Reload latest" }).click();
    await expect(field).toHaveValue(String(days));
  } finally { await update(days, (await get("/settings/security")).revision); }
});

test("returning to policy shows the saved trial and refetches pristine fields without losing a new edit", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  const { get, change } = await platform(page, request, "/settings");
  const field = page.locator("#trial-days");
  const policy = await get("/settings/security");
  const next = policy.trialDurationDays === 18 ? 19 : 18;
  const reset = async () => change("/settings/security", { ...policy, revision: (await get("/settings/security")).revision }, "PATCH");
  try {
    await field.fill(String(next));
    await page.getByTestId("save-policy").click();
    await expect(page.getByRole("status").filter({ hasText: /Saved/ })).toBeVisible();
    await page.locator('aside nav a[href="/admin/tenants"]').first().click();
    await expect(field).toHaveCount(0);
    await page.locator('aside nav a[href="/admin/settings"]').first().click();
    await expect(field).toHaveValue(String(next), { timeout: 2000 });
    await reset();
    const refresh = async () => {
      const reload = page.waitForResponse(r => r.url().endsWith("/admin/settings/security"));
      await page.evaluate(() => { window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); });
      await reload;
    };
    await refresh();
    await expect(field).toHaveValue(String(policy.trialDurationDays));
    await field.fill("40");
    await refresh();
    await expect(field).toHaveValue("40");
  } finally { await reset(); }
});
