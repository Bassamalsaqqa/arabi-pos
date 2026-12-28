import { expect, test } from "@playwright/test";
import { shop, visit } from "./shop";

test.use({ hasTouch: true });

for (const locale of ["ar", "en"] as const) {
  test(`supplier filters keep full touch targets on narrow screens · ${locale}`, async ({ page, request }) => {
    const ar = locale === "ar";
    const { session } = await shop(request, "blank");
    await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, session.token, "/supplier-bills", locale);
    const all = page.getByRole("button", { name: ar ? "الكل" : "All", exact: true });
    const outstanding = page.getByRole("button", { name: ar ? "غير مسددة بالكامل" : "Outstanding", exact: true });
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(async () => { await document.fonts.ready; });
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      for (const size of ["100%", "150%"]) {
        await page.evaluate(value => { document.documentElement.style.fontSize = value; }, size);
        for (const filter of [outstanding, all]) {
          await filter.scrollIntoViewIfNeeded();
          await expect(filter).toBeInViewport({ ratio: 1 });
          const box = await filter.boundingBox();
          expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
          await filter.tap();
          await expect(filter).toHaveAttribute("aria-pressed", "true");
        }
        expect(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
      }
    }
  });
}
