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
    await page.getByRole("navigation", { name: copy["nav.group.workspace"] }).getByRole("link", { name: copy["nav.receipts"], exact: true }).click();
    await expect(main.getByRole("button", { name: copy["common.today"], exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("The current page and the rest of the merchant menu stay reachable · " + locale, async ({ page, request }) => {
    const { session } = await shop(request);
    await page.setViewportSize({ width: 1366, height: 768 });
    await visit(page, session.token, "/", locale);
    const side = page.getByRole("complementary", { name: copy["nav.sidebar"] });
    const settings = side.locator('a[href="/settings"]');
    await expect(settings).toBeInViewport({ ratio: 1 });
    const trigger = side.getByRole("button", { name: copy["nav.more"], exact: true });
    const menu = page.getByRole("dialog", { name: copy["nav.sidebar"] });
    await trigger.click();
    await expect(menu.locator('a[href="/"]')).toBeFocused();
    await expect(menu.locator('a[href="/settings"]')).toBeVisible();
    await menu.locator('a[href="/stock-counts"]').click();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/stock-counts$/);
    await expect(trigger).toHaveAttribute("data-current", "true");
    await trigger.click();
    const current = menu.locator('a[aria-current="page"][href="/stock-counts"]');
    await expect(current).toBeInViewport({ ratio: 1 });
    await capture(page, "current-page-" + locale);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.setViewportSize({ width: 360, height: 740 });
    await trigger.click();
    await expect(current).toBeFocused();
    await expect(current).toBeInViewport({ ratio: 1 });
    await capture(page, "current-drawer-" + locale);
    await page.setViewportSize({ width: 568, height: 320 });
    await expect(current).toBeInViewport({ ratio: 1 });
    await capture(page, "short-drawer-" + locale);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test("Narrow tills search categories without changing the current filter · " + locale, async ({ page, request }) => {
    const { session, headers } = await shop(request);
    const drawer = await request.post(base + "/cash-sessions", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
    });
    expect(drawer.ok()).toBeTruthy();
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/pos", locale);
    const rail = page.getByRole("group", { name: copy["nav.categories"] });
    const picker = rail.getByRole("button", { name: copy["nav.categories"], exact: true });
    const sheet = page.getByRole("dialog", { name: copy["nav.categories"] });
    const all = rail.getByRole("button", { name: new RegExp(copy["pos.allCategories"]) });
    const drinks = rail.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ });
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(all).toBeInViewport({ ratio: 1 });
    await expect(rail.locator("button[aria-pressed]")).toHaveCount(4);
    const tiles = page.locator(".till-grid > div");
    await expect(tiles).toHaveCount(5);
    await expect(tiles.nth(3)).toBeInViewport({ ratio: 1 });
    await capture(page, "browse-" + locale);
    await picker.click();
    await sheet.getByRole("textbox").fill(ar ? "مشروبات" : "Beverages");
    await expect(sheet.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(tiles).toHaveCount(5);
    await picker.click();
    await sheet.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ }).click();
    await expect(drinks).toBeInViewport({ ratio: 1 });
    await expect(drinks).toHaveAttribute("aria-pressed", "true");
    await expect(tiles).toHaveCount(2);
    await picker.click();
    await sheet.getByRole("button", { name: new RegExp(copy["pos.allCategories"]) }).click();
    await expect(all).toBeInViewport({ ratio: 1 });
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
      for (const control of [picker, filters.getByRole("button", { name: copy["pos.layout.masonry"], exact: true })]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        const box = await control.boundingBox();
        expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
      }
      await expect(tiles.first()).toBeInViewport({ ratio: 1 });
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    const list = filters.getByRole("button", { name: copy["pos.layout.masonry"], exact: true });
    await list.focus();
    await page.keyboard.press("Enter");
    await expect(list).toBeFocused();
    await expect(list).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveCSS("outline-style", "solid");
    await expect.poll(() => list.evaluate(el => {
      const style = getComputedStyle(el);
      return style.outlineColor === style.color && style.outlineColor !== style.backgroundColor;
    })).toBe(true);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(picker).toBeInViewport({ ratio: 1 });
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
        // Measure across frames to catch width oscillation when the labels wrap.
        const widths = await rail.locator(".till-category-strip").evaluate(async strip => {
          const frames = [];
          for (let frame = 0; frame < 10; frame++) {
            await new Promise(requestAnimationFrame);
            if (frame >= 2) frames.push(strip.clientWidth);
          }
          return frames;
        });
        expect(new Set(widths).size, `${width}px: ${widths.join(", ")}`).toBe(1);
        await expectWholeWords(short, "II");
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
      const picker = rail.getByRole("button", { name: copy["nav.categories"], exact: true });
      const sheet = page.getByRole("dialog", { name: copy["nav.categories"] });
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
          await expect(picker).toBeInViewport({ ratio: 1 });
          await expect(all).toHaveAttribute("aria-pressed", "true");
          await expectWholeWords(all, copy["pos.allCategories"]);
          await capture(page, ["categories", browserName, locale, width, size].join("-"));
          await picker.tap();
          await expect(sheet.getByRole("button", { pressed: true })).toContainText(copy["pos.allCategories"]);
          await sheet.getByRole("button", { name: ar ? /^مشروبات/ : /^Beverages/ }).tap();
          await expect(tiles).toHaveCount(2);
          await expect(drinks).toHaveAttribute("aria-pressed", "true");
          await expect(drinks).toBeInViewport({ ratio: 1 });
          await picker.tap();
          await expect(sheet.getByRole("button", { pressed: true })).toContainText(ar ? "مشروبات" : "Beverages");
          await sheet.getByRole("button", { name: new RegExp(copy["pos.allCategories"]) }).tap();
          await expect(tiles).toHaveCount(5);
          await expect(all).toBeInViewport({ ratio: 1 });
          await expect(all).toHaveAttribute("aria-pressed", "true");
        }
      }
    });
  }
});
