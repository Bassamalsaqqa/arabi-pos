import { expect, test, type Locator } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import { capture } from "./platform";
import { base, shop, visit } from "./shop";

async function expectWholeWords(control: Locator, label: string) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect(control).toContainText(label, { useInnerText: true });
  expect(await control.evaluate(el => {
    const box = el.getBoundingClientRect();
    if (box.width < 44 || box.height < 44) return "small touch target";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.textContent!.matchAll(/\S+/gu)) {
        range.setStart(node, match.index!);
        range.setEnd(node, match.index! + match[0].length);
        // A phrase may use two lines, but a single word must stay on one.
        let word = range.getBoundingClientRect();
        let lines = Array.from(range.getClientRects());
        if (!lines.length) {
          // WebKit can return no rectangles for a partial text range. Measure
          // the same word inline and require the original label layout to hold.
          const label = node.parentElement!;
          const original = label.getBoundingClientRect();
          const text = node.textContent!;
          const prefix = document.createTextNode(text.slice(0, match.index));
          const marker = document.createElement("span");
          marker.textContent = match[0];
          const suffix = document.createTextNode(text.slice(match.index! + match[0].length));
          label.replaceChild(prefix, node);
          prefix.after(marker, suffix);
          try {
            word = marker.getBoundingClientRect();
            lines = Array.from(marker.getClientRects());
            const measured = label.getBoundingClientRect();
            if (measured.width !== original.width || measured.height !== original.height) return match[0];
          } finally {
            marker.remove();
            suffix.remove();
            prefix.replaceWith(node);
          }
        }
        const midline = word.top + word.height / 2;
        if (!word.width || !lines.length || word.left < box.left - 1 || word.right > box.right + 1 ||
          word.top < box.top - 1 || word.bottom > box.bottom + 1 ||
          lines.some(rect => rect.bottom < midline || rect.top > midline)) return match[0];
      }
    }
    return null;
  }), label).toBeNull();
}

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

    const nav = page.getByRole("navigation", { name: copy["nav.group.workspace"] });
    const filters = page.locator(".till-search");
    await page.setViewportSize({ width: 360, height: 740 });
    for (const scale of ["100%", "150%"]) {
      await page.evaluate(size => { document.documentElement.style.fontSize = size; }, scale);
      for (const label of [copy["nav.sales"], copy["nav.receipts"], copy["nav.drawer"]]) {
        await expectWholeWords(nav.getByRole("link", { name: label, exact: true }), label);
      }
      await expectWholeWords(nav.getByRole("button", { name: copy["nav.more"] }), copy["nav.more"]);
      await expectWholeWords(all, copy["pos.allCategories"]);
      await expectWholeWords(filters.getByRole("button", { name: copy["pos.favoritesOnly"] }), copy["pos.favorites"]);
      await expectWholeWords(filters.getByRole("button", { name: copy["pos.recent"] }), copy["pos.recent"]);
      for (const control of [back, next, filters.getByRole("button", { name: copy["pos.layout.masonry"], exact: true })]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        const box = await control.boundingBox();
        expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
      }
      await expect(tiles.first()).toBeInViewport({ ratio: 1 });
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(next).toBeHidden();
    await expect(back).toBeHidden();
  });
}

test.describe("Touch category navigation", () => {
  test.use({ hasTouch: true });

  for (const locale of ["ar", "en"] as const) {
    test("one short category stays still when All categories wraps · " + locale, async ({ page, request }) => {
      const { session, headers } = await shop(request, "blank");
      const post = async (path: string, data: object) => {
        const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
        expect(response.ok(), await response.text()).toBeTruthy();
        return (await response.json()).data;
      };
      await post("/cash-sessions", { openingFloat: 0 });
      const category = await post("/categories", { name: "II" });
      await post("/products", { name: "Tea", categoryId: category.id, unit: "piece", price: 3, active: true, trackStock: true, stockQty: 1 });
      await page.setViewportSize({ width: 360, height: 740 });
      await visit(page, session.token, "/pos", locale);
      await page.evaluate(() => { document.documentElement.style.fontSize = "180%"; });
      const rail = page.getByRole("group", { name: dictionaries[locale]["nav.categories"] });
      const allLabel = dictionaries[locale]["pos.allCategories"];
      const all = rail.getByRole("button", { name: new RegExp("^" + allLabel) });
      const short = rail.getByRole("button", { name: /^II/ });
      await expect(short).toBeVisible();
      await page.evaluate(async () => { await document.fonts.ready; });
      for (const width of [330, 320, 310, 360]) {
        await page.setViewportSize({ width, height: 740 });
        // A single frame can catch the strip between removing and restoring its arrows.
        const widths = await rail.locator(".till-category-strip").evaluate(async strip => {
          const frames = [];
          for (let frame = 0; frame < 10; frame++) {
            await new Promise(requestAnimationFrame);
            if (frame >= 2) frames.push(strip.clientWidth);
          }
          return frames;
        });
        expect(new Set(widths).size, `${width}px: ${widths.join(", ")}`).toBe(1);
        await expect(short).toBeInViewport({ ratio: 1 });
        await expectWholeWords(all, allLabel);
        await expect(all).toHaveAttribute("aria-pressed", "true");
        await short.tap();
        await expect(short).toHaveAttribute("aria-pressed", "true");
        await expect(all).toBeInViewport({ ratio: 1 });
        await all.tap();
        await expect(all).toHaveAttribute("aria-pressed", "true");
      }
    });

    test(`The first category stays visible until the cashier browses · ${locale}`, async ({ page, request, browserName }) => {
      const { session, headers } = await shop(request);
      const drawer = await request.post(base + "/cash-sessions", {
        headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
      });
      expect(drawer.ok()).toBeTruthy();
      const ar = locale === "ar";
      const copy = dictionaries[locale];
      const rail = page.getByRole("group", { name: copy["nav.categories"] });
      const back = rail.getByRole("button", { name: ar ? "الأقسام السابقة" : "Previous categories" });
      const next = rail.getByRole("button", { name: ar ? "الأقسام التالية" : "Next categories" });
      const all = rail.getByRole("button", { name: new RegExp(copy["pos.allCategories"]) });
      const drinks = rail.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ });
      const tiles = page.locator(".till-grid > div");
      for (const width of [320, 360]) {
        await page.setViewportSize({ width, height: 740 });
        for (const size of ["100%", "150%"]) {
          await visit(page, session.token, "/pos", locale);
          await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
          await expect(tiles).toHaveCount(5);
          await page.evaluate(async () => { await document.fonts.ready; });
          await expect(back).toHaveAttribute("aria-disabled", "true");
          await expect(next).toHaveAttribute("aria-disabled", "false");
          await expect(all).toHaveAttribute("aria-pressed", "true");
          await expectWholeWords(all, copy["pos.allCategories"]);
          await capture(page, ["categories", browserName, locale, width, size].join("-"));
          await next.tap();
          await expect(back).toHaveAttribute("aria-disabled", "false");
          await expect(drinks).toBeInViewport({ ratio: 1 });
          await expect(all).toHaveAttribute("aria-pressed", "true");
          await drinks.tap();
          await expect(tiles).toHaveCount(2);
          await expect(drinks).toHaveAttribute("aria-pressed", "true");
          await expect(drinks).toBeInViewport({ ratio: 1 });
          await back.tap();
          await expect(all).toBeInViewport({ ratio: 1 });
          await expect(drinks).toHaveAttribute("aria-pressed", "true");
          await all.tap();
          await expect(tiles).toHaveCount(5);
          await expect(back).toHaveAttribute("aria-disabled", "true");
        }
      }
    });
  }
});
