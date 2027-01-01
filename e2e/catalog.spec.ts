import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, bearer, practiceShop, shop, visit } from "./shop";
import { pause } from "./till";
import type { StockMovement } from "../src/types";

async function prepare(page: Page, request: APIRequestContext, locale: "ar" | "en" = "en") {
  const { headers, session, login } = await shop(request);
  const post = async (path: string, data: object, auth = headers) => {
    const response = await request.post(base + path, { headers: { ...auth, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Olives", nameAr: "زيتون" });
  const create = (name: string, data: object) => post("/products", { name, categoryId: category.id, price: 8, active: true,
    trackStock: true, stockQty: 3, unit: "piece", ...data });
  const open = (path: string) => visit(page, session.token, path, locale);
  return { headers, session, create, category, open, post, login, drawer };
}

async function prepareShipment(page: Page, request: APIRequestContext, locale: "ar" | "en") {
  const { open, create, headers, post, login } = await prepare(page, request, locale);
  const receiver = bearer((await login()).token);
  const product = await create("Coffee", { nameAr: "قهوة", barcode: "062001", stockQty: 0 });
  const supplier = await post("/suppliers", { name: "Nablus" });
  const order = await post("/purchase-orders", {
    supplierId: supplier.id, items: [{ productId: product.id, quantity: 12, unitCost: 1 }],
  });
  const path = "/purchase-orders/" + order.id;
  const sent = await post(path + "/send", { expectedRevision: order.revision });
  const receive = (expectedRevision: number, discountAmount: number, line: { acceptedQuantity: number; supplierCostEntered?: boolean }) =>
    post(path + "/receipts", { expectedRevision, discountAmount, items: [{
      itemId: order.items[0].id, unitCost: 1, ...line, damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0,
    }] }, receiver);
  const first = await receive(sent.revision, 2, { acceptedQuantity: 3 });
  const lookup = async () => (await (await request.get(base + "/products/find-by-code?code=062001", { headers })).json()).data;
  return { open, product, lookup, receiveRest: () => receive(first.revision, 5.99, { acceptedQuantity: 9, supplierCostEntered: true }) };
}

for (const locale of ["ar", "en"] as const) {
  test(`a newer shipment at the same rounded cost keeps the product draft for review · ${locale}`, async ({ page, request }) => {
    const ar = locale === "ar";
    const { open, product, lookup, receiveRest } = await prepareShipment(page, request, locale);
    await open("/products");
    await page.getByRole("button", { name: ar ? /^قهوة/ : /^Coffee/ }).click();
    const dialog = page.getByRole("dialog");
    const cost = dialog.locator("#product-cost");
    const price = dialog.locator("#product-price");
    const save = dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    await expect(dialog).toContainText(/1\.00.*\/ 3/);
    await cost.fill(ar ? "٢٫٥٠" : "2.50");
    await price.fill("9");
    await receiveRest();
    const submit = async (status: number, amountCents: number, quantityUnits: number) => {
      const reply = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/products/" + product.id));
      await save.click();
      const response = await reply;
      expect(response.request().postDataJSON()).toMatchObject({ price: 9, cost: 2.5, expectedCost: { amountCents, quantityUnits } });
      expect(response.status()).toBe(status);
    };
    await submit(422, 100, 3000);
    await expect(dialog.getByRole("alert")).toContainText(ar ? "تغيّرت التكلفة" : "The cost changed");
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: ar ? "عرض التكلفة الحالية" : "Show current cost" }).click();
    await expect(dialog.getByRole("status")).toContainText(/3\.01.*\/ 9.*2\.50/);
    await expect(cost).toHaveValue("2.50");
    await expect(price).toHaveValue("9");
    expect(await lookup()).toMatchObject({ price: 8, stockQty: 12, cost: 0.33, costBasis: { amount: 3.01, quantity: 9 } });
    await submit(200, 301, 9000);
    await expect(dialog).toBeHidden();
    const saved = await lookup();
    expect(saved).toMatchObject({ price: 9, cost: 2.5, stockQty: 12 });
    expect(saved).not.toHaveProperty("costBasis");
  });

  test(`a practice catalog download is clearly marked · ${locale}`, async ({ page, request }) => {
    const { session } = await practiceShop(request, "market");
    await visit(page, session.token, "/products", locale);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: locale === "ar" ? "تصدير CSV" : "Export CSV" }).click();
    expect((await download).suggestedFilename()).toBe("practice-only-catalog.csv");
  });

  test(`a CSV export carries the exact purchase cost into an empty shop · ${locale}`, async ({ page, request }) => {
    const ar = locale === "ar";
    const { open } = await prepareShipment(page, request, locale);
    await page.setViewportSize({ width: ar ? 320 : 1440, height: 740 });
    await open("/products");
    await page.locator("main [data-barcode]").fill("062001");
    await expect(page.getByRole("button", { name: /^Rice 1kg|^أرز/ })).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: ar ? "تصدير CSV" : "Export CSV" }).click();
    const exported = await download;
    expect(exported.suggestedFilename()).toBe("catalog.csv");
    const file = await exported.path();

    const { headers, session } = await shop(request, "blank");
    const category = await request.post(base + "/categories", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { name: "Olives" },
    });
    expect(category.ok()).toBeTruthy();
    await visit(page, session.token, "/products", locale);
    await page.getByRole("button", { name: ar ? "استيراد CSV" : "Import CSV" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input[type=file]").setInputFiles(file);
    await dialog.getByRole("button", { name: ar ? "معاينة" : "Preview", exact: true }).press("Enter");
    await expect(dialog.getByRole("listitem")).toContainText(/1\.00.*\/ 3/);
    await expect(dialog).not.toContainText("0.33");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    await dialog.getByRole("button", { name: ar ? "تنفيذ الاستيراد" : "Apply import" }).click();
    await expect(dialog).toBeHidden();
    const imported = await request.get(base + "/products", { headers });
    expect((await imported.json()).data).toMatchObject([{ barcode: "062001", cost: 0.33, costBasis: { amount: 1, quantity: 3 }, stockQty: 0 }]);
  });

  test(`a stale CSV preview requires review of the newer shipment without losing the mapping · ${locale}`, async ({ page, request }) => {
    const ar = locale === "ar";
    const { open, lookup, receiveRest } = await prepareShipment(page, request, locale);
    await page.setViewportSize({ width: ar ? 320 : 1440, height: 740 });
    await open("/products");
    await page.getByRole("button", { name: ar ? "استيراد CSV" : "Import CSV" }).click();
    const dialog = page.getByRole("dialog");
    const preview = dialog.getByRole("button", { name: ar ? "معاينة" : "Preview", exact: true });
    const row = dialog.getByRole("listitem");
    const csv = "name,category,price,barcode,Invoice\nCoffee,Olives,8,062001,2.00";
    await dialog.locator("input[type=file]").setInputFiles({ name: "coffee.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await dialog.getByRole("checkbox").check();
    const mapping = dialog.getByRole("combobox", { name: "Invoice" });
    await mapping.selectOption("cost");
    const apply = async () => {
      const reply = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/products/import/apply"));
      await dialog.getByRole("button", { name: ar ? "تنفيذ الاستيراد" : "Apply import" }).click();
      return reply;
    };
    await preview.click();
    await expect(row).toContainText(ar ? /التكلفة الحالية.*1\.00.*3 قطعة/ : /Current cost.*1\.00.*3 Piece/);
    await expect(row).toContainText(ar ? /التكلفة التي أدخلتها.*2\.00/ : /Your cost.*2\.00/);
    await receiveRest();
    expect((await apply()).status()).toBe(422);
    await expect(dialog.getByRole("alert")).toContainText(ar ? "راجع المعاينة مجدداً" : "Preview the file again");
    await expect(dialog).toContainText("coffee.csv");
    await expect(mapping).toHaveValue("cost");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
    await preview.click();
    await expect(row).toContainText(ar ? /التكلفة الحالية.*3\.01.*9 قطعة/ : /Current cost.*3\.01.*9 Piece/);
    await expect(row).toContainText(ar ? /التكلفة التي أدخلتها.*2\.00/ : /Your cost.*2\.00/);
    expect(await lookup()).toMatchObject({ stockQty: 12, cost: 0.33, costBasis: { amount: 3.01, quantity: 9 } });
    expect((await apply()).ok()).toBeTruthy();
    await expect(dialog).toBeHidden();
    const saved = await lookup();
    expect(saved).toMatchObject({ price: 8, stockQty: 12, cost: 2 });
    expect(saved).not.toHaveProperty("costBasis");
  });
}

async function duplicateBasket(page: Page, request: APIRequestContext) {
  const { create, open, headers, drawer } = await prepare(page, request);
  const product = await create("Sesame", { price: 7 });
  await open("/pos");
  await page.getByRole("button", { name: /^Sesame/ }).click();
  await expect(page.locator(".till-amounts")).toContainText("7.00");

  // A popup inherits the opener's sessionStorage. Leave that copy dormant during payment.
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => { window.open("about:blank", "_blank"); });
  const duplicate = await popup;
  const draft = (tab: Page) => tab.evaluate(() => {
    const key = Object.keys(sessionStorage).find(k => k.endsWith(".counter.draft"));
    return key && JSON.parse(sessionStorage.getItem(key)!).commandId;
  });
  const original = await draft(page);
  expect(original).toBeTruthy();
  expect(await draft(duplicate)).toBe(original);

  const audit = async (orderIds: string[], expectedCash: number) => {
    const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
    expect.soft((await stats.json()).data).toMatchObject({ orders: orderIds.length, totalSales: 7 * orderIds.length, expectedCash });
    const history = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
    const movements: StockMovement[] = (await history.json()).data;
    expect(movements.filter(m => m.reason === "sale").reverse()).toMatchObject(orderIds.map((referenceId, index) => ({
      referenceId, delta: -1, balanceAfter: 2 - index,
    })));
  };
  return { duplicate, original, headers, audit };
}

async function duplicateBeforeCard(page: Page, request: APIRequestContext) {
  const basket = await duplicateBasket(page, request);
  const { duplicate, original } = basket;
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Card", exact: true }).click();
  await dialog.locator("#split-amount").fill("2");
  await dialog.getByLabel(/Terminal reference/).fill("CARD-TWO");
  await dialog.getByRole("checkbox").check();
  const journal = () => duplicate.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith(".counter.accepted"));
    return key && JSON.parse(localStorage.getItem(key)!);
  });
  const card = { method: "card", amount: 2, terminalReference: "CARD-TWO" };
  expect(await journal()).toMatchObject({ commandId: original, payments: [card] });
  return { ...basket, journal, card };
}

test("a duplicate of the unpaid ticket restores the later card payment before accepting the balance", async ({ page, request }) => {
  const { duplicate, original, journal, card } = await duplicateBeforeCard(page, request);
  // Interrupt after approval, before "Record payment" assigns a new command.
  await page.goto("about:blank");
  await expect.poll(() => duplicate.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith(".taking")))).toEqual([]);
  await duplicate.goto("/pos");
  await expect(duplicate.getByTestId("ticket-lines")).toContainText("2.00");
  await expect(duplicate.locator(".till-amounts > div > bdi").first()).toContainText("5.00");
  expect(await journal()).toMatchObject({ commandId: original, payments: [card] });
  const order = await takeCash(duplicate, 5);
  expect(order.data).toMatchObject({ total: 7, payments: [card, { method: "cash", amount: 5 }] });
  await expect(duplicate.locator("[data-receipt]")).toContainText("CARD-TWO");
});

test("a duplicate cannot sell the original basket again after recording a card changes the command", async ({ page, request }) => {
  const { duplicate, original, journal, card, audit } = await duplicateBeforeCard(page, request);
  await page.getByRole("button", { name: /Record payment/ }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const applied = (await journal()).commandId;
  expect(applied).toBeTruthy();
  expect(applied).not.toBe(original);
  expect(await journal()).toMatchObject({ commandId: applied, payments: [card] });
  await duplicate.goto("/pos");
  await expect(duplicate.getByRole("button", { name: /^Sesame/ })).toBeVisible();
  const { data: order } = await takeCash(page, 5);
  await expect(page.locator("[data-receipt]")).toContainText("CARD-TWO");
  expect(order).toMatchObject({ total: 7, payments: [card, { method: "cash", amount: 5 }] });

  // If the stale tab offers checkout, exercise it against the disposable shop to detect a second posting.
  const lines = duplicate.locator(".till-lines article");
  const cash = duplicate.locator("#cash-received");
  if (await lines.count() && await cash.isEnabled()) {
    await cash.fill("7");
    const submit = duplicate.locator(".pos-action-primary");
    if (await submit.isEnabled()) {
      const response = duplicate.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
      await submit.click();
      expect.soft((await response).ok()).toBeFalsy();
    }
  }
  await audit([order.id], 5);
  await expect(lines).toHaveCount(0);
  await duplicate.reload();
  const productButton = duplicate.getByRole("button", { name: /^Sesame/ });
  await expect(productButton).toBeVisible();
  await expect(lines).toHaveCount(0);

  // The next customer really does buy the same item for cash.
  await productButton.click();
  await expect(lines).toHaveCount(1);
  const { data: next } = await takeCash(duplicate, 7);
  expect(next.id).not.toBe(order.id);
  expect(next).toMatchObject({ total: 7, payments: [{ method: "cash", amount: 7 }] });
  await expect(duplicate.locator("[data-receipt]")).toContainText("7.00");
  await audit([order.id, next.id], 12);
});

test("an older duplicate recovers a lost hold only through the saved ticket", async ({ page, request }) => {
  const { duplicate, headers, audit } = await duplicateBasket(page, request);
  await page.getByRole("button", { name: /note/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("textarea").fill("Counter pickup");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const keys = new Set<string>();
  await page.route("**/api/v1/held-orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.add(route.request().headers()["idempotency-key"]);
    expect((await route.fetch()).status()).toBe(201);
    return route.abort("failed");
  });
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(dialog).toContainText("Confirm held ticket");
  await page.close();
  const retry = duplicate.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/held-orders"));
  await duplicate.goto("/pos");
  const replay = await retry;
  expect(replay.ok()).toBeTruthy();
  expect(keys.has(replay.request().headers()["idempotency-key"])).toBe(true);
  const heldId = (await replay.json()).data.id;
  const resume = duplicate.getByRole("button", { name: /Resume.*1/ });
  await expect(resume).toBeEnabled();
  await duplicate.reload();
  await expect(resume).toBeEnabled();
  await expect(duplicate.locator(".till-lines article")).toHaveCount(0);
  await audit([], 0);
  await resume.click();
  await duplicate.getByRole("dialog").getByRole("button", { name: "Resume" }).click();
  await expect(duplicate.getByTestId("ticket-lines")).toContainText("Counter pickup");
  const issued = duplicate.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/orders"));
  const { data: sale } = await takeCash(duplicate, 7);
  expect((await issued).postDataJSON().heldOrderId).toBe(heldId);
  await audit([sale.id], 7);
  const active = await request.get(base + "/held-orders", { headers });
  expect((await active.json()).data).toEqual([]);
});

async function restoreLegacySplit(page: Page, request: APIRequestContext) {
  const basket = await duplicateBeforeCard(page, request);
  await page.getByRole("button", { name: /Record payment/ }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await basket.journal()).toMatchObject({ previousCommandId: basket.original, payments: [basket.card] });
  await page.goto("about:blank");
  // Reproduce the two records written before ticketId existed. Keep the original commands and tender.
  await basket.duplicate.evaluate(() => {
    for (const [store, suffix] of [[sessionStorage, ".draft"], [localStorage, ".accepted"]] as const) {
      const key = Object.keys(store).find(k => k.endsWith(".counter" + suffix))!;
      const record = JSON.parse(store.getItem(key)!);
      localStorage.removeItem(key.slice(0, -suffix.length) + ".open." + record.ticketId);
      delete record.ticketId;
      store.setItem(key, JSON.stringify(record));
    }
  });
  await page.goto("/pos");
  await expect(page.getByTestId("ticket-lines")).toContainText("2.00");
  await expect(page.locator(".till-amounts > div > bdi").first()).toContainText("5.00");
  return basket;
}

test("upgrading a split payment retires its inherited unpaid predecessor", async ({ page, request }) => {
  const { duplicate, card, audit } = await restoreLegacySplit(page, request);
  const { data: order } = await takeCash(page, 5);
  expect(order).toMatchObject({ total: 7, payments: [card, { method: "cash", amount: 5 }] });
  await expect(page.locator("[data-receipt]")).toContainText("CARD-TWO");
  await duplicate.goto("/pos");
  await expect(duplicate.getByRole("button", { name: /^Sesame/ })).toBeVisible();
  await expect(duplicate.locator(".till-lines article")).toHaveCount(0);
  await audit([order.id], 5);
});

test("restoring a legacy card keeps the terminal lock through reversal", async ({ page, request }) => {
  const { audit } = await restoreLegacySplit(page, request);
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Remove.*Card/ }).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("CARD-TWO");
  await warning.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(warning).toBeHidden();
  await expect(dialog.getByRole("button", { name: /Remove.*Card/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await page.reload();
  await expect(page.locator(".till-amounts")).toContainText("7.00");
  await audit([], 0);
  const { data: order } = await takeCash(page, 7);
  expect(order.payments).toMatchObject([{ method: "cash", amount: 7 }]);
  await audit([order.id], 7);
});

async function takeCash(page: Page, cash: number) {
  await page.locator("#cash-received").fill(cash.toFixed(2));
  const sale = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await page.locator(".pos-action-primary").click();
  const response = await sale;
  expect(response.status()).toBe(201);
  return response.json();
}

async function sellAndCheckStock(page: Page, request: APIRequestContext, headers: Record<string, string>,
  productId: string, total: number, balances: number[]) {
  const { data: order, stock } = await takeCash(page, total);
  expect(order.total).toBe(total);
  expect(stock).toMatchObject([{ productId, stockQty: balances.at(-1) }]);
  const receiptTotal = page.locator("[data-receipt] dl > div").filter({ has: page.getByText(/^(Total|الإجمالي)$/) });
  await expect(receiptTotal.locator("dd")).toContainText(total.toFixed(2));
  const history = await request.get(base + "/products/" + productId + "/stock-movements", { headers });
  const movements: StockMovement[] = (await history.json()).data;
  expect(movements.filter(m => m.reason === "sale").reverse()).toMatchObject(balances.map((balanceAfter, i) => ({
    referenceId: order.id, balanceAfter, delta: -order.items[i].quantity,
  })));
  return order;
}

test("an identical scan after a line discount stays full price on the restored ticket and receipt", async ({ page, request }) => {
  const { open, create, headers } = await prepare(page, request);
  const item = await create("Olive oil", { barcode: "00661", price: 8, stockQty: 2 });
  await open("/pos");
  const scan = async () => {
    const input = page.locator(".till-products [data-barcode]");
    await input.fill("00661");
    await input.press("Enter");
  };
  await expect(page.getByRole("button", { name: /^Olive oil/ })).toBeVisible();
  await scan();
  const lines = page.locator(".till-lines article");
  await lines.getByRole("button", { name: /^Discount Olive oil/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#discount-type").click();
  await page.getByRole("option", { name: "Percentage" }).click();
  await dialog.locator("#controlled-discount-value").fill("50");
  await dialog.getByRole("button", { name: "Apply discount" }).click();
  await expect(dialog).toBeHidden();
  await scan();
  await expect(lines).toHaveCount(2);
  await page.reload();
  await expect(lines).toContainText(["4.00", "8.00"]);
  await scan();
  await expect(page.getByText("Out of stock", { exact: true }).first()).toBeVisible();
  const order = await sellAndCheckStock(page, request, headers, item.id, 12, [1, 0]);
  expect(order.items).toMatchObject([
    { productId: item.id, quantity: 1, unitPrice: 8, lineDiscount: 4 },
    { productId: item.id, quantity: 1, unitPrice: 8, lineDiscount: 0 },
  ]);
  const rows = page.locator("[data-receipt] tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("4.00");
  await expect(rows.last()).not.toContainText("4.00");
});

test("Arabic measured edits share the stock limit and sell 125 g for 2.50 after reload", async ({ page, request }) => {
  const { open, create, headers } = await prepare(page, request, "ar");
  const item = await create("Cheese", { nameAr: "جبنة", unit: "kg", price: 20, stockQty: 0.25 });
  await open("/pos");
  const dialog = page.getByRole("dialog");
  const lines = page.locator(".till-lines article");
  const add = async (amount: string) => {
    await page.getByRole("button", { name: /^جبنة/ }).click();
    await dialog.getByRole("textbox").fill(amount);
    await dialog.getByRole("button", { name: /إضافة للفاتورة/ }).click();
    await expect(dialog).toBeHidden();
  };
  await add("١٢٥");
  await lines.getByRole("button", { name: /^خصم جبنة/ }).click();
  await dialog.locator("#controlled-discount-value").fill("١");
  await dialog.getByRole("button", { name: "تطبيق الخصم" }).click();
  await expect(dialog).toBeHidden();
  await add("١٠٠");
  await expect(lines).toHaveCount(2);
  await page.reload();
  await lines.last().getByRole("button", { name: /تعديل الوزن.*100 غ/ }).click();
  const qty = dialog.getByRole("textbox", { name: /الكمية.* غ$/ });
  const save = dialog.getByRole("button", { name: "حفظ", exact: true });
  await qty.fill("١٢٦");
  await expect(save).toBeDisabled();
  await expect(dialog.getByRole("alert")).toContainText("125 غ");
  await qty.fill("١٢٥");
  await expect(dialog).toContainText("2.50");
  await save.click();
  await lines.first().getByRole("button", { name: /^حذف جبنة/ }).click();
  await page.reload();
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText("125 غ");
  const order = await sellAndCheckStock(page, request, headers, item.id, 2.5, [0.125]);
  expect(order.items).toMatchObject([{ productId: item.id, quantity: 0.125, unitPrice: 20, lineDiscount: 0, lineTotal: 2.5 }]);
  await expect(page.locator("[data-receipt] tbody tr")).toContainText("125 غ");
});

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
  await dialog.getByRole("textbox").fill("٢٥١");
  await expect(dialog.getByRole("button", { name: /إضافة للفاتورة/ })).toBeDisabled();
  await dialog.getByRole("textbox").fill("١٢٥");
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
  const { create, open, headers } = await prepare(page, request);
  const first = await create("Green olives", { sku: "SKU-7" });
  const second = await create("Black olives", { sku: "0007" });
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
  const changed = await request.patch(base + "/products/" + second.id, { headers, data: { sku: "0008" } });
  expect(changed.ok()).toBeTruthy();
  await page.locator("#cash-received").fill("20");
  const sale = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
  await page.locator(".pos-action-primary").click();
  const response = await sale;
  expect(response.status()).toBe(422);
  expect(response.request().postDataJSON().items[0].chosenCodes).toEqual(["0007"]);
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await expect(page.locator("#cash-received")).toHaveValue("20.00");
  // The rejection refreshes products. Let its route finish reading before teardown.
  await page.unrouteAll({ behavior: "wait" });
});

test.describe("Short screen CSV import", () => {
  test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });

  for (const locale of ["ar", "en"] as const) {
    test("choose a file by touch and review it at 150% text · " + locale, async ({ page, request }) => {
      const ar = locale === "ar";
      const { open } = await prepare(page, request, locale);
      await open("/products");
      await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
      await page.getByRole("button", { name: ar ? "استيراد CSV" : "Import CSV" }).tap();
      const dialog = page.getByRole("dialog");
      const choose = dialog.getByText(ar ? "اختر ملفًا" : "Choose file", { exact: true });
      await expect(dialog.locator('input[type="file"]')).toBeFocused();
      await choose.scrollIntoViewIfNeeded();
      await expect(choose).toBeInViewport({ ratio: 1 });
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), choose.tap()]);
      await picker.setFiles({ name: "items.csv", mimeType: "text/csv", buffer: Buffer.from("Name,Category,Price\nMint,Olives,1.05") });
      await expect(dialog.getByRole("status")).toHaveText("items.csv");
      const example = page.waitForEvent("download");
      await dialog.getByRole("button", { name: ar ? "تنزيل نموذج" : "Download example" }).tap();
      expect((await example).suggestedFilename()).toBe("products-example.csv");
      await expect(dialog.getByRole("combobox", { name: "Price" })).toHaveValue("price");
      await dialog.getByRole("button", { name: ar ? "معاينة" : "Preview", exact: true }).tap();
      const apply = dialog.getByRole("button", { name: ar ? "تنفيذ الاستيراد" : "Apply import" });
      await expect(apply).toBeEnabled();
      await apply.scrollIntoViewIfNeeded();
      await expect(apply).toBeInViewport({ ratio: 1 });
      await dialog.getByRole("button", { name: ar ? "تعديل الأعمدة" : "Edit columns" }).tap();
      await dialog.getByRole("button", { name: ar ? "إلغاء" : "Cancel" }).tap();
      await expect(dialog).toBeHidden();
    });
  }
});

for (const locale of ["ar", "en"] as const) {
  test("import maps fields, identifies a bad row and reopens a saved batch after a lost response · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: 320, height: 568 });
    const { headers, open } = await prepare(page, request, locale);
    await open("/products");
    for (const verb of ar ? ["استيراد", "تصدير"] : ["Import", "Export"]) {
      const action = page.getByRole("button", { name: verb + " CSV", exact: true });
      await expect(action).toContainText(verb, { useInnerText: true });
      await expect(action).toBeInViewport({ ratio: 1 });
      expect(await action.evaluate(el => {
        const { width, height } = el.getBoundingClientRect();
        return width >= 44 && height >= 44 && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
      })).toBeTruthy();
    }
    expect(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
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

for (const locale of ["ar", "en"] as const) {
  test("product editor scans a code, preserves a competing change and records loss · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, open, post } = await prepare(page, request, locale);
    await open("/products");
    const rice = page.getByRole("button", { name: ar ? /^أرز/ : /^Rice 1kg/ });
    await expect(rice).toBeVisible({ timeout: 4000 });
    await expect(page.locator("main img")).toHaveCount(0);
    const capture = async (file: string) => {
      expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + file + "-" + locale + ".png" });
    };
    await capture("products");
    expect(await accessibilityFailures(page)).toEqual([]);
    await page.getByRole("button", { name: ar ? "إضافة منتج" : "Add product" }).click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    const name = ar ? "زعتر نابلسي" : "Nablus thyme";
    const nameField = dialog.getByRole("textbox", { name: ar ? "الاسم" : "Name", exact: true });
    await nameField.fill(name);
    await dialog.getByRole("textbox", { name: ar ? "السعر" : "Price", exact: true }).fill("١٫٠٥");
    await expect(save).toBeEnabled();
    await capture("product-add");
    const barcode = dialog.getByRole("textbox", { name: ar ? "الباركود" : "Barcode" });
    await barcode.focus();
    await page.keyboard.press("F9");
    await page.keyboard.type("0009000");
    await page.keyboard.press("Enter");
    await expect(barcode).toHaveValue("0009000");
    await dialog.getByRole("switch", { name: ar ? "تتبع المخزون" : "Track stock" }).click();
    const opening = dialog.getByRole("textbox", { name: ar ? /الكمية الافتتاحية/ : /Opening quantity/ });
    await opening.fill("٠٫٢٥٠");
    await expect(save).toBeDisabled();
    await dialog.getByRole("combobox", { name: ar ? "وحدة البيع" : "Sale unit", exact: true }).selectOption("kg");
    await expect(opening).toBeEmpty();
    await expect(save).toBeDisabled();
    await expect(opening).toHaveAccessibleName(ar ? / كغ$/ : / kg$/);
    await opening.fill(ar ? "٠٫٢٥٠" : "0.250");
    await expect(save).toBeEnabled();
    expect(await accessibilityFailures(page)).toEqual([]);
    await capture("product-tracked");
    await save.click();
    await expect(dialog).toBeHidden();
    const lookup = async () => (await (await request.get(base + "/products/find-by-code?code=0009000", { headers })).json()).data;
    const product = await lookup();
    expect(product).toMatchObject({ price: 1.05, stockQty: 0.25, unit: "kg", categoryId: expect.any(String) });
    const search = page.locator("main [data-barcode]");
    await search.fill("٠٠٠٩٠٠٠");
    await expect(rice).toHaveCount(0);
    await page.getByRole("button", { name: new RegExp("^" + name) }).click();
    const url = "/products/" + product.id;
    await post(url + "/stock-movements", { delta: -0.125, reason: "damage" });
    const changed = await request.patch(base + url, { headers, data: { price: 2.25 } });
    expect(changed.ok()).toBeTruthy();
    await nameField.fill(name + " 2");
    const change = page.waitForRequest(req => req.method() === "PATCH" && req.url().endsWith(url));
    await save.click();
    const patch = (await change).postDataJSON();
    expect(patch).not.toHaveProperty("stockQty");
    expect(patch).not.toHaveProperty("price");
    await expect(dialog).toBeHidden();
    expect(await lookup()).toMatchObject({ price: 2.25, stockQty: 0.125 });
    await expect(search).toHaveValue("٠٠٠٩٠٠٠");
    await page.getByRole("button", { name: new RegExp(ar ? "تعديل المخزون" : "Adjust stock") }).click();
    await dialog.getByRole("combobox", { name: ar ? "السبب" : "Reason", exact: true }).selectOption("waste");
    await dialog.getByRole("textbox", { name: ar ? / كغ$/ : / kg$/ }).fill("0.125");
    await save.click();
    await expect(dialog).toBeHidden();
    expect((await lookup()).stockQty).toBe(0);
    await page.getByRole("button", { name: new RegExp(ar ? "الإجراءات|إجراءات" : "Actions") }).click();
    await page.getByRole("menuitem", { name: ar ? "سجل الحركة" : "Stock history" }).click();
    await expect(dialog).toContainText(ar ? "هدر" : "Waste");
    await expect(dialog).toContainText(ar ? "تلف" : "Damage");
    await expect(dialog).toContainText(ar ? "250 غ" : "250 g");
    await expect(dialog).toContainText(ar ? "الرصيد مطابق" : "Balance matches");
    const movementDownload = page.waitForEvent("download");
    await dialog.getByRole("button", { name: ar ? "تنزيل CSV" : "Download CSV" }).click();
    const file = await movementDownload;
    expect(file.suggestedFilename()).toMatch(new RegExp("^movements-.+-" + product.id + "\\.csv$"));
    const csv = await readFile(await file.path(), "utf8");
    expect(csv).toContain(",waste,kg,-0.125,0.000,");
    expect(csv).toContain(",damage,kg,-0.125,0.125,");
    expect(csv).not.toContain("loaded-only");
    await dialog.getByText(ar ? "تفاصيل الرصيد" : "Balance breakdown", { exact: true }).click();
    await expect(dialog).toContainText(ar ? "صافي الحركات" : "Net movements");
    expect(await accessibilityFailures(page)).toEqual([]);
    await capture("movements");
  });
}

test("bulk previews whole cents and barcode labels contain only the chosen products", async ({ page, request }) => {
  const { open, create, headers } = await prepare(page, request);
  await create("Thyme mix", { barcode: "000517", price: 1.05, cost: 0.5 });
  await create("Mint mix", { barcode: "000518", price: 2.25, cost: null });
  await create("Anise mix", { price: 3 });
  await open("/products");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const select = async () => {
    for (const name of ["Thyme mix", "Mint mix", "Anise mix"]) await page.getByRole("checkbox", { name }).check();
  };
  await select();
  await button("Bulk edit").click();
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save" });
  const value = dialog.getByRole("textbox");
  const operation = dialog.getByRole("combobox").first();
  await operation.selectOption("adjust_cost_percent", { timeout: 3500 });
  await value.fill("10");
  await expect(save).toBeDisabled();
  await expect(dialog).toContainText("Set a cost");
  await operation.selectOption("adjust_price_percent");
  await value.fill("-100.01");
  await expect(save).toBeDisabled();
  await value.fill("١٠");
  await expect(dialog).toContainText("1.16");
  await expect(dialog).toContainText("2.48");
  await save.click();
  await expect(dialog).toBeHidden();
  const product = await request.get(base + "/products/find-by-code?code=000517", { headers });
  expect((await product.json()).data.price).toBe(1.16);
  await select();
  await button("Barcode labels").click();
  await expect(dialog).toContainText("Without a printable barcode");
  await expect(dialog.locator('svg[aria-label="000517"] rect').first()).toBeAttached();
  await expect(dialog.getByText("000518")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(dialog.getByRole("button", { name: "Print labels" })).toBeHidden();
  const sheet = page.locator("#catalog-label-sheet");
  await expect(sheet).toContainText("1.16");
  await expect(sheet).toContainText("Mint mix");
  await expect(sheet).not.toContainText("Anise mix");
  await page.pdf({ format: "A4", preferCSSPageSize: true, path: process.env.POS_EVIDENCE_DIR && process.env.POS_EVIDENCE_DIR + "/labels.pdf" });
});

for (const locale of ["ar", "en"] as const) {
  test("category and modifier forms enforce dependencies and support signed prices · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    const { open, headers } = await prepare(page, request, locale);
    const dialog = page.getByRole("dialog");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const save = dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true });
    const name = dialog.getByRole("textbox", { name: ar ? "الاسم" : "Name", exact: true });
    const check = async (label: string) => {
      expect(await accessibilityFailures(page)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + label + "-" + locale + ".png" });
    };
    await open("/categories");
    await button(ar ? "إضافة قسم" : "Add category").click();
    const fruit = ar ? "فواكه" : "Fruit";
    await name.fill(fruit, { timeout: 4000 });
    await dialog.getByRole("textbox", { name: ar ? "ترتيب البيع" : "Till order" }).fill("٠");
    await save.click();
    await expect(dialog).toBeHidden();
    await button((ar ? "أرشفة " : "Archive ") + fruit).click();
    await dialog.getByRole("button", { name: ar ? "أرشفة" : "Archive", exact: true }).click();
    await button((ar ? "استعادة " : "Restore ") + fruit).click();
    await expect(button((ar ? "أرشفة " : "Archive ") + fruit)).toBeVisible();
    await check("categories");
    await button((ar ? "أرشفة مشروبات" : "Archive Beverages")).click();
    await dialog.getByRole("button", { name: ar ? "أرشفة" : "Archive", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText(ar ? "انقل" : "Move");
    await page.keyboard.press("Escape");
    await open("/modifiers");
    await button(ar ? "مجموعة جديدة" : "New group").click();
    await name.fill(ar ? "حجم العبوّة" : "Pack size");
    await expect(save).toBeDisabled();
    const option = (n: number) => dialog.getByRole("textbox", { name: (ar ? "الخيار " : "Option ") + n, exact: true });
    const delta = (n: number) => dialog.getByRole("textbox", { name: (ar ? "فرق السعر " : "Price change ") + n, exact: true });
    await option(1).fill(ar ? "صغير" : "Small");
    await delta(1).fill("-١٫٠٥");
    await button(ar ? "إضافة خيار" : "Add option").click();
    await option(2).fill(ar ? "كبير" : "Large");
    await delta(2).fill("٢٫٣٠٥");
    await expect(save).toBeDisabled();
    await delta(2).fill("٢٫٣٠");
    await check("group-add");
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("main")).toContainText("1.05");
    await check("groups");
    await page.getByRole("button", { name: new RegExp(ar ? "تعديل حجم" : "Edit Pack") }).click();
    await delta(1).fill("0.75");
    await save.click();
    await expect(dialog).toBeHidden();
    const result = await request.get(base + "/modifier-groups", { headers });
    const [group] = (await result.json()).data;
    expect(group.options.map((opt: { priceDelta: number }) => opt.priceDelta).sort()).toEqual([0.75, 2.3]);
  });
}

test("an immediate reload keeps the latest quantity while the catalog loads", async ({ page, request }) => {
  const { open, create } = await prepare(page, request);
  await create("Yogurt", { sku: "DAIRY-Q" });
  await open("/pos");
  await page.locator(".till-products button").filter({ hasText: "DAIRY-Q" }).click();
  const ticket = page.getByTestId("ticket-lines");
  const quantity = ticket.getByRole("button", { name: /^Edit quantity .*DAIRY-Q/ });
  const catalog = pause();
  const list = "**/products?till=1*";
  await page.route(list, async route => {
    await catalog.gate;
    await route.continue();
  }, { times: 1 });
  try {
    await ticket.getByRole("button", { name: /^Increase quantity .*DAIRY-Q/ }).click();
    await expect(quantity).toHaveText("2");
    await Promise.all([page.waitForRequest(list), page.reload()]);
    await ticket.waitFor({ state: "attached" });
    await expect(quantity).toHaveText("2");
  } finally {
    catalog.release();
  }
  await expect(page.locator("#cash-received")).toBeEnabled();
  await expect(quantity).toHaveText("2");
});

test("same-name products retain the sold codes on the ticket, reprint and return after archival", async ({ page, request }) => {
  const { open, create, headers } = await prepare(page, request, "ar");
  const [a, b] = [await create("Yogurt", { nameAr: "لبن", sku: "DAIRY-A", barcode: "001211" }),
    await create("Yogurt", { nameAr: "لبن", sku: "DAIRY-B", barcode: "001212" })];
  const codes = ["DAIRY-A", "DAIRY-B"];
  const evidence = async (step: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + step + "-ar.png" });
  };
  await open("/pos");
  await page.locator(".till-products button:enabled").filter({ hasText: a.sku }).waitFor();
  const input = page.locator(".till-products [data-barcode]");
  for (const barcode of [a.barcode, b.barcode]) {
    await input.fill(barcode);
    await input.press("Enter");
  }
  const ticket = page.getByTestId("ticket-lines");
  const checkCodes = async () => {
    const items = ticket.locator("article");
    await expect(items).toHaveCount(2);
    for (const sku of codes) await expect(items.filter({ hasText: sku })).toHaveCount(1);
  };
  await checkCodes();
  await page.reload();
  // The document can load before session recovery mounts the till.
  await ticket.waitFor({ state: "attached" });
  await checkCodes();
  await expect(page.locator("#cash-received")).toBeEnabled();
  await evidence("same-name-ticket");
  await page.locator("#cash-received").fill("16");
  await page.locator(".pos-action-primary").click();
  const receipt = page.locator("[data-receipt]");
  for (const product of [a, b]) {
    await expect(receipt).toContainText(product.sku);
    await expect(receipt).toContainText(product.barcode);
  }
  await evidence("same-name-slip");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/products");
  const change = async (label: string) => {
    const row = page.getByRole("main").getByRole("listitem").filter({ hasText: a.sku });
    await row.getByRole("button", { name: /إجراءات لبن/ }).click();
    await page.getByRole("menuitem", { name: label }).click();
    await page.getByRole("dialog").getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(row).toHaveCount(0);
  };
  await change("أرشفة");
  await page.goto("/pos");
  const till = page.locator(".till-products button");
  await expect(till.filter({ hasText: b.sku })).toHaveCount(1);
  await expect(till.filter({ hasText: a.sku })).toHaveCount(0);
  await page.goto("/orders");
  await page.getByRole("button", { name: /R-000001/ }).first().click();
  for (const sku of codes) await expect(receipt).toContainText(sku);
  await page.locator("[data-popup-close]").click();
  await page.getByRole("button", { name: "إرجاع", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const sku of codes) {
    const field = dialog.getByRole("textbox", { name: new RegExp("الكمية · لبن.*" + sku) });
    await expect(field).toHaveCount(1);
    if (sku === a.sku) await field.fill("1");
  }
  await expect(dialog.locator('[aria-live="polite"]')).toContainText("8.00");
  await evidence("same-name-return");
  await dialog.getByRole("button", { name: "تأكيد المرتجع" }).click();
  await expect(receipt).toContainText(a.sku);
  await expect(receipt).not.toContainText(b.sku);
  await page.goto("/products");
  await page.getByRole("combobox", { name: "الحالة" }).selectOption("inactive");
  await change("استعادة");
  await page.goto("/pos");
  for (const sku of codes) await expect(till.filter({ hasText: sku })).toHaveCount(1);
  for (const [product, expected] of [[a, 3], [b, 2]]) {
    const reply = await request.get(base + "/products/find-by-code?code=" + product.barcode, { headers });
    expect((await reply.json()).data).toMatchObject({ id: product.id, stockQty: expected });
  }
});

test("duplicating a product starts a new draft with no copied code or stock", async ({ request, page }) => {
  const { open, create } = await prepare(page, request, "ar");
  await create("Coffee", { nameAr: "قهوة", sku: "B-77", barcode: "000127", stockQty: 12 });
  await page.setViewportSize({ width: 360, height: 740 });
  await open("/products");
  const dialog = page.getByRole("dialog");
  const barcode = dialog.getByRole("textbox", { name: "الباركود", exact: true });
  const copy = async () => {
    await page.getByRole("button", { name: /إجراءات قهوة/ }).first().click();
    await page.getByRole("menuitem", { name: "تكرار" }).click();
    await expect(dialog.locator("#product-price")).toHaveValue("8.00");
    await expect(barcode).toBeEmpty();
    await expect(dialog.locator("#product-opening")).toBeEmpty();
    await expect(dialog.getByRole("button", { name: "حفظ", exact: true })).toBeDisabled();
  };
  await copy();
  await dialog.getByRole("button", { name: "إلغاء", exact: true }).click();
  await copy();
  await dialog.getByRole("textbox", { name: "الاسم", exact: true }).fill("قهوة بالهيل");
  await barcode.fill("000128");
  await dialog.locator("#product-opening").fill("4");
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/copy-review-ar.png" });
  await dialog.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.goto("/pos");
  await expect(page.locator(".till-products button").filter({ hasText: "قهوة بالهيل" })).toHaveCount(1);
  await expect(page.locator(".till-products button").filter({ hasText: "نسخة" })).toHaveCount(0);
});

for (const locale of ["ar", "en"] as const) test("measured ticket and return inputs stay in grams through sale and partial refund · " + locale, async ({ request, page }) => {
  const ar = locale === "ar";
  const { open, create, headers } = await prepare(page, request, locale);
  await create("Cheese", { nameAr: "جبنة", barcode: "001779", unit: "kg", price: 20 });
  await page.setViewportSize({ width: 320, height: 568 });
  await open("/pos");
  await page.getByRole("button", { name: ar ? /^جبنة/ : /^Cheese/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: ar ? / غ$/ : / g$/ }).fill(ar ? "١٢٥" : "125");
  await expect(dialog.getByRole("button", { name: ar ? /إضافة للفاتورة/ : /Add to ticket/ })).toContainText("2.50");
  await dialog.getByRole("button", { name: ar ? /إضافة للفاتورة/ : /Add to ticket/ }).click();
  await page.getByTestId("show-ticket").click();
  const ticket = page.getByTestId("ticket-lines");
  await expect(ticket).toContainText(ar ? /20\.00.*\/ كغ/ : /20\.00.*\/ kg/);
  await expect(ticket.getByRole("button", { name: /Increase quantity|Decrease quantity|زيادة الكمية|إنقاص الكمية/ })).toHaveCount(0);
  // Arm before the click. Waiting for the textbox can miss the whole entrance.
  const opening = await page.evaluateHandle(() => ({
    frames: new Promise<number[][]>(resolve => {
      const observer = new MutationObserver(() => {
        const editor = document.querySelector('[role="dialog"][data-state="open"]');
        if (!editor) return;
        observer.disconnect();
        const start = performance.now();
        const margins: number[][] = [];
        const sample = () => {
          const { left, right } = editor.getBoundingClientRect();
          margins.push([left, innerWidth - right]);
          if (performance.now() - start < 150) requestAnimationFrame(sample);
          else resolve(margins);
        };
        sample();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }),
  }));
  await page.getByRole("button", { name: ar ? /تعديل الوزن.*125 غ/ : /Edit weight.*125 g/ }).click();
  const qty = dialog.getByRole("textbox", { name: ar ? /الكمية.* غ$/ : /Qty.* g$/ });
  await expect(qty).toHaveValue("125");
  const margins = await opening.evaluate(result => result.frames);
  expect(margins.filter(([left, right]) => Math.min(left, right) < 8 || Math.abs(left - right) > 2)).toEqual([]);
  await expect(dialog.getByRole("combobox")).toHaveValue("small");
  await qty.fill(ar ? "١٥٠" : "150");
  await expect(dialog).toContainText("3.00");
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/quantity-kg-" + locale + ".png", animations: "disabled" });
  await dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
  if (await page.getByTestId("show-pay").isVisible()) await page.getByTestId("show-pay").click();
  await page.locator("#cash-received").fill("3");
  const sale = page.waitForResponse(reply => reply.request().method() === "POST" && reply.url().endsWith("/orders"));
  await page.locator(".pos-action-primary").click();
  const response = await sale;
  expect(response.status()).toBe(201);
  expect((await response.json()).data).toMatchObject({ total: 3, items: [{ quantity: 0.15, unitPrice: 20, lineTotal: 3 }] });
  await expect(page.locator("[data-receipt]")).toContainText(ar ? "150 غ" : "150 g");
  const stock = async () => (await (await request.get(base + "/products/find-by-code?code=001779", { headers })).json()).data.stockQty;
  expect(await stock()).toBe(2.85);
  await page.goto("/orders");
  await page.getByRole("button", { name: ar ? "إرجاع" : "Return", exact: true }).click();
  await expect(qty).toBeVisible();
  await qty.fill(ar ? "٢٥" : "25");
  await expect(dialog.locator('[aria-live="polite"]')).toContainText("0.50");
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/return-kg-" + locale + ".png", animations: "disabled" });

  const cancel = dialog.getByRole("button", { name: ar ? "إلغاء" : "Cancel", exact: true });
  const confirm = dialog.getByRole("button", { name: ar ? "تأكيد المرتجع" : "Confirm refund", exact: true });
  const actions = cancel.or(confirm);
  await expect(actions).toHaveCount(2);
  const checkActions = async () => {
    for (const action of [cancel, confirm]) await expect(action).toBeInViewport({ ratio: 1 });
    const boxes = await actions.evaluateAll(buttons => buttons.map(el => {
      const { top, bottom, width, height } = el.getBoundingClientRect();
      return { top, bottom, width, height, clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 };
    }));
    for (const box of boxes) {
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.clipped).toBe(false);
    }
    return boxes;
  };
  const [first, second] = await checkActions();
  expect(Math.abs(first.top - second.top)).toBeLessThan(1);

  const form = dialog.locator("fieldset");
  const reason = dialog.getByRole("combobox", { name: ar ? "تصنيف سبب الإرجاع" : "Return reason category" });
  const method = dialog.getByRole("combobox", { name: ar ? "طريقة إرجاع المبلغ" : "Refund method" });
  await expect(qty).toBeFocused();
  await page.keyboard.press("Tab"); // Unit
  await expect(form.getByRole("combobox", { name: ar ? /^الوحدة/ : /^Unit/ })).toBeFocused();
  await page.keyboard.press("Tab"); // All remaining
  await page.keyboard.press("Tab"); // Item disposition
  for (const field of [reason, method]) {
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
  }
  expect(await form.evaluate(el => el.scrollTop)).toBeGreaterThan(0);

  // Start again at the top. A swipe must reveal both controls without locator auto-scroll.
  await form.evaluate(el => el.scrollTo(0, 0));
  await expect(method).not.toBeInViewport({ ratio: 1 });
  const box = (await form.boundingBox())!;
  const point = (fraction: number) => [{ x: box.x + box.width / 2, y: box.y + box.height * fraction }];
  const touch = await page.context().newCDPSession(page);
  try {
    // Model a deliberate drag and a brief hold before lifting. Using the
    // runner's CDP latency as finger speed can fling past both controls.
    const start = Date.now() / 1000 - 0.6;
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0.9), timestamp: start });
    for (const [index, fraction] of [0.7, 0.5, 0.3, 0.1].entries()) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: point(fraction), timestamp: start + (index + 1) * 0.09,
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.6 });
  } finally { await touch.detach(); }
  await expect.poll(() => form.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  for (const field of [reason, method, cancel, confirm]) await expect(field).toBeInViewport({ ratio: 1 });
  // The selectors must fit together, not just pass through the viewport in sequence.
  expect(await reason.or(method).evaluateAll(fields => {
    const { top, bottom } = fields[0].closest("fieldset")!.getBoundingClientRect();
    return fields.length === 2 && fields.every(field => {
      const rect = field.getBoundingClientRect();
      return rect.top >= top && rect.bottom <= bottom;
    });
  })).toBe(true);
  if (process.env.POS_EVIDENCE_DIR) {
    await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/refund-" + locale + "-320.png" });
  }
  await expect(qty).toHaveValue("25");

  // Enlarge only the action labels so the same short viewport exercises the wrapped footer.
  await actions.evaluateAll(buttons => buttons.forEach(button => { button.style.fontSize = "2rem"; }));
  const [above, below] = await checkActions();
  expect(above.bottom).toBeLessThanOrEqual(below.top);
  const refund = page.waitForResponse(reply => reply.request().method() === "POST" && reply.url().endsWith("/orders/refunds"));
  await confirm.click();
  const credit = await refund;
  expect(credit.request().postDataJSON().lines).toMatchObject([{ quantity: 0.025, disposition: "restock" }]);
  expect((await credit.json()).data.total).toBe(-0.5);
  await expect(page.locator("[data-receipt]")).toContainText(ar ? "25 غ" : "25 g");
  expect(await stock()).toBe(2.875);
  await page.goto("/products");
  await page.getByRole("checkbox", { name: ar ? /جبنة/ : /Cheese/ }).check();
  await page.getByRole("button", { name: ar ? "ملصقات الباركود" : "Barcode labels" }).click();
  await expect(page.locator("#catalog-label-sheet")).toContainText(ar ? /20\.00.*\/ كغ/ : /20\.00.*\/ kg/);
});
