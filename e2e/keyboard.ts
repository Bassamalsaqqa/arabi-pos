import type { Page } from "@playwright/test";

// Playwright's touch emulation does not open the OS keyboard.
export async function keyboardInset(page: Page, pixels: number) {
  await page.evaluate(inset => {
    const view = window.visualViewport!;
    if (inset) Object.defineProperty(view, "height", { configurable: true, value: innerHeight - inset });
    else Reflect.deleteProperty(view, "height");
    view.dispatchEvent(new Event("resize"));
  }, pixels);
}
