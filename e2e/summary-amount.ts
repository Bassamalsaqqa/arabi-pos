import { expect, type Locator } from "@playwright/test";

export function ils(amount: number, locale: "ar" | "en") {
  return new Intl.NumberFormat(locale === "ar" ? "ar-PS" : "en-US", {
    style: "currency", currency: "ILS", numberingSystem: "latn", minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
}

export async function expectSummaryAmount(value: Locator, expected: string) {
  await expect(value).toBeVisible();
  await expect(value).toHaveText(expected, { useInnerText: true });
  const layout = await value.evaluate(async element => {
    await document.fonts.ready;
    const cell = element.closest("button, div");
    const range = document.createRange();
    range.selectNodeContents(element);
    const runs = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
    // Bidi runs can have separate rectangles on the same baseline.
    const top = Math.max(...runs.map(rect => rect.top));
    const bottom = Math.min(...runs.map(rect => rect.bottom));
    const shortest = Math.min(...runs.map(rect => rect.height));
    if (!runs.length || bottom - top < shortest / 2) return "wrapped or missing";
    const bounds = range.getBoundingClientRect();
    if (bounds.left < -1 || bounds.right > innerWidth + 1) return "outside viewport";
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      if ((style.overflowX !== "visible" || node === cell || node.matches("button"))
        && (bounds.left < box.left - 1 || bounds.right > box.right + 1)) return "clipped horizontally";
      if (style.overflowY !== "visible"
        && (bounds.top < box.top - 1 || bounds.bottom > box.bottom + 1)) return "clipped vertically";
    }
    return "one line";
  });
  expect(layout, value.toString()).toBe("one line");
}
