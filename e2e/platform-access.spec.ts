import { expect, test } from "@playwright/test";
import { platformText } from "../src/i18n/platform";
import type { PlatformOverview } from "../src/types/platform";
import { expectSummaryAmount, ils } from "./summary-amount";
import { capture, platform } from "./platform";
import { expectSearchHint } from "./search-hint";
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

async function dueCompanyBeyondSix({ get, change }: Awaited<ReturnType<typeof platform>>) {
  const createDue = async (terms: object) => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const companyCode = "follow-" + suffix;
    const { tenant } = await change("/tenants", {
      companyCode, name: "Cedar Market " + suffix, nameAr: "أسواق الأرز " + suffix,
      ownerName: "Shop Owner", ownerUsername: "owner", ownerEmail: companyCode + "@example.test",
      ownerPassword: "test-register-54321", branchName: "Ramallah", preset: "blank", ...terms,
    });
    const sub = await get("/tenants/" + tenant.id + "/subscription");
    const due = await change("/subscriptions/" + sub.id, {
      billingStatus: "due", reason: "Check upcoming payment", revision: sub.revision,
    }, "PATCH");
    return { tenant, due };
  };

  // Undated rows without overdue invoices sort last. Trials leave the monthly estimate unchanged.
  const before: PlatformOverview = await get("/overview");
  const dated = before.attention.filter(row => row.oldestDue || row.deadline);
  for (let n = dated.length; n < 6; n++) await createDue({ status: "trial" });

  const plan = await get("/plans/plan_pro");
  const { tenant, due } = await createDue({ plan: "pro", status: "active", billingInterval: "monthly", rate: plan.monthlyPrice });
  // A long trial or annual plan can sort after a fresh monthly subscription.
  const overview: PlatformOverview = await get("/overview");
  if (overview.attention.slice(0, 6).some(row => row.tenantId === tenant.id)) {
    const deadline = overview.attention[6]?.deadline;
    if (!deadline) throw new Error("Expected six other dated follow-ups before extending the test company");
    // Allow for the conversion from a UTC timestamp to a local-midnight deadline.
    const after = new Date(Date.parse(deadline) + 2 * 86400000).toISOString().slice(0, 10);
    await change("/subscriptions/" + due.id + "/extend", {
      currentPeriodEndsAt: after, revision: due.revision, reason: "Check follow-up beyond the first six",
    });
  }
  return tenant;
}

for (const locale of ["ar", "en"] as const) {
  test("operator identity stays accessible through phone rotation · " + locale, async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await platform(page, request, "", locale);
    const more = page.locator(".platform-dock > button");
    await more.press("Enter");
    await expect(page.getByRole("dialog").getByText("Development Admin")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
    for (const [width, height] of [[568, 320], [640, 360]]) {
      await page.setViewportSize({ width, height });
      await expect(page.locator("header").getByText("Development Admin")).toBeInViewport();
    }
  });

  test("phone billing totals keep the currency and full amount on one line · " + locale, async ({ page, request }) => {
    const language = locale === "ar" ? 0 : 1;
    const amount = 13_612;
    const expected = ils(amount, locale);
    await page.route("**/api/v1/admin/overview", async route => {
      const response = await route.fetch();
      const json: { data: PlatformOverview } = await response.json();
      // Keep the summary independent of companies and invoices created by other tests.
      json.data = {
        ...json.data, attention: [], incomplete: false,
        collected: amount, issued: amount, overdue: amount, monthlyEstimate: amount,
      };
      await route.fulfill({ response, json });
    });
    await page.setViewportSize({ width: 320, height: 740 });
    await platform(page, request, "", locale);
    const totals = page.getByTestId("billing-totals");
    await expect(totals).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");

    for (const size of [100, 125]) {
      await page.evaluate(percent => { document.documentElement.style.fontSize = percent + "%"; }, size);
      for (const width of [320, 360, 412]) {
        await test.step(`${width}px at ${size}% text`, async () => {
          await page.setViewportSize({ width, height: 740 });
          await totals.getByTestId("monthlyEstimate").scrollIntoViewIfNeeded();
          await capture(page, `platform-totals-${locale}-${width}-${size}`);
          for (const key of ["collected", "issued", "overdue", "monthlyEstimate"] as const) {
            const value = totals.getByTestId(key);
            await expectSummaryAmount(value, expected);
            if (key !== "collected") {
              const action = totals.getByRole("button", { name: platformText[key][language] });
              await expect(action).toContainText(expected);
              await action.click({ trial: true });
            }
          }
        });
      }
    }
  });

  test("home leads with company follow-up and separates four amounts · " + locale, async ({ page, request }) => {
    const language = locale === "ar" ? 0 : 1;
    if (locale === "ar") await page.setViewportSize({ width: 360, height: 740 });
    const api = await platform(page, request, "/tenants", locale);
    const tenant = await dueCompanyBeyondSix(api);
    await page.goto("/admin");
    const totals = page.getByTestId("billing-totals");
    await expect(totals).toBeVisible({ timeout: 3500 });
    const overview: PlatformOverview = await api.get("/overview");
    for (const key of ["collected", "monthlyEstimate", "issued", "overdue"] as const) {
      await expect(totals.getByTestId(key)).toHaveText(ils(Number(overview[key]), locale));
    }
    const attention = page.getByTestId("follow-up");
    const rows = attention.getByRole("listitem");
    const target = attention.getByRole("link").filter({ hasText: tenant.companyCode });
    const more = attention.getByRole("button", { name: platformText.more[language], exact: true });
    const search = attention.getByRole("searchbox", { name: platformText.billSelect[language], exact: true });
    const findTarget = async (query: string) => {
      await search.fill(query);
      await expect(rows).toHaveCount(1);
      await expect(target).toContainText(locale === "ar" ? tenant.nameAr : tenant.name);
      await expect(more).toHaveCount(0);
    };
    expect(overview.attention.findIndex(row => row.tenantId === tenant.id)).toBeGreaterThanOrEqual(6);
    await expect(rows).toHaveCount(6);
    await expect(target).toHaveCount(0);
    const initialSize = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 740 });
    await expectSearchHint(search, platformText.billSelect[language]);
    await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
    await expectSearchHint(search, platformText.billSelect[language]);
    await capture(page, "hint-follow-up-" + locale + "-320-125");
    await findTarget(tenant.companyCode);
    // A payment warning can describe either a trial or a paid period.
    const row = overview.attention.find(item => item.tenantId === tenant.id)!;
    expect(row.reasons).toContain("due");
    expect(row.oldestDue).toBeNull();
    expect(row.deadline).toBeTruthy();
    const end = await page.evaluate(({ deadline, locale }) => new Intl.DateTimeFormat(
      locale === "ar" ? "ar-EG" : "en-US",
      { dateStyle: "medium", numberingSystem: "latn", timeZone: "Asia/Hebron" },
    ).format(new Date(deadline)), { deadline: row.deadline!, locale });
    await expect(target).toContainText(platformText.trialOrServiceEnd[language] + " " + end);
    await expect(target).not.toContainText(platformText.oldestInvoiceDue[language]);
    for (const width of [320, 640]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await target.evaluate(row => row.scrollWidth <= row.clientWidth)).toBe(true);
    }
    await page.evaluate(() => { document.documentElement.style.removeProperty("font-size"); });
    await page.setViewportSize(initialSize);
    await findTarget(tenant.name.toLowerCase());
    await search.clear();
    await expect(rows).toHaveCount(6);
    await more.click();
    await expect(rows.nth(6)).toContainText(overview.attention[6].companyCode);
    await capture(page, "platform-home-expanded-" + locale);

    await search.fill("missing-" + crypto.randomUUID());
    await expect(attention.getByText(platformText.none[language], { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(0);
    await expect(more).toHaveCount(0);
    await attention.getByRole("button", { name: platformText.clearSearch[language], exact: true }).click();
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(rows).toHaveCount(6);
    await expect(more).toBeVisible();
    await expect(target).toHaveCount(0);

    await findTarget(tenant.nameAr.replaceAll("أ", "ا"));
    await search.clear();
    await expect(target).toHaveCount(0);
    await findTarget("  " + tenant.companyCode.toUpperCase() + "  ");
    await expect(attention).toContainText(tenant.companyCode);
    await capture(page, "platform-home-" + locale);
    await target.click();
    await expect(page).toHaveURL(url => url.pathname === "/admin/tenants"
      && url.searchParams.get("tenant") === tenant.id && url.searchParams.get("tab") === "subscription");
    await expect(page.getByTestId("company-info")).toContainText(tenant.companyCode);
    await expect(page.getByTestId("subscription-actions")).toBeVisible();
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
