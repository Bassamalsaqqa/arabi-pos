import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { capture } from "./platform";

async function fixture(request: APIRequestContext) {
  const { headers, session, owner } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const get = async (path: string) => {
    const response = await request.get(base + path, { headers });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 100 });
  const category = await post("/categories", { name: "Dairy" });
  const product = (price: number, name: string, unit = "piece") => post("/products", {
    name, price, cost: 0.25, unit, productType: "retail_item", modifierGroupIds: [], active: true,
    trackStock: true, lowStockThreshold: 1, categoryId: category.id, stockQty: 400,
  });
  const sell = (id: string, amount: number, extra: object = {}) => post("/orders", {
    items: [{ productId: id, quantity: 1 }], cashSessionId: drawer.id,
    payments: [{ method: "cash", amount, tenderedAmount: amount, changeAmount: 0 }], ...extra,
  });
  const staff = async () => {
    const password = "fixture-user-54321";
    await post("/users", { name: "Noor", username: "cashier", role: "cashier", password });
    await post("/users", { name: "Rana", username: "supervisor", role: "manager", pin: "4858", password });
    return post("/auth/login", { username: "cashier", password, companyCode: owner.companyCode });
  };
  const stats = () => get("/cash-sessions/" + drawer.id + "/stats");
  return { get, post, headers, product, sell, session, staff, stats };
}

async function returnForm(page: Page, receiptNumber: string) {
  await page.getByRole("searchbox").fill(receiptNumber);
  const row = page.locator("main li").filter({ hasText: receiptNumber });
  await row.getByRole("button", { name: /^(إرجاع|Return)$/ }).click();
  return page.getByRole("dialog", { name: /تسجيل مرتجع|Record refund/ });
}

async function approve(page: Page) {
  const manager = page.getByRole("dialog", { name: "موافقة المدير" });
  await manager.locator("#approval-pin").fill("٤٨٥٨");
  await manager.getByRole("button", { name: "موافقة لهذا الإجراء" }).click();
}

test("a direct split void spells out both reversals on the smallest Arabic phone", async ({ page, request }) => {
  const { product, sell, session, stats } = await fixture(request);
  const milk = await product(10, "لبن");
  await sell(milk.id, 10, { payments: [
    { method: "cash", amount: 7, tenderedAmount: 10, changeAmount: 3 },
    { method: "card", amount: 3, terminalConfirmed: true, terminalReference: "POS-0300" },
  ] });
  await page.setViewportSize({ width: 320, height: 568 });
  await visit(page, session.token, "/orders", "ar");
  const cancel = page.getByRole("button", { name: "إلغاء الفاتورة", exact: true });
  await expect(cancel).toBeVisible();
  await capture(page, "void-search-ar");
  await expect(cancel).toContainText("إلغاء");
  await cancel.click();
  const dialog = page.getByRole("dialog");
  for (const item of ["10.00", "7.00", "3.00", "POS-0300"]) await expect(dialog).toContainText(item);
  await capture(page, "split-void-ar");
  await expect(dialog.getByRole("checkbox")).toHaveAccessibleName(/3\.00/);
  await dialog.getByLabel("سبب الإلغاء").fill("إدخال بالخطأ");
  await dialog.getByRole("checkbox").check();
  await capture(page, "split-void-confirm-ar");
  await dialog.getByRole("button", { name: "تأكيد الإلغاء" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stats()).expectedCash).toBe(100);
});

for (const assigned of [true, false]) {
  test("customer identity survives Arabic credit approval and a 58 mm reprint · " + (assigned ? "assigned" : "anonymous"), async ({ page, request }) => {
    const { get, post, product, sell, staff, headers, session, stats } = await fixture(request);
    const { settings, revision } = await get("/store/settings?editor=1");
    settings.receipt.paperWidth = "58mm";
    const configured = await request.patch(base + "/store/settings", { headers, data: { settings, revision } });
    expect(configured.ok()).toBeTruthy();
    const buyer = { name: "آية", phone: "0590000111", paymentTermsDays: 14 };
    const other = await post("/customers", { ...buyer, phone: "0590000222" });
    const correct = await post("/customers", buyer);
    const milk = await product(10, "لبن");
    const sale = await sell(milk.id, 10, assigned ? { customerId: correct.id } : {});
    const login = await staff();
    await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, login.token, "/orders", "ar");
    const form = await returnForm(page, sale.receiptNumber);
    await form.getByRole("button", { name: /كلّ المتبقي/ }).click();
    await form.locator("#return-method").click();
    await page.getByRole("option", { name: "رصيد المتجر" }).click();
    if (!assigned) await form.getByRole("button", { name: /0590000111/ }).click();
    await form.locator("#refund-note").fill("طلبت الزبونة رصيداً");
    const ask = form.getByRole("button", { name: "طلب موافقة المدير" });
    await expect(ask).toBeEnabled();
    await expect(form).toContainText("0111");
    await ask.click();
    const auth = page.getByRole("dialog", { name: "موافقة المدير" });
    await expect(auth).toContainText("آية");
    await expect(auth).toContainText("0111");
    await expect(auth).not.toContainText("0590000111");
    await capture(page, "credit-approval-ar");
    await approve(page);
    const paper = page.locator('[data-receipt="58mm"]');
    await expect(paper).toContainText("0111");
    await expect(paper).toContainText("آية");
    await expect(paper).not.toContainText("0590000111");
    await capture(page, "credit-refund-ar");
    const book = await get("/customers/" + correct.id);
    expect(book.customer.storeCreditBalance).toBe(10);
    expect((await get("/customers/" + other.id)).customer.storeCreditBalance).toBe(0);
    expect((await stats()).expectedCash).toBe(110);
    const refund = await get("/orders/" + book.storeCreditMovements[0].orderId);
    const renamed = await request.patch(base + "/customers/" + correct.id,
      { headers, data: { ...buyer, name: "Renamed", phone: "0590000333" } });
    expect(renamed.ok()).toBeTruthy();
    await visit(page, session.token, "/orders", "ar");
    await page.getByRole("searchbox").fill(refund.receiptNumber);
    await page.locator("main li").filter({ hasText: refund.receiptNumber }).getByRole("button", { name: "إعادة الطباعة" }).click();
    await expect(paper).toContainText("آية");
    await expect(paper).toContainText("0111");
    await expect(paper).not.toContainText("Renamed");
    await capture(page, "credit-reprint-ar");
  });
}

for (const price of [8, 10, 12]) {
  test("exchange shows the full refund due against a replacement already paid · " + price, async ({ request, page }) => {
    const { sell, product, staff, stats, get } = await fixture(request);
    const original = await sell((await product(10, "لبن")).id, 10);
    const replacement = await sell((await product(price, "حليب")).id, price);
    await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, (await staff()).token, "/orders", "ar");
    const form = await returnForm(page, original.receiptNumber);
    await form.getByRole("button", { name: /كلّ المتبقي/ }).click();
    await form.getByRole("checkbox", { name: /استبدال/ }).check();
    await form.getByRole("textbox", { name: "إيصال بيع البديل" }).fill(replacement.receiptNumber);
    await form.getByRole("combobox", { name: "اختر إيصالاً مكتملاً" }).click();
    await page.getByRole("option", { name: new RegExp(replacement.receiptNumber) }).click();
    const ask = form.getByRole("button", { name: "طلب موافقة المدير" });
    await expect(ask).toBeEnabled();
    const review = form.locator('[aria-live="polite"]');
    await expect(review).toContainText("إجمالي المرتجع");
    await expect(review).toContainText("10.00");
    await expect(review).toContainText(price === 10 ? "لا فرق" : "2.00");
    await capture(page, "exchange-" + price + "-ar");
    await ask.click();
    const manager = page.getByRole("dialog", { name: "موافقة المدير" });
    await expect(manager).toContainText(replacement.receiptNumber);
    await expect(manager).toContainText("10.00");
    await approve(page);
    const paper = page.locator("[data-receipt]");
    await expect(paper).toContainText(original.receiptNumber);
    await expect(paper).toContainText(replacement.receiptNumber);
    await expect(paper).toContainText("10.00");
    expect((await stats()).expectedCash).toBe(100 + price);
    expect((await get("/orders/" + original.id)).status).toBe("refunded");
    expect((await get("/orders/" + replacement.id)).status).toBe("completed");
  });
}

test("a cashier finds an older sale and the owner credits exactly three discounted measured returns", async ({ request, page }) => {
  test.setTimeout(180_000);
  const { product, sell, get, staff, session, stats } = await fixture(request);
  const cheese = await product(8, "جبنة", "kg");
  const target = await sell(cheese.id, 1, {
    items: [{ productId: cheese.id, quantity: 0.375 }],
    orderDiscount: { type: "fixed", value: 2, reasonCode: "promotion" },
  });
  const tea = await product(1, "شاي");
  for (let i = 0; i < 251; i++) await sell(tea.id, 1);
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, (await staff()).token, "/orders", "en");
  await expect(page.locator("main li").first()).toBeVisible();
  await expect(page.locator("main li").filter({ hasText: target.receiptNumber })).toHaveCount(0);
  const review = await returnForm(page, target.receiptNumber);
  await review.getByRole("button", { name: /All remaining/ }).click();
  await expect(review.getByRole("button", { name: "Request approval" })).toBeEnabled();
  await expect(review).toContainText("375 g");
  await visit(page, session.token, "/orders", "ar");
  for (const [i, amount] of [0.33, 0.34, 0.33].entries()) {
    const form = await returnForm(page, target.receiptNumber);
    const input = form.getByRole("textbox", { name: /جبنة/ });
    if (i === 2) await form.getByRole("button", { name: /كلّ المتبقي/ }).click();
    else await input.fill("٠٫١٢٥");
    await expect(input).toHaveValue("0.125");
    await expect(form.locator('[aria-live="polite"]')).toContainText(amount.toFixed(2));
    await capture(page, "historic-return-" + i + "-ar");
    const response = page.waitForResponse(r => r.url().endsWith("/orders/refunds") && r.request().method() === "POST");
    await form.getByRole("button", { name: "تأكيد المرتجع" }).click();
    const refund = (await (await response).json()).data;
    expect(refund).toMatchObject({ total: -amount, refundOfOrderId: target.id });
    await expect(page.locator("[data-receipt]")).toContainText(target.receiptNumber);
    await page.locator("[data-popup-close]").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  expect(await get("/orders/" + target.id)).toMatchObject({ status: "refunded", refundedAmount: 1 });
  await expect(page.locator("main li").filter({ hasText: target.receiptNumber }).getByRole("button", { name: "إرجاع" })).toHaveCount(0);
  expect((await stats()).expectedCash).toBe(351);
});
