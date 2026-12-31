import { expect, test } from "@playwright/test";
import { pause } from "./till";

const built = process.env.E2E_BUILD === "1" || (!!process.env.CI && process.env.E2E_BUILD !== "0");
test.skip(!built, "Requires the hashed production assets");

for (const [path, module] of [["/", "DashboardPage"], ["/reports?period=week", "ReportsPage"]]) {
  test(`${path} loads only its page code while checking an expired session`, async ({ page }) => {
    const lookup = pause();
    const assets: string[] = [];
    const business: string[] = [];
    await page.addInitScript(() => sessionStorage.setItem("pos.remote.merchant-token", "expired"));
    page.on("request", request => {
      const { pathname } = new URL(request.url());
      const asset = /^\/assets\/([A-Za-z]+Page)-[\w-]+\.js$/.exec(pathname);
      if (asset) assets.push(asset[1]);
      if (pathname.startsWith("/api/v1/") && !["/api/v1/auth/me", "/api/v1/health"].includes(pathname)) {
        business.push(pathname);
      }
    });
    await page.route("**/api/v1/auth/me", async route => {
      await lookup.gate;
      await route.fulfill({ status: 401, json: {} });
    });

    try {
      await Promise.all([
        page.waitForRequest("**/api/v1/auth/me"),
        page.waitForResponse(`**/assets/${module}-*.js`),
        page.goto(path, { waitUntil: "domcontentloaded" }),
      ]);
      expect(assets).toEqual([module]);
      await expect(page.locator("main")).toHaveCount(0);
    } finally {
      lookup.release();
    }
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator("#companyCode")).toBeVisible();
    expect(business).toEqual([]);
  });
}

test("anonymous dashboard and report links skip protected page code", async ({ page }) => {
  const assets: string[] = [];
  page.on("request", request => {
    const { pathname } = new URL(request.url());
    if (/^\/assets\/(DashboardPage|ReportsPage|PosPage)-/.test(pathname)) assets.push(pathname);
  });
  for (const path of ["/", "/reports"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator("#companyCode")).toBeVisible();
  }
  expect(assets).toEqual([]);
});
