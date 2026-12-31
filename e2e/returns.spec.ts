import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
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
  const product = (price: number, name: string, unit = "piece", cost: number | null = 0.25) => post("/products", {
    name, price, cost, unit, productType: "retail_item", modifierGroupIds: [], active: true,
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
  await dialog.getByLabel("سبب الإلغاء").fill("إدخال بالخطأ");
  await dialog.getByTestId("review-card-return").click();
  await expect(dialog.getByRole("checkbox")).toHaveAccessibleName(/3\.00/);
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
    else await input.fill("١٢٥");
    await expect(input).toHaveValue("125");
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

for (const locale of ["ar", "en"] as const) {
  test(`cart and return controls identify two sizes of the same product · ${locale}`, async ({ page, request }) => {
    const { post, session } = await fixture(request);
    const ar = locale === "ar";
    const group = await post("/modifier-groups", { name: "Size", nameAr: "الحجم", selectionType: "single", required: true,
      minSelect: 1, maxSelect: 1, options: [{ name: "Small", nameAr: "صغير", priceDelta: 0 }, { name: "Large", nameAr: "كبير", priceDelta: 2 }] });
    await post("/products", { name: "Milk", nameAr: "حليب", price: 3, unit: "piece", active: true, modifierGroupIds: [group.id] });
    await visit(page, session.token, "/pos", locale);
    const sizes = ar ? ["صغير", "كبير"] : ["Small", "Large"];
    const dialog = page.getByRole("dialog");
    for (const size of sizes) {
      await page.getByRole("button", { name: /^(Milk|حليب) / }).click();
      await dialog.getByRole("button", { name: size }).click();
      await dialog.getByRole("button", { name: /Add to ticket|إضافة للفاتورة/ }).click();
    }
    const actions = ar ? ["إنقاص الكمية", "تعديل الكمية", "زيادة الكمية", "حذف", "خصم"]
      : ["Decrease quantity", "Edit quantity", "Increase quantity", "Delete", "Discount"];
    for (const size of sizes) {
      const control = (action: string) => page.getByRole("button", { name: `${action} ${ar ? "حليب" : "Milk"} · ${size}` });
      const [decrease, edit, increase, remove, discount] = actions.map(control);
      for (const button of [edit, increase, remove, discount]) await expect(button).toBeEnabled();
      await expect(remove).toHaveCount(1);
      await expect(decrease).toBeDisabled();
      await increase.click();
      await expect(decrease).toBeEnabled();
      await decrease.click();
      await expect(decrease).toBeDisabled();
    }
    await page.getByRole("button", { name: ar ? /تعديل الكمية.*كبير/ : /Edit quantity.*Large/ }).click();
    await expect(dialog.getByRole("textbox", { name: sizes[1] })).toHaveValue("1");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /بالضبط|Exact amount/ }).click();
    const sale = page.waitForResponse(r => r.url().endsWith("/orders") && r.request().method() === "POST");
    await page.locator(".pos-action-primary").click();
    const { receiptNumber } = (await (await sale).json()).data;
    await expect(page.locator("[data-receipt]")).toContainText(receiptNumber);
    await page.goto("/orders");
    const form = await returnForm(page, receiptNumber);
    for (const size of sizes) {
      const name = ar ? `حليب · ${size}` : `Milk · ${size}`;
      await form.getByRole("button", { name: (ar ? "كلّ المتبقي · " : "All remaining · ") + name }).click();
      await expect(form.getByRole("textbox", { name })).toHaveValue("1");
      await expect(form.getByRole("combobox", { name })).toBeVisible();
    }
  });
}

for (const locale of ["ar", "en"] as const) for (const destination of ["cash", "store_credit"] as const) {
  test(`return a partly collected debt via ${destination} · ${locale}`, async ({ page, request }) => {
    const { get, post, product, sell, session, stats } = await fixture(request);
    const arabic = locale === "ar";
    const cash = destination === "cash";
    const buyer = await post("/customers", { name: "رنا", paymentTermsDays: 14 });
    const milk = await product(20, "لبن");
    const sale = await sell(milk.id, 20, {
      customerId: buyer.id, payments: [{ method: "debt", amount: 20, customerId: buyer.id }],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, session.token, "/customer-debts?customer=" + buyer.id, locale);
    await page.getByRole("button", { name: arabic ? "تسجيل سداد" : "Record payment", exact: true }).click();
    const payment = page.getByRole("dialog");
    await payment.locator("#account-amount").fill(arabic ? "٨٫٠٠" : "8.00");
    await expect(payment).toContainText("12.00");
    await payment.getByRole("button", { name: arabic ? "تأكيد" : "Confirm", exact: true }).click();
    await expect(payment.locator("[data-receipt]")).toContainText("CP-");
    expect((await stats()).expectedCash).toBe(108);
    await page.goto("/orders");
    const form = await returnForm(page, sale.receiptNumber);
    await form.getByRole("button", { name: /كلّ المتبقي|All remaining/ }).click();
    const submit = form.getByRole("button", { name: arabic ? "تأكيد المرتجع" : "Confirm refund" });
    await expect(form.getByRole("alert")).toContainText(arabic ? "للجزء المدفوع" : "Part of the debt was paid");
    await expect(submit).toBeDisabled();
    await form.locator("#return-method").click();
    await page.getByRole("option", { name: cash ? (arabic ? "نقداً" : "Cash") : (arabic ? "رصيد المتجر" : "Store credit"), exact: true }).click();
    await expect(form.getByRole("alert")).toContainText(arabic ? "اشرح سبب" : "Explain why");
    await expect(submit).toBeDisabled();
    const reason = arabic ? "اختيار الزبون للجزء المدفوع" : "Customer choice for the paid portion";
    await form.locator("#refund-note").fill(reason);
    await expect(submit).toBeEnabled();
    await expect(form.locator("[aria-live=polite]").last()).toContainText("12.00");
    await expect(form.locator("[aria-live=polite]").last()).toContainText("8.00");
    const summary = form.locator("[aria-live=polite]").last();
    const amount = (label: string) => summary.getByText(label, { exact: true }).locator("..").locator("bdi");
    const paid = amount(cash ? (arabic ? "نقداً للزبون" : "Cash refund") : (arabic ? "إلى رصيد المتجر" : "Store credit"));
    const debt = amount(arabic ? "تخفيض الدَّين" : "Debt reduction");
    await expect(amount(arabic ? "إجمالي المرتجع" : "Refund total")).toContainText("20.00");
    await expect(paid).toContainText("8.00");
    await expect(debt).toContainText("12.00");
    await capture(page, "part-paid-" + destination + "-" + locale);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const part of [paid, debt, submit]) await expect(part).toBeInViewport({ ratio: 1 });
    await capture(page, "part-paid-small-" + destination + "-" + locale);
    await form.locator("#refund-note").fill("");
    await expect(submit).toBeDisabled();
    await expect(paid).toHaveCount(0);
    await expect(debt).toHaveCount(0);
    await form.locator("#refund-note").fill(reason);
    await expect(submit).toBeEnabled();
    const response = page.waitForResponse(r => r.url().endsWith("/orders/refunds") && r.request().method() === "POST");
    await submit.click();
    const refund = (await (await response).json()).data;
    expect(refund).toMatchObject({ total: -20, refundOfOrderId: sale.id });
    expect(refund.payments).toHaveLength(2);
    expect(refund.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: "debt", amount: -12 }),
      expect.objectContaining({ method: destination, amount: -8 }),
    ]));
    await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
    const ledger = await get("/customers/" + buyer.id);
    expect(ledger.customer).toMatchObject({ totalDebt: 0, storeCreditBalance: cash ? 0 : 8 });
    expect(ledger.movements).toHaveLength(3);
    const stock = await get("/products?active=all");
    expect(stock.find((row: { id: string }) => row.id === milk.id)?.stockQty).toBe(400);
    expect((await stats()).expectedCash).toBe(cash ? 100 : 108);
  });
}

for (const locale of ["ar", "en"] as const) for (const kind of ["restock", "damaged", "unknown cost"] as const) {
  test(`stock and report after a ${kind} return · ${locale}`, async ({ page, request }) => {
    const { product, sell, session, get, stats } = await fixture(request);
    const arabic = locale === "ar";
    const restock = kind === "restock";
    const missing = kind === "unknown cost";
    const item = await product(1, arabic ? "لبن" : "Milk", "piece", missing ? null : 0.40);
    const sale = await sell(item.id, 1);
    await page.setViewportSize({ width: arabic ? 360 : 1024, height: 740 });
    await visit(page, session.token, "/orders", locale);
    const form = await returnForm(page, sale.receiptNumber);
    await form.getByRole("button", { name: /كلّ المتبقي|All remaining/ }).click();
    if (!restock) {
      await form.getByRole("combobox", { name: /حالة الصنف|Item disposition/ }).click();
      await page.getByRole("option", { name: arabic ? "تالف" : "Damaged", exact: true }).click();
    }
    await form.getByRole("button", { name: arabic ? "تأكيد المرتجع" : "Confirm refund" }).click();
    await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: new RegExp(sale.receiptNumber) })).toBeFocused();
    const products = await get("/products?active=all");
    expect(products.find((row: { id: string }) => row.id === item.id)?.stockQty).toBe(restock ? 400 : 399);
    expect(await stats()).toMatchObject({ totalSales: 0, expectedCash: 100, orders: 1, refunds: 1 });
    const report = await get("/reports/range");
    expect(report.summary).toMatchObject({ grossSales: 1, refundAmount: 1, netSales: 0, grossMargin: missing ? null : restock ? 0 : -0.40 });
    await page.goto("/reports");
    await expect(page.getByRole("button", { name: /صافي المبيعات|Net sales/ }).first()).toContainText("0.00");
    const margin = page.getByRole("listitem").filter({ has: page.getByText(arabic ? "مجمل الربح التقديري" : "Estimated gross profit", { exact: true }) });
    if (missing) {
      await expect(page.getByRole("main")).toContainText(arabic ? "لا يمكن تقدير الربح" : "Profit unavailable");
      await expect(margin).toHaveCount(0);
    } else {
      await expect(margin).toContainText(restock ? "0.00" : /[-−].*0\.40/);
    }
  });
}

async function checkReceipt(page: Page, sale: string, refund: string, amount: string) {
  const receipt = page.locator("[data-receipt]");
  await expect(receipt).toContainText(sale);
  await expect(receipt).toContainText(refund);
  for (const label of [/^نقداً$|^Cash$/, /^إجمالي المرتجع$|^Refund total$/]) {
    const value = receipt.locator("dl > div").filter({ has: page.locator("dt", { hasText: label }) }).locator("dd");
    await expect(value).toContainText(/[-−]/);
    await expect(value).toContainText(amount);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: new RegExp(sale) })).toBeFocused();
}

for (const locale of ["en", "ar"] as const) {
  test(`phone refund at 200% keeps Enter safe, cancels, then completes once · ${locale}`, async ({ page, request }) => {
    const { product, sell, session, stats, get } = await fixture(request);
    const ar = locale === "ar";
    const item = await product(90, ar ? "عبوة عائلية كبيرة من الحليب الطازج كامل الدسم" : "Family pack of fresh whole milk with a long product name");
    const sale = await sell(item.id, 90);
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/orders", locale);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const writes: Request[] = [];
    page.on("request", r => {
      if (r.method() === "POST" && r.url().endsWith("/orders/refunds")) writes.push(r);
    });
    const form = await returnForm(page, sale.receiptNumber);
    const all = form.getByRole("button", { name: /كلّ المتبقي|All remaining/ });
    const disposition = form.getByRole("combobox", { name: /حالة الصنف|Item disposition/ });
    const damaged = ar ? "تالف" : "Damaged";
    const selectDamaged = async () => {
      await all.click();
      await disposition.click();
      await page.getByRole("option", { name: damaged, exact: true }).click();
      await expect(disposition).toContainText(damaged);
    };
    await selectDamaged();
    const destination = form.locator("#return-method");
    await expect(destination).toContainText(ar ? "طرق الدفع الأصلية" : "Original payments");
    const note = form.locator("#refund-note");
    const submit = form.getByRole("button", { name: /تأكيد المرتجع|Confirm refund/ });
    const cancel = form.getByRole("button", { name: /^(Cancel|إلغاء)$/ });
    await note.fill(ar ? "عبوة تالفة" : "Damaged packaging");
    await expect(submit).toBeEnabled();
    await note.press("End");
    await page.keyboard.press("Enter");
    await expect(note).toBeFocused();
    await expect(note).toHaveValue(/\n$/);
    await expect(submit).toBeEnabled();
    const payout = form.locator("dl > div").filter({ hasText: ar ? "نقداً للزبون" : "Cash refund" });
    await expect(payout.locator("dd")).toContainText("90.00");
    for (const target of [all, disposition, destination, note, cancel, submit]) {
      await target.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect(target).toBeInViewport({ ratio: 1 });
      const box = (await target.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await cancel.click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(إرجاع|Return)$/ })).toBeFocused();
    expect(writes).toEqual([]);
    expect(await stats()).toMatchObject({ orders: 1, refunds: 0, expectedCash: 190 });

    await page.keyboard.press("Enter");
    await selectDamaged();
    await expect(destination).toContainText(ar ? "طرق الدفع الأصلية" : "Original payments");
    await expect(payout.locator("dd")).toContainText("90.00");
    const posted = page.waitForResponse(r => r.url().endsWith("/orders/refunds") && r.request().method() === "POST");
    await submit.dblclick();
    const refund = (await (await posted).json()).data;
    await checkReceipt(page, sale.receiptNumber, refund.receiptNumber, "90.00");
    const original = page.locator("main li").filter({ hasText: sale.receiptNumber });
    await expect(original).toContainText(ar ? "مرتجع كامل" : "Refunded");
    await expect(original.getByRole("button", { name: /^(إرجاع|Return)$/ })).toHaveCount(0);
    // A rapid second click can race the disabled state. Only one refund may be created.
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.length).toBeLessThanOrEqual(2);
    const key = writes[0].headers()["idempotency-key"];
    expect(key).toBeTruthy();
    const statuses = [];
    for (const write of writes) {
      expect(write.headers()["idempotency-key"]).toBe(key);
      expect(write.postDataJSON()).toMatchObject({ refundMethod: "original" });
      const response = await write.response();
      expect((await response!.json()).data.id).toBe(refund.id);
      statuses.push(response!.status());
    }
    expect(statuses.sort()).toEqual(writes.length === 1 ? [201] : [200, 201]);
    expect(await get("/orders/" + refund.id)).toMatchObject({
      refundOfOrderId: sale.id, total: -90, payments: [{ method: "cash", amount: -90 }],
      items: [{ productId: item.id, quantity: -1, returnDisposition: "damaged" }],
    });
    expect(await get("/orders/" + sale.id)).toMatchObject({ status: "refunded", refundedAmount: 90 });
    expect(await stats()).toMatchObject({ orders: 1, refunds: 1, totalSales: 0, expectedCash: 100 });
    expect(await get("/products?active=all")).toContainEqual(expect.objectContaining({ id: item.id, stockQty: 399 }));
  });

  test(`phone refund at 200% recovers a discounted partial return after a lost response · ${locale}`, async ({ page, request }) => {
    const { product, sell, session, stats, get } = await fixture(request);
    const ar = locale === "ar";
    const item = await product(10, ar ? "حليب" : "Milk");
    const sale = await sell(item.id, 17, {
      items: [{ productId: item.id, quantity: 2 }],
      orderDiscount: { type: "fixed", value: 3, reasonCode: "promotion" },
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/orders", locale);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    const form = await returnForm(page, sale.receiptNumber);
    await form.getByRole("article").getByRole("textbox").fill(ar ? "١" : "1");
    await expect(form.getByRole("combobox", { name: /حالة الصنف|Item disposition/ })).toContainText(ar ? "إعادة للمخزون" : "Return to stock");
    await expect(form.locator("#return-method")).toContainText(ar ? "طرق الدفع الأصلية" : "Original payments");
    await expect(form.locator("dl > div").filter({ hasText: ar ? "نقداً للزبون" : "Cash refund" }).locator("dd")).toContainText("8.50");

    const writes: Request[] = [];
    let committed: { id: string; receiptNumber: string };
    await page.route("**/orders/refunds", async route => {
      writes.push(route.request());
      if (writes.length > 1) return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      committed = (await response.json()).data;
      await route.abort("failed");
    });
    await form.getByRole("button", { name: /تأكيد المرتجع|Confirm refund/ }).click();
    const recovery = page.getByRole("dialog");
    await expect(recovery).toContainText(ar ? "لا تدفع أي مبلغ" : "Wait for confirmation before paying out");
    await expect(recovery).toContainText(sale.receiptNumber);
    await expect(recovery).toContainText("8.50");
    expect(writes).toHaveLength(1);
    expect(await stats()).toMatchObject({ refunds: 1, expectedCash: 108.5 });
    await recovery.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" }).click();
    await checkReceipt(page, sale.receiptNumber, committed!.receiptNumber, "8.50");
    expect(writes).toHaveLength(2);
    const key = writes[0].headers()["idempotency-key"];
    expect(key).toBeTruthy();
    expect(writes[1].headers()["idempotency-key"]).toBe(key);
    expect(writes[1].postDataJSON()).toEqual(writes[0].postDataJSON());
    expect(await get("/orders/" + committed!.id)).toMatchObject({
      refundOfOrderId: sale.id, total: -8.5, payments: [{ method: "cash", amount: -8.5 }],
      items: [{ productId: item.id, quantity: -1, returnDisposition: "restock" }],
    });
    expect(await get("/orders/" + sale.id)).toMatchObject({ status: "partially_refunded", refundedAmount: 8.5 });
    expect(await stats()).toMatchObject({ orders: 1, refunds: 1, totalSales: 8.5, expectedCash: 108.5 });
    expect(await get("/products?active=all")).toContainEqual(expect.objectContaining({ id: item.id, stockQty: 399 }));
    const original = page.locator("main li").filter({ hasText: sale.receiptNumber });
    await expect(original).toContainText(ar ? "مرتجع جزئي" : "Partially refunded");
    await expect(original.getByRole("button", { name: /^(إرجاع|Return)$/ })).toBeEnabled();
  });
}
