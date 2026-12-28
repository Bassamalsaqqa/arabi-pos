import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import { base, shop, visit } from "./shop";

test.use({ hasTouch: true, trace: "off" });

async function shelf(request: APIRequestContext) {
  const { session, headers } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
    expect(result.ok()).toBeTruthy();
    return (await result.json()).data;
  };
  const milk = await post("/products", { name: "Milk", nameAr: "حليب", unit: "piece", barcode: "0012",
    price: 3, trackStock: true, stockQty: 2, lowStockThreshold: 1 });
  await post("/products", { name: "Tea", nameAr: "شاي", unit: "piece", barcode: "0013", price: 5, trackStock: true, stockQty: 30 });
  return { headers, session, post, milk };
}

async function fits(control: Locator) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(await control.evaluate(node => node.scrollWidth <= node.clientWidth + 1 &&
    node.closest("main")!.scrollWidth <= innerWidth)).toBe(true);
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const copy = dictionaries[locale];

  test("go from a trading report to the right shelf and clear a failed search · " + locale, async ({ request, page }) => {
    const { session, post, milk } = await shelf(request);
    const cash = await post("/cash-sessions", { openingFloat: 0 });
    await post("/orders", { cashSessionId: cash.id, items: [{ productId: milk.id, quantity: 1, modifiers: [] }],
      payments: [{ method: "cash", amount: 3, tenderedAmount: 3, changeAmount: 0 }] });
    await page.setViewportSize({ width: 768, height: 1024 });
    await visit(page, session.token, "/reports", locale);
    const main = page.getByRole("main");
    const low = main.getByRole("button", { name: copy["reports.lowStockCount"] });
    await expect(low).toContainText("1");
    await expect(low).toBeInViewport({ ratio: 1 });
    await fits(low);
    await low.tap();
    const search = main.locator("[data-barcode]");
    const rows = main.getByRole("listitem");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("0012");
    const adjust = main.getByRole("button", { name: new RegExp(copy["products.adjustStock"]) });
    for (const width of [1366, 768, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await fits(adjust);
      await expect(adjust.getByText(copy["products.adjustStock"])).toBeVisible();
    }
    await adjust.tap();
    await expect(page.getByRole("dialog")).toContainText(ar ? "حليب" : "Milk");
    await page.keyboard.press("Escape");
    await search.fill("٠٠١٣");
    await expect(main.getByText(copy["catalog.none"])).toBeVisible();
    const clear = main.getByRole("button", { name: copy["history.clear"] });
    await fits(clear);
    await clear.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(rows).toHaveCount(2);
    await expect(page).toHaveURL(/\/products$/);
    await rows.last().getByRole("checkbox").check();
    await rows.first().getByRole("checkbox").check();
    await expect(main.getByRole("checkbox", { name: copy["catalog.selectPage"] })).toBeChecked();
    await rows.first().getByRole("checkbox").uncheck();
    await expect(rows.last().getByRole("checkbox")).toBeChecked();
    await page.setViewportSize({ width: 1366, height: 768 });
    for (const language of [ar ? "en" : "ar", locale] as const) {
      await page.locator("header button[lang=" + language + "]:visible").tap();
      await expect(page.locator("html")).toHaveAttribute("dir", language === "ar" ? "rtl" : "ltr");
      await expect(rows.last().getByRole("checkbox")).toBeChecked();
      await expect(rows.first().getByText(dictionaries[language]["products.adjustStock"])).toBeVisible();
    }
  });

  test("switching rows before the next frame keeps typed counts on the chosen item · " + locale, async ({ request, page }) => {
    const { session, post, headers } = await shelf(request);
    const count = await post("/stock-counts", { name: "Shelf", type: "full" });
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/stock-counts?count=" + count.id, locale);
    const main = page.getByRole("main");
    const milk = main.getByRole("textbox", { name: /0012/ });
    const tea = main.getByRole("textbox", { name: /0013/ });
    await milk.fill("1");
    const next = main.getByRole("button", { name: ar ? "الصنف التالي للجرد" : "Next uncounted item" });
    // Return to Milk after the row change commits but before the browser paints.
    await next.evaluate(async (button, id) => {
      (button as HTMLButtonElement).click();
      await Promise.resolve();
      document.getElementById(id!)!.focus();
      await new Promise(requestAnimationFrame);
    }, await milk.getAttribute("id"));
    await page.keyboard.type(ar ? "٢" : "2");
    await expect(milk).toHaveValue("12");
    await expect(tea).toHaveValue("");
    await next.tap();
    await expect(tea).toBeFocused();
    await page.keyboard.type(ar ? "٠" : "0");
    await page.keyboard.press("Tab");
    await page.reload();
    await expect(milk).toHaveValue("12");
    await expect(tea).toHaveValue("0");
    await main.getByRole("button", { name: copy["count.save"] }).tap();
    await expect(main.getByRole("button", { name: copy["count.submit"] })).toBeEnabled();
    const result = await request.get(base + "/stock-counts/" + count.id, { headers });
    expect((await result.json()).data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ barcode: "0012", countedQuantity: 12, currentQuantity: 2 }),
      expect.objectContaining({ barcode: "0013", countedQuantity: 0, currentQuantity: 30 }),
    ]));
  });

  test("find the next uncounted item across filters without losing a zero · " + locale, async ({ request, page }) => {
    const { session, post, headers } = await shelf(request);
    const count = await post("/stock-counts", { name: "Shelf", type: "full" });
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/stock-counts?count=" + count.id, locale);
    const main = page.getByRole("main");
    const milk = main.getByRole("textbox", { name: /0012/ });
    const tea = main.getByRole("textbox", { name: /0013/ });
    await milk.fill("٠");
    await main.getByRole("combobox").selectOption("dirty");
    await main.locator("[data-barcode]").fill("٠٠١٢");
    await expect(tea).toHaveCount(0);
    const next = main.getByRole("button", { name: ar ? "الصنف التالي للجرد" : "Next uncounted item" });
    await fits(next);
    await next.tap();
    await expect(tea).toBeFocused();
    await expect(tea).toBeInViewport({ ratio: 1 });
    await expect(milk).toHaveValue("0");
    await tea.fill("٢٫٥");
    const save = main.getByRole("button", { name: copy["count.save"] });
    await expect(save).toBeDisabled();
    await main.locator("[data-barcode]").fill("0012");
    await main.getByRole("button", { name: ar ? "راجع الكمية" : "Check quantity" }).press("Enter");
    await expect(tea).toBeFocused();
    await expect(tea).toHaveValue("2.5");
    await tea.fill("۲");
    await expect(next).toHaveCount(0);
    await save.tap();
    await expect(main.getByRole("button", { name: copy["count.submit"] })).toBeEnabled();
    const result = await request.get(base + "/stock-counts/" + count.id, { headers });
    expect((await result.json()).data.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ barcode: "0012", countedQuantity: 0, currentQuantity: 2 }),
      expect.objectContaining({ barcode: "0013", countedQuantity: 2, currentQuantity: 30 }),
    ]));
  });
}
