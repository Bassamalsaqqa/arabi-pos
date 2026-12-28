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
    // Leave a conservative allowance for Chromium’s native search clear button.
    const clear = field.type === "search" ? parseFloat(style.fontSize) * 1.1 : 0;
    // Some Chromium versions already exclude input padding from clientWidth.
    // Start from the border box so each inset is deducted exactly once.
    const available = field.getBoundingClientRect().width
      - parseFloat(style.borderInlineStartWidth) - parseFloat(style.borderInlineEndWidth)
      - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - clear;
    return { hint: field.placeholder, width: context.measureText(field.placeholder).width, available };
  });
  expect(metrics.width, metrics.hint).toBeLessThanOrEqual(metrics.available + 1);
  return metrics;
}
