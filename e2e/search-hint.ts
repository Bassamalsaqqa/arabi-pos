import { expect, type Locator } from "@playwright/test";

export async function expectSearchHint(input: Locator, label: string) {
  await expect(input).toBeVisible();
  await expect(input).toHaveAccessibleName(label);
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", /\S/);
  const metrics = await input.evaluate(async node => {
    await document.fonts.ready;
    const field = node as HTMLInputElement;
    const style = getComputedStyle(field);
    const hint = getComputedStyle(field, "::placeholder");
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = hint.fontWeight + " " + hint.fontSize + " " + hint.fontFamily;
    // Chromium does not expose the cancel button's computed style. Only exempt
    // the explicit utility when its display:none rule is present in the build.
    const hideCancel = "[&::-webkit-search-cancel-button]:hidden";
    const cancelHidden = field.classList.contains(hideCancel) && Array.from(document.styleSheets).some(sheet =>
      !sheet.disabled && Array.from(sheet.cssRules).some(rule => rule instanceof CSSStyleRule
        && rule.selectorText === "." + CSS.escape(hideCancel) + "::-webkit-search-cancel-button"
        && rule.style.display === "none"));
    const clear = field.type === "search" && !cancelHidden ? parseFloat(style.fontSize) * 1.1 : 0;
    // Some Chromium versions already exclude input padding from clientWidth.
    // Start from the border box so each inset is deducted exactly once.
    const box = field.getBoundingClientRect();
    const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    // POS wraps its input in a label. Other search icons sit beside the input.
    const wrapper = (field.closest("label") ?? field).parentElement!;
    const overlap = Array.from(wrapper.querySelectorAll(":scope > svg, :scope > button")).some(control => {
      const rect = control.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(control).visibility === "visible"
        && rect.bottom > box.top && rect.top < box.bottom && rect.left < right && rect.right > left;
    });
    return { hint: field.placeholder, width: context.measureText(field.placeholder).width, available: right - left - clear, overlap };
  });
  expect(metrics.overlap, "Search control overlaps " + metrics.hint).toBe(false);
  expect(metrics.width, `${metrics.hint} (${metrics.width}px in ${metrics.available}px)`).toBeLessThanOrEqual(metrics.available + 1);
  return metrics;
}
