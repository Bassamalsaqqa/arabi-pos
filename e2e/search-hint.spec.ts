import { expect, test } from "@playwright/test";
import { expectSearchHint } from "./search-hint";

test("search hints use the content box and reserve native clear space only for search inputs", async ({ page }) => {
  await page.setContent(`
    <style>
      input {
        box-sizing: content-box;
        width: 180.5px;
        border: solid;
        border-inline-width: 3px 5px;
        padding-inline: 12px 36px;
        font-size: 20px;
      }
    </style>
    <input aria-label="Find product" placeholder="Name or SKU">
    <input type="search" dir="rtl" aria-label="بحث عن فاتورة" placeholder="رقم الفاتورة">
  `);
  const product = await expectSearchHint(page.getByRole("textbox"), "Find product");
  const search = page.getByRole("searchbox");
  const receipt = await expectSearchHint(search, "بحث عن فاتورة");
  expect(product.available).toBe(180.5);
  expect(receipt.available).toBe(158.5); // 180.5px minus the 1.1em clear button.

  const utility = "[&::-webkit-search-cancel-button]:hidden";
  await search.evaluate((field, name) => field.classList.add(name), utility);
  expect((await expectSearchHint(search, "بحث عن فاتورة")).available).toBe(158.5);
  await page.evaluate(name => {
    document.styleSheets[0].insertRule("." + CSS.escape(name) + "::-webkit-search-cancel-button { display: none }");
  }, utility);
  const customClear = await expectSearchHint(search, "بحث عن فاتورة");
  expect(customClear.available).toBe(180.5);
});

test("search hints reject icons covering the text even if the hint fits", async ({ page }) => {
  await page.setContent(`
    <div style="position: relative">
      <svg width="16" height="16" style="position: absolute; inset-inline-start: 8px; top: 6px"><circle r="8" cx="8" cy="8"/></svg>
      <input aria-label="Find product" placeholder="Name" style="padding-inline-start: 32px; height: 32px">
    </div>
  `);
  const field = page.getByRole("textbox");
  for (const dir of ["ltr", "rtl"]) {
    await page.locator("div").evaluate((wrapper, direction) => wrapper.setAttribute("dir", direction), dir);
    await expectSearchHint(field, "Find product");
    await field.evaluate(input => { input.style.paddingInlineStart = "4px"; });
    await expect(expectSearchHint(field, "Find product")).rejects.toThrow("Search control overlaps");
    await field.evaluate(input => { input.style.paddingInlineStart = "32px"; });
  }
});
