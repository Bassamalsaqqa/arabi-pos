import { expect, test } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import { capture } from "./platform";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const copy = dictionaries[locale];

  test("Today opens all receipts directly without changing the usual shortcut · " + locale, async ({ page, request }) => {
    const { session } = await shop(request);
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/", locale);
    const main = page.getByRole("main");
    await expect(main.getByText(copy["dashboard.topProducts"])).toBeVisible();
    await expect(main.getByText(ar ? "لا توجد فواتير اليوم" : "No receipts yet today")).toBeVisible();
    await main.getByRole("link", { name: copy["history.showAll"] }).click();
    await expect(main.getByRole("button", { name: copy["history.all"], exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.goto("/");
    await page.getByRole("banner").getByRole("link", { name: copy["nav.receipts"], exact: true }).click();
    await expect(main.getByRole("button", { name: copy["common.today"], exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("The current page and the rest of the merchant menu stay reachable · " + locale, async ({ page, request }) => {
    const { session } = await shop(request);
    await page.setViewportSize({ width: 1366, height: 768 });
    await visit(page, session.token, "/", locale);
    const side = page.getByRole("complementary", { name: copy["nav.sidebar"] });
    const settings = side.locator('a[href="/settings"]');
    await expect(settings).toBeAttached();
    await expect(settings).not.toBeInViewport();
    await side.getByRole("button", { name: ar ? "المزيد من الصفحات" : "More pages" }).click();
    await expect(settings).toBeInViewport({ ratio: 1 });
    await side.getByRole("button", { name: ar ? "أعلى القائمة" : "Top of menu" }).click();
    await expect(side.locator('a[href="/"]')).toBeInViewport({ ratio: 1 });

    await page.goto("/stock-counts");
    await expect(side.locator('a[aria-current="page"][href="/stock-counts"]')).toBeInViewport({ ratio: 1 });
    await capture(page, "current-page-" + locale);
    await page.setViewportSize({ width: 360, height: 740 });
    const trigger = page.getByRole("button", { name: copy["nav.more"], exact: true });
    await trigger.click();
    const menu = page.getByRole("dialog", { name: copy["nav.sidebar"] });
    const current = menu.locator('a[aria-current="page"][href="/stock-counts"]');
    await expect(current).toBeFocused();
    await expect(current).toBeInViewport({ ratio: 1 });
    await capture(page, "current-drawer-" + locale);
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(current).toBeInViewport({ ratio: 1 });
    await capture(page, "short-drawer-" + locale);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test("Narrow tills show the next categories without changing the current filter · " + locale, async ({ page, request }) => {
    const { session, headers } = await shop(request);
    const drawer = await request.post(base + "/cash-sessions", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
    });
    expect(drawer.ok()).toBeTruthy();
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/pos", locale);
    const rail = page.getByRole("group", { name: copy["nav.categories"] });
    const next = rail.getByRole("button", { name: ar ? "الأقسام التالية" : "Next categories" });
    const back = rail.getByRole("button", { name: ar ? "الأقسام السابقة" : "Previous categories" });
    const all = rail.getByRole("button", { name: new RegExp(copy["pos.allCategories"]) });
    const drinks = rail.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ });
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(all).toBeInViewport({ ratio: 1 });
    await expect(rail.locator("button[aria-pressed]")).toHaveCount(4);
    const tiles = page.locator(".till-grid > div");
    await expect(tiles).toHaveCount(5);
    await expect(tiles.nth(3)).toBeInViewport({ ratio: 1 });
    await capture(page, "browse-" + locale);
    await next.click();
    await expect(drinks).toBeInViewport({ ratio: 1 });
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(tiles).toHaveCount(5);
    await drinks.click();
    await expect(drinks).toHaveAttribute("aria-pressed", "true");
    await expect(tiles).toHaveCount(2);
    await back.click();
    await expect(all).toBeInViewport({ ratio: 1 });
    await all.click();
    await expect(tiles).toHaveCount(5);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(next).toBeHidden();
    await expect(back).toBeHidden();
  });
}
