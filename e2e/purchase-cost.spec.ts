import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, bearer, shop, visit } from "./shop";

async function scanBarcode(page: Page, code: string, suffix = "Enter") {
  await page.keyboard.press("F9");
  await page.keyboard.type(code);
  await page.keyboard.press(suffix);
}

function purchaseClient(request: APIRequestContext, headers: Record<string, string>) {
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const get = async (path: string) => (await (await request.get(base + path, { headers })).json()).data;
  return { post, get };
}

for (const ar of [false, true]) {
  const locale = ar ? "ar" : "en";
  const net = ar ? 996 : 4;
  const quote = ar ? 1 : 0.01;
  const discount = ar ? 4 : 6;
  const rounded = ar ? 1 : 0;
  test(`repeat delivery after ${net} per 1000 · ${locale}`, async ({ page, request }) => {
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session } = await shop(request, "blank");
    const { post, get } = purchaseClient(request, headers);
    const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
    const product = await post("/products", { name: "Coffee", nameAr: "قهوة", barcode: "002001", price: 2,
      unit: "piece", trackStock: true, stockQty: 0, cost: rounded, lowStockThreshold: 2000 });
    const order = async (unitCost: number) => {
      const draft = await post("/purchase-orders", { supplierId, items: [{ productId: product.id, quantity: 1000, unitCost }] });
      const path = "/purchase-orders/" + draft.id;
      await post(path + "/send", {});
      return { path, draft };
    };
    const stale = await order(rounded);
    const first = await order(quote);
    await post(first.path + "/receipts", { discountAmount: discount, items: [{ itemId: first.draft.items[0].id,
      acceptedQuantity: 1000, unitCost: quote, rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 }] });
    const lookup = () => get("/products/find-by-code?code=002001");
    expect(await lookup()).toMatchObject({ stockQty: 1000, cost: rounded, costBasis: { amount: net, quantity: 1000 } });
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    const cost = main.getByRole("textbox", { name: ar ? /تكلفة الوحدة.*قهوة/ : /Unit cost.*Coffee/ });
    await visit(page, session.token, "/purchase-orders", locale);
    await button(ar ? "طلب شراء جديد" : "New purchase").click();
    await main.getByRole("combobox").selectOption({ label: "Nablus" });
    if (ar) await main.getByRole("button", { name: /تعبئة النواقص/ }).click();
    else {
      await main.getByRole("searchbox").fill("002001");
      await main.getByRole("button", { name: /Coffee/ }).click();
    }
    const basis = new RegExp(net + "\\.00.*/ 1000");
    const save = button(ar ? "حفظ المسودة" : "Save draft");
    await expect(cost).toHaveValue("");
    await expect(cost).toHaveAccessibleDescription(basis);
    await expect(save).toBeDisabled();
    if (!ar) await main.getByRole("textbox", { name: /Qty.*Coffee/ }).fill("1000");
    await cost.fill(ar ? "١٫٠٠" : "0.01");
    const created = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/purchase-orders"));
    await save.click();
    const saved = (await (await created).json()).data;
    expect(saved.items[0]).toMatchObject({ orderedQuantity: 1000, estimatedUnitCost: quote });
    await button(ar ? "تعديل" : "Edit").click();
    await expect(cost).toHaveAccessibleDescription(basis);
    await expect(cost).toHaveValue("");
    await expect(save).toBeDisabled();
    await page.goto("/purchase-orders?purchase=" + stale.draft.id);
    await button(ar ? "استلام شحنة" : "Receive delivery").click();
    await button(ar ? "استلام كل المتبقي" : "Fill outstanding quantities").click();
    const confirm = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await expect(cost).toHaveValue("");
    await expect(cost).toHaveAccessibleDescription(basis);
    await expect(confirm).toBeDisabled();
    if (ar) {
      await main.getByRole("checkbox").check();
      await main.getByLabel("رقم الفاتورة").fill("NBL-02");
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.getByRole("button", { name: "English", exact: true }).click();
      await expect(main).toHaveCSS("direction", "ltr");
      await page.getByRole("button", { name: "العربية", exact: true }).click();
      await expect(main).toHaveCSS("direction", "rtl");
      await page.setViewportSize({ width: 320, height: 568 });
      await expect(confirm).toBeDisabled();
    }
    await main.getByRole("textbox", { name: ar ? /المقبول.*قهوة/ : /Accepted.*Coffee/ }).focus();
    await page.keyboard.press("Tab");
    await expect(cost).toBeFocused();
    await cost.fill("0.004");
    await expect(confirm).toBeDisabled();
    await cost.fill(ar ? "١" : "0.01");
    await main.getByLabel(ar ? "خصم الفاتورة" : "Bill discount").fill(String(discount));
    await expect(confirm).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    expect(await accessibilityFailures(page)).toEqual([]);

    const attempts: { key: string; data: string }[] = [];
    const endpoint = stale.path + "/receipts";
    await page.route("**" + endpoint, async route => {
      const req = route.request();
      attempts.push({ key: req.headers()["idempotency-key"], data: req.postData()! });
      if (attempts.length > 1) return route.continue();
      expect((await route.fetch()).status()).toBe(201);
      await route.abort("failed");
    });
    await confirm.click();
    await expect(main.getByRole("alert")).toBeVisible();
    await page.reload();
    await expect(cost).toHaveValue(quote.toFixed(2));
    await expect(cost).toBeDisabled();
    const replay = page.waitForResponse(r => r.url().endsWith(endpoint));
    await button(ar ? "حاول مرة أخرى" : "Try again").click();
    expect((await replay).status()).toBe(200);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    const persisted = await get(stale.path);
    expect(persisted.items[0].estimatedUnitCost).toBe(rounded);
    expect(persisted.receipts).toHaveLength(1);
    expect(persisted.receipts[0]).toMatchObject({ discountAmount: discount, netAmount: net, items: [{ unitCost: quote }],
      bill: ar ? { totalAmount: net } : null });
    expect((await get(first.path)).receipts[0].netAmount).toBe(net);
    expect(await lookup()).toMatchObject({ stockQty: 2000, cost: rounded, costBasis: { amount: net, quantity: 1000 } });
  });
}

test("a newer discount blocks an open estimate until the supplier confirms zero", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const { post } = purchaseClient(request, headers);
  const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
  const common = { unit: "piece", price: 2, trackStock: true, stockQty: 0, lowStockThreshold: 1 };
  const free = await post("/products", { ...common, name: "Free", cost: 0.01, barcode: "005501" });
  await post("/products", { ...common, name: "Missing" });
  await visit(page, session.token, "/purchase-orders");
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  const cost = main.getByRole("textbox", { name: /Unit cost.*Free/ });
  await button("New purchase").click();
  await main.getByRole("combobox").selectOption({ label: "Nablus" });
  await main.getByRole("button", { name: /Add low stock/ }).click();
  await expect(cost).toHaveValue("0.01");
  const unknown = main.getByRole("textbox", { name: /Unit cost.*Missing/ });
  await expect(unknown).toHaveValue("");
  await expect(button("Save draft")).toBeDisabled();
  await unknown.fill("1.25");
  await button("Save draft").click();
  await button("Mark as sent").click();
  await button("Receive delivery").click();
  await button("Fill outstanding quantities").click();
  await expect(cost).toHaveValue("0.01");
  await main.getByRole("checkbox").check();
  await main.getByLabel("Invoice number").fill("Mixed-1");
  await main.getByLabel("Note", { exact: true }).fill("Keep me");

  const other = await post("/purchase-orders", { supplierId, items: [{ productId: free.id, unitCost: 0.01, quantity: 1000 }] });
  const path = "/purchase-orders/" + other.id;
  await post(path + "/send", {});
  await post(path + "/receipts", { discountAmount: 6, items: [{ itemId: other.items[0].id, acceptedQuantity: 1000,
    unitCost: 0.01, rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 }] });
  const confirm = button("Confirm delivery");
  const submit = async () => {
    const posted = page.waitForResponse(r => r.url().endsWith("/receipts") && r.request().method() === "POST");
    await confirm.click();
    return posted;
  };
  expect((await submit()).status()).toBe(422);
  await expect(main.getByRole("alert")).toContainText("The cost changed");
  await expect(cost).toHaveAccessibleDescription(/4\.00.*\/ 1000/);
  await expect(cost).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await expect(unknown).toHaveValue("1.25");
  await expect(main.getByLabel("Note", { exact: true })).toHaveValue("Keep me");
  await cost.fill("0");
  const saved = await submit();
  expect(saved.status()).toBe(201);
  expect((await saved.json()).data.receipts).toMatchObject([{ netAmount: 1.25, bill: { totalAmount: 1.25 }, note: "Keep me" }]);
  const fresh = (await (await request.get(base + "/products/find-by-code?code=005501", { headers })).json()).data;
  expect(fresh).toMatchObject({ cost: 0, stockQty: 1001 });
  expect(fresh).not.toHaveProperty("costBasis");
});

for (const ar of [false, true]) {
  test(`review stale purchase before ${ar ? "sending · ar" : "saving · en"}`, async ({ page, request }) => {
    const { session, login } = await shop(request, "blank");
    const peer = bearer((await login()).token);
    const { post } = purchaseClient(request, peer);
    const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
    const { id: productId } = await post("/products", { name: "Coffee", nameAr: "قهوة", barcode: "002001", price: 2,
      unit: "piece", trackStock: true, cost: 0, stockQty: 0, lowStockThreshold: 1 });
    const first = await post("/purchase-orders", { supplierId, items: [{ productId, quantity: 1000, unitCost: 0.01 }] });
    const path = "/purchase-orders/" + first.id;
    await post(path + "/send", {});
    await page.setViewportSize({ width: 360, height: 720 });
    await visit(page, session.token, "/purchase-orders", ar ? "ar" : "en");
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    const save = button(ar ? "حفظ المسودة" : "Save draft");
    const send = button(ar ? "تحديد كطلب مُرسل" : "Mark as sent");
    const cost = main.getByRole("textbox", { name: ar ? /تكلفة الوحدة.*قهوة/ : /Unit cost.*Coffee/ });
    await button(ar ? "طلب شراء جديد" : "New purchase").click();
    await main.getByRole("combobox").selectOption({ label: "Nablus" });
    await main.getByRole("button", { name: ar ? /تعبئة النواقص/ : /Add low stock/ }).click();
    await expect(cost).toHaveValue("0.00");
    if (ar) {
      await save.click();
      await expect(send).toBeVisible();
    }
    await post(path + "/receipts", { discountAmount: 6, items: [{ itemId: first.items[0].id,
      acceptedQuantity: 1000, unitCost: 0.01, rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 }] });
    const rejected = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(ar ? "/send" : "/purchase-orders"));
    await (ar ? send : save).click();
    expect((await rejected).status()).toBe(422);
    await expect(main.getByRole("alert")).toContainText(ar ? "لم يُرسَل الطلب" : "The cost changed");
    await expect(cost).toHaveAccessibleDescription(/4\.00.*\/ 1000/);
    await expect(cost).toHaveValue("");
    await expect(save).toBeDisabled();
    await cost.fill(ar ? "٠٫٠١" : "0");
    await save.click();
    const sent = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/send"));
    await send.click();
    const response = await sent;
    expect(response.status()).toBe(200);
    expect((await response.json()).data).toMatchObject({ status: "sent", items: [{ estimatedUnitCost: ar ? 0.01 : 0 }] });
    const current = (await (await request.get(base + "/products/find-by-code?code=002001", { headers: peer })).json()).data;
    expect(current).toMatchObject({ stockQty: 1000, costBasis: { amount: 4, quantity: 1000 } });
  });
}

test("partial purchase keeps a superseded zero blank through an exact delivery and a mixed bill", async ({ request, page }) => {
  const { headers, session } = await shop(request, "blank");
  const { post, get } = purchaseClient(request, headers);
  const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
  const common = { price: 2, unit: "piece", trackStock: true, stockQty: 0 };
  const { id: productId } = await post("/products", { ...common, name: "Coffee", barcode: "002001", cost: 0 });
  const other = await post("/products", { ...common, name: "Tea", cost: 20 });
  const draft = await post("/purchase-orders", { supplierId, items: [
    { productId, quantity: 2000, unitCost: 0 }, { productId: other.id, quantity: 1, unitCost: 20 },
  ] });
  const path = "/purchase-orders/" + draft.id;
  await post(path + "/send", {});
  const first = await post("/purchase-orders", { supplierId, items: [{ productId, quantity: 1000, unitCost: 0.01 }] });
  const previous = "/purchase-orders/" + first.id;
  await post(previous + "/send", {});
  await post(previous + "/receipts", { discountAmount: 6, items: [{ itemId: first.items[0].id,
    acceptedQuantity: 1000, unitCost: 0.01, rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 }] });
  const lookup = () => get("/products/find-by-code?code=002001");
  await visit(page, session.token, "/purchase-orders?purchase=" + draft.id, "en");
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  const cost = main.getByRole("textbox", { name: /Unit cost.*Coffee/ });
  const confirm = button("Confirm delivery");
  const deliver = async () => {
    const pending = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(path + "/receipts"));
    await confirm.click();
    expect((await pending).status()).toBe(201);
  };
  await button("Receive delivery").click();
  await expect(cost).toHaveAccessibleDescription(/4\.00.*\/ 1000/);
  await main.getByRole("textbox", { name: /Accepted.*Coffee/ }).fill("1000");
  await cost.fill("0.01");
  await deliver();
  await expect(button("Receive delivery")).toBeVisible();
  const exact = await lookup();
  expect(exact).toMatchObject({ cost: 0.01, stockQty: 2000 });
  expect(exact).not.toHaveProperty("costBasis");
  await page.reload();
  await button("Receive delivery").click();
  await button("Fill outstanding quantities").click();
  await expect(cost).toHaveValue("");
  await expect(cost).toHaveAccessibleDescription(/earlier delivery had a different unit cost/);
  await expect(main.getByRole("textbox", { name: /Unit cost.*Tea/ })).toHaveValue("20.00");
  await expect(confirm).toBeDisabled();
  await main.getByRole("checkbox").check();
  await main.getByLabel("Invoice number").fill("Mixed-2");
  await main.getByLabel("Bill discount").fill("8");
  await expect(confirm).toBeDisabled();
  await cost.fill("0.02");
  await deliver();
  const persisted = await get(path);
  expect(persisted.receipts).toHaveLength(2);
  expect(persisted.receipts).toEqual(expect.arrayContaining([
    expect.objectContaining({ netAmount: 10, bill: null }),
    expect.objectContaining({ netAmount: 32, bill: expect.objectContaining({ totalAmount: 32 }) }),
  ]));
  expect((await get(previous)).receipts[0].netAmount).toBe(4);
  expect(await lookup()).toMatchObject({ stockQty: 3000, costBasis: { amount: 16, quantity: 1000 } });
  const { id: cashSessionId } = await post("/cash-sessions", { openingFloat: 0 });
  await post("/orders", { cashSessionId, items: [{ productId, quantity: 1000 }],
    payments: [{ method: "cash", amount: 2000, tenderedAmount: 2000 }] });
  expect((await get("/reports/daily")).estimatedProfit).toBe(1984);
  expect((await lookup()).stockQty).toBe(2000);
});

test("another order clearing the basis never turns a stale estimate or draft into free stock", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const { post, get } = purchaseClient(request, headers);
  const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
  const { id: productId } = await post("/products", { name: "Coffee", barcode: "002001", price: 2,
    unit: "piece", trackStock: true, stockQty: 0, cost: 0 });
  const create = async (unitCost: number, send = true) => {
    const draft = await post("/purchase-orders", { supplierId, items: [{ productId, quantity: 1000, unitCost }] });
    const path = "/purchase-orders/" + draft.id;
    if (send) await post(path + "/send", {});
    return { path, url: "/purchase-orders?purchase=" + draft.id, itemId: draft.items[0].id };
  };
  const a = await create(0);
  const b = await create(0);
  const saved = await create(0, false);
  const previous = await create(0.01);
  const line = { acceptedQuantity: 1000, unitCost: 0.01, damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0 };
  await post(previous.path + "/receipts", { discountAmount: 6, items: [{ ...line, itemId: previous.itemId }] });
  const lookup = () => get("/products/find-by-code?code=002001");
  expect((await lookup()).costBasis).toEqual({ amount: 4, quantity: 1000 });
  await post(a.path + "/receipts", { items: [{ ...line, itemId: a.itemId }] });
  const current = await lookup();
  expect(current).toMatchObject({ stockQty: 2000, cost: 0.01 });
  expect(current).not.toHaveProperty("costBasis");

  await visit(page, session.token, saved.url);
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  const cost = main.getByRole("textbox", { name: /Unit cost.*Coffee/ });
  await button("Mark as sent").click();
  await expect(main.getByRole("alert")).toContainText("Order not sent");
  await expect(cost).toHaveValue("");
  await expect(button("Save draft")).toBeDisabled();
  expect((await get(saved.path)).status).toBe("draft");
  await page.goto(b.url);
  await button("Receive delivery").click();
  await button("Fill outstanding quantities").click();
  await expect(cost).toHaveValue("");
  await expect(cost).toHaveAccessibleDescription(/Enter 0 if free/);
  const confirm = button("Confirm delivery");
  await expect(confirm).toBeDisabled();
  await cost.fill("0");
  const posted = page.waitForResponse(r => r.url().endsWith(b.path + "/receipts") && r.request().method() === "POST");
  await confirm.click();
  const response = await posted;
  expect(response.status()).toBe(201);
  expect(response.request().postDataJSON().items[0]).toMatchObject({ unitCost: 0, supplierCostEntered: true });
  expect((await get(b.path)).receipts).toMatchObject([{ netAmount: 0, bill: null }]);
  expect(await lookup()).toMatchObject({ stockQty: 3000, cost: 0 });
  expect((await get(previous.path)).receipts[0].netAmount).toBe(4);
});

test("rejected duplicate invoice replay cannot turn a blank backorder into a free delivery", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const { post, get } = purchaseClient(request, headers);
  const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
  const common = { unit: "piece", price: 2, trackStock: true, stockQty: 0 };
  const coffee = await post("/products", { ...common, name: "Coffee", barcode: "002001", cost: 0.01 });
  const tea = await post("/products", { ...common, name: "Tea", cost: 20 });
  const draft = await post("/purchase-orders", { supplierId, items: [
    { productId: coffee.id, quantity: 1001, unitCost: 0.01 }, { productId: tea.id, quantity: 1, unitCost: 20 },
  ] });
  const path = "/purchase-orders/" + draft.id;
  await post(path + "/send", {});
  const previous = await post("/purchase-orders", { supplierId, items: [{ productId: coffee.id, quantity: 1000, unitCost: 0.01 }] });
  const first = "/purchase-orders/" + previous.id;
  await post(first + "/send", {});
  await post(first + "/receipts", { createBill: true, supplierInvoiceNumber: "Used", discountAmount: 6,
    items: [{ itemId: previous.items[0].id, acceptedQuantity: 1000, unitCost: 0.01,
      rejectedQuantity: 0, damagedQuantity: 0, backorderedQuantity: 0 }] });
  await visit(page, session.token, "/purchase-orders?purchase=" + draft.id);
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  const cost = main.getByRole("textbox", { name: /Unit cost.*Coffee/ });
  const confirm = button("Confirm delivery");
  await button("Receive delivery").click();
  await expect(cost).toHaveValue("");
  await main.getByRole("listitem").filter({ hasText: "Coffee" }).locator("summary").click();
  await main.getByRole("textbox", { name: /Backordered.*Coffee/ }).fill("1");
  await main.getByRole("textbox", { name: /Accepted.*Tea/ }).fill("1");
  await main.getByRole("checkbox").check();
  const invoice = main.getByLabel("Invoice number");
  await invoice.fill("Used");
  const attempts: { key: string; data: string }[] = [];
  const endpoint = path + "/receipts";
  await page.route("**" + endpoint, async route => {
    const req = route.request();
    attempts.push({ key: req.headers()["idempotency-key"], data: req.postData()! });
    if (attempts.length > 1) return route.continue();
    expect(req.postDataJSON().items).toContainEqual(expect.objectContaining({ acceptedQuantity: 0, backorderedQuantity: 1, unitCost: 0 }));
    const rejected = await route.fetch();
    expect(rejected.status()).toBe(422);
    expect((await rejected.json()).error.fields).toHaveProperty("supplierInvoiceNumber");
    await route.abort("failed");
  });
  await confirm.click();
  await expect(main.getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(invoice).toBeDisabled();
  await button("Try again").click();
  await expect(main.getByRole("alert")).toContainText("already has a bill");
  await expect(cost).toBeEnabled();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect((await get(path)).receipts).toHaveLength(0);
  const lookup = () => get("/products/find-by-code?code=002001");
  expect(await lookup()).toMatchObject({ stockQty: 1000, costBasis: { amount: 4, quantity: 1000 } });
  await invoice.fill("Corrected");
  await button("Fill outstanding quantities").click();
  await expect(main.getByRole("textbox", { name: /Accepted.*Coffee/ })).toHaveValue("1000");
  await expect(cost).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await cost.fill("0.01");
  const posted = page.waitForResponse(r => r.url().endsWith(endpoint) && r.request().method() === "POST");
  await confirm.click();
  expect((await posted).status()).toBe(201);
  expect(attempts[2].key).not.toBe(attempts[0].key);
  expect((await get(path)).receipts).toMatchObject([{ netAmount: 30, supplierInvoiceNumber: "Corrected", bill: { totalAmount: 30 } }]);
  expect(await lookup()).toMatchObject({ stockQty: 2000, cost: 0.01 });
  expect((await get(first)).receipts[0].bill.totalAmount).toBe(4);
});

test("a rejected legacy zero stays blank instead of repricing a mixed delivery", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const { post, get } = purchaseClient(request, headers);
  const { id: supplierId } = await post("/suppliers", { name: "Nablus" });
  const common = { unit: "piece", price: 25, trackStock: true, stockQty: 0 };
  const coffee = await post("/products", { ...common, name: "Coffee", cost: 10 });
  const tea = await post("/products", { ...common, name: "Tea", cost: 20 });
  const draft = await post("/purchase-orders", { supplierId, items: [
    { productId: coffee.id, quantity: 1, unitCost: 10 }, { productId: tea.id, quantity: 1, unitCost: 20 },
  ] });
  const path = "/purchase-orders/" + draft.id;
  const order = await post(path + "/send", {});
  await visit(page, session.token, "/purchase-orders?purchase=" + draft.id);
  const main = page.getByRole("main");
  const button = (name: string) => main.getByRole("button", { name, exact: true });
  await expect(button("Receive delivery")).toBeVisible();

  // The old client lost the response before posting. Its saved zero has no entry marker.
  const key = crypto.randomUUID();
  const body = { expectedRevision: order.revision, createBill: true, supplierInvoiceNumber: "Legacy", billTotal: 20,
    items: order.items.map((item: { id: string; productId: string }) => ({ itemId: item.id, acceptedQuantity: 1,
      damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0, unitCost: item.productId === coffee.id ? 0 : 20 })) };
  const scope = [session.tenant.id, session.selectedStore.id, session.user.id, session.register?.id ?? "shared"].join(":");
  const endpoint = path + "/receipts";
  const slot = "pos.unconfirmed." + scope + "." + endpoint.slice(1);
  await page.evaluate(({ slot, value }) => localStorage.setItem(slot, value), { slot, value: JSON.stringify({ key, body }) });
  await page.reload();
  const cost = main.getByRole("textbox", { name: /Unit cost.*Coffee/ });
  await expect(cost).toHaveValue("0.00");
  await expect(cost).toBeDisabled();
  const submit = async (label: string) => {
    const response = page.waitForResponse(r => r.url().endsWith(endpoint) && r.request().method() === "POST");
    await button(label).click();
    return response;
  };
  const replay = await submit("Try again");
  expect(replay.request().headers()["idempotency-key"]).toBe(key);
  expect(replay.request().postData()).toBe(JSON.stringify(body));
  expect(replay.status()).toBe(422);
  expect((await replay.json()).error.fields).toHaveProperty("supplierCost");
  await expect(cost).toBeEnabled();
  await expect(cost).toHaveValue("");
  await expect(cost).toHaveAccessibleDescription(/Enter 0 if free/);
  await expect(main.getByRole("textbox", { name: /Unit cost.*Tea/ })).toHaveValue("20.00");
  await expect(button("Confirm delivery")).toBeDisabled();
  await button("Fill outstanding quantities").click();
  await expect(button("Confirm delivery")).toBeDisabled();
  expect((await get(path)).receipts).toHaveLength(0);
  await cost.fill("0");
  await expect(main.getByText("Remaining", { exact: true }).locator("..").locator("bdi")).toContainText("20.00");
  const corrected = await submit("Confirm delivery");
  expect(corrected.status()).toBe(201);
  expect(corrected.request().headers()["idempotency-key"]).not.toBe(key);
  expect(corrected.request().postDataJSON()).toMatchObject({ billTotal: 20, items: expect.arrayContaining([
    expect.objectContaining({ unitCost: 0, supplierCostEntered: true }),
  ]) });
  expect((await get(path)).receipts).toMatchObject([{ netAmount: 20, bill: { totalAmount: 20 }, supplierInvoiceNumber: "Legacy" }]);
  for (const product of [coffee, tea]) expect((await get("/products/" + product.id + "/stock-balance")).stockQty).toBe(1);
});

for (const locale of ["ar", "en"] as const) {
  test("review a direct delivery once before stock and supplier posting · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1024, height: 600 });
    const { headers, session } = await shop(request, "blank");
    const { post, get } = purchaseClient(request, headers);
    const supplier = await post("/suppliers", { name: "Ramallah" });
    await visit(page, session.token, "/purchase-orders", locale);
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    await button(ar ? "استلام بلا طلب سابق" : "Receive without an order").click();
    await main.getByRole("combobox").first().selectOption(supplier.id);
    const picker = main.getByRole("searchbox");
    for (let i = 0; i < 3; i++) {
      await picker.fill("001204");
      await picker.press("Enter");
    }
    await expect(button(ar ? "استبعاد (3)" : "Leave out (3)")).toBeVisible();
    await button(ar ? "إضافة منتج" : "Add product").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("001204");
    await dialog.getByLabel(ar ? "الاسم" : "Name", { exact: true }).fill(ar ? "مياه" : "Water");
    await dialog.locator("#quick-price").fill("3.50");
    await dialog.getByRole("button", { name: ar ? "حفظ" : "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(main.getByRole("combobox").first()).toHaveValue(supplier.id);
    const [product] = await get("/products");
    expect(product).toMatchObject({ barcode: "001204", price: 3.5, stockQty: 0, trackStock: true, unit: "piece" });
    expect(product.cost == null).toBe(true);
    const quantity = main.getByRole("textbox", { name: ar ? /الكمية.*مياه/ : /Qty.*Water/ });
    if (ar) {
      await quantity.fill("12");
    } else {
      // Quick creation has already picked the first item. Keep the supplier
      // and count the rest without an intermediate order or stock movement.
      await expect(quantity).toHaveValue("1");
      await button("Scan each item").click();
      await expect(picker).toBeFocused();
      for (let i = 0; i < 11; i++) await scanBarcode(page, "001204", i % 2 ? "Tab" : "Enter");
      await expect(quantity).toHaveValue("12");
      await button("Undo").click();
      await expect(quantity).toHaveValue("11");
      await button("+1").click();
      await expect(quantity).toHaveValue("12");
      await expect(picker).toBeFocused();
      await expect(main.getByRole("combobox").first()).toHaveValue(supplier.id);
    }
    const review = button(ar ? "مراجعة الاستلام" : "Review delivery");
    await expect(review).toBeDisabled();
    const cost = main.getByRole("textbox", { name: ar ? /تكلفة الوحدة.*مياه/ : /Unit cost.*Water/ });
    await cost.fill("2.00");
    // Registration resolved one scan. Neither entering a cost nor counting
    // additional pieces should silently dismiss the other two.
    await expect(review).toBeDisabled();
    await page.reload();
    await button(ar ? "استلام بلا طلب سابق" : "Receive without an order").click();
    await expect(main.getByRole("combobox").first()).toHaveValue(supplier.id);
    await expect(quantity).toHaveValue("12");
    await expect(cost).toHaveValue("2.00");
    await expect(review).toBeDisabled();
    await button(ar ? "استبعاد (2)" : "Leave out (2)").click();
    await expect(review).toBeEnabled();
    await cost.clear();
    await expect(review).toBeDisabled();
    await cost.fill("2.00");
    await review.click();
    const accepted = main.getByRole("textbox", { name: ar ? /المقبول.*مياه/ : /Accepted.*Water/ });
    await expect(accepted).toHaveValue("12");
    await expect(main).toContainText("24.00");
    expect(await get("/products")).toMatchObject([{ id: product.id, stockQty: 0 }]);
    const confirm = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await accepted.fill("11");
    await expect(confirm).toBeDisabled();
    await accepted.fill("12");
    await main.getByRole("checkbox", { name: ar ? "تسجيل فاتورة المورد" : "Record supplier bill" }).check();
    await main.getByLabel(ar ? "رقم الفاتورة" : "Invoice number").fill("R-12");
    await expect(confirm).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await accessibilityFailures(page)).toEqual([]);
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/delivery-" + locale + ".png", fullPage: true });
    const posted = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/receipts"));
    await confirm.click();
    const result = await posted;
    expect(result.status()).toBe(201);
    const order = (await result.json()).data;
    expect(order).toMatchObject({ status: "received", receipts: [{ bill: { remainingAmount: 24 } }] });
    expect(order.sentAt).toBeFalsy();
    await expect(button(ar ? "تسديد دفعة" : "Record payment")).toBeVisible();
    await page.reload();
    await expect(main).toContainText("24.00");
    expect(await get("/products")).toMatchObject([{ id: product.id, stockQty: 12 }]);
  });
}

for (const locale of ["ar", "en"] as const) {
  test("repeat order scan locates quantity and receiving counts pieces or cases · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { session, headers } = await shop(request, "blank");
    const { post, get } = purchaseClient(request, headers);
    const supplier = await post("/suppliers", { name: "Ramallah" });
    const product = await post("/products", { name: "Water", nameAr: "مياه", barcode: "001204", price: 3.5,
      cost: 2, unit: "piece", trackStock: true, stockQty: 0 });
    await page.setViewportSize(ar ? { width: 390, height: 844 } : { width: 1024, height: 600 });
    await visit(page, session.token, "/purchase-orders", locale);
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    const scan = () => scanBarcode(page, "001204");
    await button(ar ? "طلب شراء جديد" : "New purchase").click();
    await main.getByRole("combobox").first().selectOption(supplier.id);
    const picker = main.getByRole("searchbox");
    await picker.focus();
    await scan();
    const quantity = main.getByRole("textbox", { name: ar ? /الكمية.*مياه/ : /Qty.*Water/ });
    await expect(quantity).toHaveValue("1");
    await scan();
    await expect(quantity).toBeFocused();
    await expect(quantity).toHaveValue("1");
    await quantity.fill("24");
    await button(ar ? "حفظ المسودة" : "Save draft").click();
    await button(ar ? "تحديد كطلب مُرسل" : "Mark as sent").click();
    await button(ar ? "استلام شحنة" : "Receive delivery").click();
    const accepted = main.getByRole("textbox", { name: ar ? /المقبول.*مياه/ : /Accepted.*Water/ });
    await expect(accepted).toHaveValue("");
    const receiver = main.getByRole("searchbox");
    await receiver.focus();
    await scan();
    await expect(accepted).toBeFocused();
    await accepted.fill("12");
    await accepted.press("Enter");
    await expect(receiver).toBeFocused();
    await accepted.clear();
    await button(ar ? "امسح كل قطعة" : "Scan each item").click();
    for (let i = 0; i < 12; i++) await scan();
    await expect(accepted).toHaveValue("12");
    await button(ar ? "تراجع" : "Undo").click();
    await expect(accepted).toHaveValue("11");
    await expect(receiver).toBeFocused();
    await scan();
    const pack = main.getByRole("textbox", { name: ar ? /عدد القطع لكل مسحة/ : /Pieces per scan/ });
    await pack.fill("12");
    await pack.press("Enter");
    await scan();
    await expect(accepted).toHaveValue("24");
    await scan();
    await expect(main.getByRole("alert")).toContainText(ar ? "تتجاوز" : "exceeds");
    await expect(accepted).toHaveValue("24");
    expect(await get("/products")).toMatchObject([{ id: product.id, stockQty: 0 }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/receiving-" + locale + ".png" });
    const confirm = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    await expect(confirm).toBeDisabled();
    await button(ar ? "استبعاد (1)" : "Leave out (1)").click();
    await expect(accepted).toHaveValue("24");
    await confirm.click();
    await expect(button(ar ? "إرجاع للمورد" : "Return to supplier")).toBeVisible();
    expect(await get("/products")).toMatchObject([{ id: product.id, stockQty: 24 }]);
  });
}

for (const locale of ["ar", "en"] as const) {
  test("mixed delivery scans require a decision for every unknown and excess item · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { headers, session } = await shop(request, "blank");
    const { post, get } = purchaseClient(request, headers);
    const supplier = await post("/suppliers", { name: "Ramallah" });
    const product = await post("/products", { name: "Water", nameAr: "مياه", barcode: "001204", price: 3.5,
      cost: 2, unit: "piece", trackStock: true, stockQty: 0 });
    const order = await post("/purchase-orders", {
      supplierId: supplier.id, items: [{ productId: product.id, quantity: 3, unitCost: 2 }],
    });
    const path = "/purchase-orders/" + order.id;
    await post(path + "/send", { expectedRevision: order.revision });
    await page.setViewportSize({ width: 320, height: 640 });
    await visit(page, session.token, "/purchase-orders?purchase=" + order.id, locale);
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    const receive = button(ar ? "استلام شحنة" : "Receive delivery");
    await receive.click();
    const confirm = button(ar ? "تأكيد الاستلام" : "Confirm delivery");
    const accepted = main.getByRole("textbox", { name: ar ? /المقبول.*مياه/ : /Accepted.*Water/ });
    await button(ar ? "امسح كل قطعة" : "Scan each item").click();
    await scanBarcode(page, "001204");
    await expect(confirm).toBeEnabled();
    for (const code of ["009999", "009999", "001204"]) await scanBarcode(page, code);
    await expect(accepted).toHaveValue("2");
    await expect(confirm).toBeDisabled();
    const unknown = main.getByRole("listitem").filter({ hasText: "009999" });
    await expect(unknown.getByRole("button", { name: ar ? "استبعاد (2)" : "Leave out (2)" })).toBeVisible();
    await expect(button(ar ? "إضافة منتج" : "Add product")).toHaveCount(0);
    const correct = ar ? "صحّح الرمز" : "Correct code";
    await button(correct).click();
    const replacement = main.getByRole("textbox", { name: ar ? "الرمز الصحيح" : correct, exact: true });
    await replacement.fill("001204");
    await replacement.press("Enter");
    await expect(accepted).toHaveValue("3");
    await expect(unknown.getByRole("button", { name: ar ? "استبعاد (1)" : "Leave out (1)" })).toBeVisible();
    await expect(confirm).toBeDisabled();

    await scanBarcode(page, "001204");
    await expect(accepted).toHaveValue("3");
    const excess = main.getByRole("listitem").filter({ hasText: ar ? "تتجاوز" : "exceeds" });
    await expect(excess).toContainText("001204");
    await expect(unknown).toBeVisible();
    await page.reload();
    await receive.click();
    await page.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    await expect(accepted).toHaveValue("3");
    await expect(unknown).toContainText("× 1");
    await expect(confirm).toBeDisabled();
    const retry = excess.getByRole("button", { name: ar ? "أعد المحاولة" : "Retry one" });
    await retry.click();
    await expect(excess).toContainText(ar ? "لم تتم الإضافة" : "Still not added");
    await expect(excess).toContainText("× 1");
    await expect(confirm).toBeDisabled();
    await button(ar ? "امسح ثم أدخل الكمية" : "Scan then enter quantity").click();
    await accepted.fill("2");
    await button(ar ? "استلام كل المتبقي" : "Fill outstanding quantities").click();
    await expect(accepted).toHaveValue("3");
    await expect(confirm).toBeDisabled();
    await expect(unknown).toBeVisible();
    await expect(excess).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.POS_EVIDENCE_DIR) {
      await main.getByRole("alert").filter({ hasText: "001204" }).evaluate(node => node.scrollIntoView({ block: "start" }));
      await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/delivery-exceptions-" + locale + ".png", animations: "disabled" });
    }
    await unknown.getByRole("button", { name: ar ? "استبعاد (1)" : "Leave out (1)" }).click();
    await expect(unknown).toHaveCount(0);
    await expect(confirm).toBeDisabled();
    expect((await get(path)).receipts).toHaveLength(0);
    expect((await get("/products/" + product.id + "/stock-balance")).stockQty).toBe(0);

    // A retry still counts a piece even after switching to manual quantity entry.
    await accepted.fill("2");
    await retry.click();
    await expect(accepted).toHaveValue("3");
    await expect(excess).toHaveCount(0);
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(button(ar ? "إرجاع للمورد" : "Return to supplier")).toBeVisible();
    await page.reload();
    await expect(button(ar ? "إرجاع للمورد" : "Return to supplier")).toBeVisible();
    expect(await get(path)).toMatchObject({ status: "received", receipts: [{ items: [{ acceptedQuantity: 3 }] }] });
    expect((await get("/products/" + product.id + "/stock-balance")).stockQty).toBe(3);
  });
}
