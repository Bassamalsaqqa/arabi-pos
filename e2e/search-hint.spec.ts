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
  const receipt = await expectSearchHint(page.getByRole("searchbox"), "بحث عن فاتورة");
  expect(product.available).toBe(180.5);
  expect(receipt.available).toBe(158.5); // 180.5px minus the 1.1em clear button.
});
