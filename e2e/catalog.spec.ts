import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function prepare(page: Page, request: APIRequestContext, locale: "ar" | "en" = "en") {
  const { headers, session } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Olives", nameAr: "زيتون" });
  const create = (name: string, data: object) => post("/products", { name, categoryId: category.id, price: 8, active: true,
    trackStock: true, stockQty: 3, unit: "piece", ...data });
  const open = (path: string) => visit(page, session.token, path, locale);
  return { headers, session, create, category, open, post };
}

test("the till sells 125 g from a 250 g balance and preserves the next scan", async ({ page, request }) => {
  const { open, create, headers } = await prepare(page, request, "ar");
  await create("Green olives", { nameAr: "زيتون أخضر", sku: "OLIVE", barcode: "0007", stockQty: 0.25, unit: "kg" });
  await create("Bread", { nameAr: "خبز", barcode: "0017", price: 3 });
  await open("/pos");
  const input = page.locator(".till-products [data-barcode]");
  await expect(page.getByRole("button", { name: /^زيتون أخضر/ })).toBeVisible();
  await input.fill("٠٠٠٧");
  await input.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("زيتون أخضر", { timeout: 2500 });
  await dialog.getByRole("textbox").fill("٠٫٢٥١");
  await expect(dialog.getByRole("button", { name: /إضافة للفاتورة/ })).toBeDisabled();
  await dialog.getByRole("textbox").fill("٠٫١٢٥");
  await expect(dialog).toContainText("1.00");
  await page.keyboard.press("F9");
  await page.keyboard.type("0017");
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: /إضافة للفاتورة/ }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(2);
  await expect(page.locator(".till-lines article").first()).toContainText("125 غ");
  await expect(page.locator(".till-lines article").last()).toContainText("خبز");
  await page.locator("#cash-received").fill("4");
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toContainText("4.00");
  const result = await request.get(base + "/products/find-by-code?code=0007", { headers });
  expect((await result.json()).data.stockQty).toBe(0.125);
});

test("ambiguous legacy identifiers require a choice before the next scan, with no network lookup", async ({ page, request }) => {
  const { create, open } = await prepare(page, request);
  const first = await create("Green olives", { sku: "SKU-7" });
  const second = await create("Black olives", { sku: "SKU-8" });
  await create("Olive oil", { barcode: "007" });
  // Reproduce a shop with a legacy cross-column collision. Current writes prohibit creating one.
  await page.route("**/products?*", async route => {
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.data) {
      if (item.id === first.id) item.barcode = "0007";
      if (item.id === second.id) item.sku = "0007";
    }
    await route.fulfill({ response, json });
  });
  const remote: string[] = [];
  page.on("request", req => { if (req.url().includes("/find-by-code")) remote.push(req.url()); });
  await open("/pos");
  const input = page.locator(".till-products [data-barcode]");
  await expect(page.getByRole("button", { name: /^Green olives/ })).toBeVisible();
  await input.fill("0007");
  await input.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Green olives", { timeout: 2500 });
  await expect(dialog).toContainText("Black olives");
  await expect(dialog).not.toContainText("Olive oil");
  await page.keyboard.press("F9");
  await page.keyboard.type("007");
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: /Black olives/ }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(2);
  await expect(page.locator(".till-lines article").first()).toContainText("Black olives");
  await expect(page.locator(".till-lines article").last()).toContainText("Olive oil");
  expect(remote).toEqual([]);
});

for (const locale of ["ar", "en"] as const) {
  test("import maps fields, identifies a bad row and reopens a saved batch after a lost response · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    const { headers, open } = await prepare(page, request, locale);
    await open("/products");
    const start = page.getByRole("button", { name: ar ? "استيراد CSV" : "Import CSV" });
    const dialog = page.getByRole("dialog");
    const file = dialog.locator("input[type=file]");
    const preview = dialog.getByRole("button", { name: ar ? "معاينة" : "Preview", exact: true });
    const apply = dialog.getByRole("button", { name: ar ? "تنفيذ الاستيراد" : "Apply import" });
    const keys = new Set<string>();
    page.on("request", req => {
      if (req.url().includes("/products/import/")) keys.add(req.headers()["idempotency-key"]);
    });
    const upload = async (price: string) => {
      const csv = "الاسم;الفئة;سعر البيع;رمز التصنيع;التكلفة;تتبع المخزون;الكمية الافتتاحية;الوحدة\r\nزيتون أخضر;زيتون;" + price + ";000059;1.00;نعم;۰٫۱۲۵;kg";
      await file.setInputFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await dialog.getByRole("combobox", { name: "رمز التصنيع" }).selectOption("barcode");
      await preview.click();
    };
    await start.click();
    const example = page.waitForEvent("download");
    await dialog.getByRole("button", { name: ar ? "تنزيل نموذج" : "Download example" }).click();
    expect((await example).suggestedFilename()).toBe("products-example.csv");
    await upload("1.005");
    await expect(dialog).toContainText(ar ? "صف 2" : "Row 2");
    await expect(apply).toBeDisabled();
    await dialog.getByRole("button", { name: ar ? "تعديل الأعمدة" : "Edit columns" }).click();
    keys.clear();
    await upload("١٫٠٥");
    await expect(apply).toBeEnabled();
    await expect(dialog).toContainText("1.05");
    await expect(dialog).toContainText("000059");
    await expect(dialog).toContainText(ar ? "125 غ" : "125 g");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/import-" + locale + ".png" });
    await page.route("**/products/import/apply", async route => {
      const saved = await route.fetch();
      expect(saved.ok(), await saved.text()).toBeTruthy();
      return route.abort("failed");
    }, { times: 1 });
    await apply.click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "لم يتأكد الحفظ" : "Save unconfirmed");
    await page.reload();
    await start.click();
    await upload("١٫٠٥");
    await expect(dialog).toBeHidden();
    expect(keys.size).toBe(1);
    const received = await request.get(base + "/products/find-by-code?matches=1&code=000059", { headers });
    const products = (await received.json()).data;
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ price: 1.05, stockQty: 0.125, cost: 1, name: "زيتون أخضر" });
    const movements = await request.get(base + "/products/" + products[0].id + "/stock-movements", { headers });
    expect((await movements.json()).data).toHaveLength(1);
  });
}
