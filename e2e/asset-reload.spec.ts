import { expect, test, type Request } from "@playwright/test";
import { base, pos, shop, visit } from "./shop";
import { pause } from "./till";

const built = process.env.E2E_BUILD === "1" || (!!process.env.CI && process.env.E2E_BUILD !== "0");
test.skip(!built, "Requires the hashed production assets");

function posAsset(url: URL) {
  return url.origin === pos && !url.search && !url.hash
    ? /^\/assets\/PosPage-[A-Za-z0-9_-]+\.(css|js)$/.exec(url.pathname)?.[1]
    : undefined;
}

for (const { ext, pending } of [{ ext: "css" }, { ext: "js" }, { ext: "js", pending: true }]) {
  test(`missing POS ${ext} blocks payment until a fresh Arabic reload${pending ? " with session lookup pending" : ""}`, async ({ request, page }) => {
    const { session, headers } = await shop(request);
    const drawer = await request.post(base + "/cash-sessions", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
    });
    expect(drawer.ok()).toBeTruthy();

    const lookup = pending ? pause() : undefined;
    const held: Request[] = [];
    if (lookup) {
      // Keep interception active while the lookup is held. Removing the last
      // handler also continues in-flight requests.
      await page.route("**/api/v1/auth/me", async route => {
        held.push(route.request());
        await lookup.gate;
        await route.continue();
      });
    }

    // A failed modulepreload can be followed by a fresh import of the same JS.
    // Keep the asset missing for every attempt in this document.
    const missingAsset = (url: URL) => posAsset(url) === ext;
    let dropped = false;
    await page.route(missingAsset, route => {
      dropped = true;
      return route.abort("failed");
    });
    await visit(page, session.token, "/pos", "ar");
    await expect.poll(() => dropped).toBe(true);
    const error = page.getByRole("heading", { name: /تعذر تشغيل التطبيق/ });
    const till = page.locator(".till-workspace");
    await expect(error.or(till)).toBeVisible();
    await expect(page.locator(".till-workspace, #cash-received, .pos-action-primary")).toHaveCount(0);
    await expect(error).toBeVisible();
    if (lookup) {
      expect(held).toHaveLength(1);
      expect(held[0].existingResponse()).toBeNull();
      expect(held[0].failure()).toBeNull();
      lookup.release();
    }

    await page.route(pos + "/pos", async route => {
      const navigation = route.request();
      if (navigation.isNavigationRequest() && navigation.frame() === page.mainFrame()) {
        await page.unroute(missingAsset);
      }
      await route.continue();
    });
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: /إعادة المحاولة/ }).click(),
    ]);
    await expect(page).toHaveURL(/\/pos$/);
    await expect(till).toHaveCSS("display", "grid");
    await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
    await expect(page.locator("[data-barcode]")).toBeEditable();
    await expect(page.getByRole("button", { name: "إتمام البيع" })).toBeVisible();
    await expect(error).toHaveCount(0);
    await page.unrouteAll({ behavior: "wait" });
  });
}

test("anonymous POS redirect and merchant-hinted admin login skip POS assets", async ({ page, request }) => {
  let hits = 0;
  page.on("request", req => { if (posAsset(new URL(req.url()))) hits++; });
  await page.goto("/pos");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("#companyCode")).toBeVisible();
  const { session } = await shop(request);
  await visit(page, session.token, "/admin/login", "ar");
  await expect(page.locator("#email")).toBeVisible();
  expect(hits).toBe(0);
});
