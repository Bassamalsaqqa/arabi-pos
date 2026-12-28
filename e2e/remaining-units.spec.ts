import { expect, test, type APIRequestContext, type Locator } from "@playwright/test";
import type { Order, Product } from "../src/types";
import { base, bearer, shop, visit } from "./shop";

async function fixture(request: APIRequestContext) {
  const store = await shop(request, "blank");
  async function api(path: string, data?: object, headers = store.headers) {
    const response = await request.fetch(base + path, {
      method: data ? "POST" : "GET", data, headers: data ? { ...headers, "Idempotency-Key": crypto.randomUUID() } : headers,
    });
    expect(response.ok(), path + " HTTP " + response.status()).toBeTruthy();
    return (await response.json()).data;
  }
  const product = (name: string, nameAr: string, unit: "kg" | "liter", stockQty = 3, barcode?: string, headers = store.headers) =>
    api("/products", { name, nameAr, unit, price: 20, cost: 10, trackStock: true, stockQty, barcode }, headers);
  return { ...store, api, product };
}

async function entry(row: Locator, balance: string) {
  await expect(row).toContainText(balance);
  const unit = balance.split(" ").at(-1)!;
  const input = row.getByRole("textbox", { name: new RegExp(" " + unit + "$") });
  await expect(input).toHaveValue("");
  const selector = row.locator('select:has(option[value="small"])');
  await expect(selector).toBeVisible();
  await expect(selector.locator("option:checked")).toHaveText(unit);
  return input;
}

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  const kg = ar ? "كغ" : "kg";
  const g = ar ? "غ" : "g";
  const liter = ar ? "لتر" : "L";
  const ml = ar ? "مل" : "ml";
  const one = ar ? "١" : "1";
  const viewport = ar ? { width: 360, height: 740 } : { width: 1280, height: 720 };

  test("mixed measured refunds persist the reviewed quantities, cash and stock · " + locale, async ({ page, request }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    const { api, product, session } = await fixture(request);
    const drawer = await api("/cash-sessions", { openingFloat: 100 });
    const cheese = await product("Cheese", "جبنة", "kg");
    const mint = await product("Mint", "نعنع", "kg");
    const milk = await product("Milk", "حليب", "liter");
    const oil = await product("Oil", "زيت", "liter");
    const sale: Order = await api("/orders", { cashSessionId: drawer.id, items: [
      { productId: cheese.id, quantity: 2 }, { productId: mint.id, quantity: 0.15 },
      { productId: milk.id, quantity: 2 }, { productId: oil.id, quantity: 2 },
    ], payments: [{ method: "cash", amount: 123, tenderedAmount: 123, changeAmount: 0 }] });
    const form = page.getByRole("dialog", { name: ar ? /تسجيل مرتجع/ : /Record refund/ });
    const row = (item: Product) => form.getByRole("article").filter({ hasText: ar ? item.nameAr : item.name });
    const review = form.locator('[aria-live="polite"]');
    const open = async () => {
      await visit(page, session.token, "/orders", locale);
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      await page.getByRole("searchbox").fill(sale.receiptNumber);
      await page.locator("main li").filter({ hasText: sale.receiptNumber })
        .getByRole("button", { name: ar ? "إرجاع" : "Return", exact: true }).click();
    };
    const refund = async (total: number, lines: [Product, number, number][]) => {
      await expect(review).toContainText(total.toFixed(2));
      const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/refunds"));
      await form.getByRole("button", { name: ar ? "تأكيد المرتجع" : "Confirm refund" }).click();
      const posted = await response;
      expect(posted.ok()).toBeTruthy();
      await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
      const saved: Order = await api("/orders/" + (await posted.json()).data.id);
      expect(saved).toMatchObject({ refundOfOrderId: sale.id, total: -total, payments: [{ method: "cash", amount: -total }] });
      expect(saved.items).toHaveLength(lines.length);
      const stock: Product[] = await api("/products?active=all");
      for (const [item, quantity, balance] of lines) {
        expect(saved.items.find(line => line.productId === item.id)).toMatchObject({
          quantity: -quantity, unit: item.unit, lineTotal: -quantity * 20, returnDisposition: "restock",
        });
        expect(stock.find(p => p.id === item.id)?.stockQty).toBe(balance);
      }
    };

    await open();
    const available = ar ? "المتاح للإرجاع " : "Refundable ";
    await (await entry(row(cheese), available + "2 " + kg)).fill(one);
    await (await entry(row(mint), available + "150 " + g)).fill(ar ? "٢٥" : "25");
    await (await entry(row(milk), available + "2 " + liter)).fill(one);
    await entry(row(oil), available + "2 " + liter);
    await row(oil).locator('select:has(option[value="small"])').selectOption("small");
    await row(oil).getByRole("textbox", { name: new RegExp(" " + ml + "$") }).fill(ar ? "٨٧٥" : "875");
    for (const [name, amount, credit] of [
      [ar ? "جبنة" : "Cheese", "1 " + kg, "20.00"], [ar ? "نعنع" : "Mint", "25 " + g, "0.50"],
      [ar ? "حليب" : "Milk", "1 " + liter, "20.00"], [ar ? "زيت" : "Oil", "875 " + ml, "17.50"],
    ]) {
      const line = review.getByRole("listitem").filter({ hasText: name });
      await expect(line).toContainText(amount);
      await expect(line).toContainText(credit);
    }
    await expect(review).toBeInViewport();
    expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await refund(58, [[cheese, 1, 2], [mint, 0.025, 2.875], [milk, 1, 2], [oil, 0.875, 1.875]]);
    expect((await api("/cash-sessions/" + drawer.id + "/stats")).expectedCash).toBe(165);

    await open();
    const remaining = await entry(row(oil), available + "1125 " + ml);
    await remaining.fill("1126");
    await expect(form.getByRole("button", { name: ar ? "تأكيد المرتجع" : "Confirm refund" })).toBeDisabled();
    await remaining.fill(ar ? "١١٢٥" : "1125");
    await expect(review).toContainText("1125 " + ml);
    await refund(22.5, [[oil, 1.125, 3]]);
    expect((await api("/cash-sessions/" + drawer.id + "/stats")).expectedCash).toBe(142.5);
    expect(await api("/orders/" + sale.id)).toMatchObject({ refundedAmount: 80.5, status: "partially_refunded" });
  });

  test("one displayed kilogram debits stock and credits the supplier bill · " + locale, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { api, product, session } = await fixture(request);
    const supplier = await api("/suppliers", { name: "Farm" });
    const cheese = await product("Cheese", "جبنة", "kg", 0, "005128");
    const order = await api("/purchase-orders", { supplierId: supplier.id, items: [{ productId: cheese.id, quantity: 2, unitCost: 10 }] });
    const path = "/purchase-orders/" + order.id;
    await api(path + "/send", {});
    await api(path + "/receipts", { createBill: true, supplierInvoiceNumber: "DAIRY", items: [{
      itemId: order.items[0].id, acceptedQuantity: 2, unitCost: 10, backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0,
    }] });
    await visit(page, session.token, "/purchase-orders?purchase=" + order.id, locale);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: ar ? "إرجاع للمورد" : "Return to supplier" }).click();
    const quantity = await entry(main.getByRole("listitem"), (ar ? "متاح للإرجاع " : "Returnable ") + "2 " + kg);
    await quantity.fill(one);
    await main.getByLabel(ar ? "سبب الإرجاع" : "Reason for return").fill("Damaged");
    await expect(main.getByText(ar ? "خصم من المستحق" : "Applied to this bill").locator("..")).toContainText("10.00");
    await main.getByRole("button", { name: ar ? "تأكيد الإرجاع" : "Confirm return" }).click();
    await expect(main).toContainText("Damaged");
    const saved = await api(path);
    expect(saved.returns).toMatchObject([{ items: [{ quantity: 1, amount: 10 }] }]);
    expect(saved.receipts[0].bill).toMatchObject({ totalAmount: 20, creditedAmount: 10, remainingAmount: 10 });
    expect(await api("/products/find-by-code?code=005128")).toMatchObject({ id: cheese.id, stockQty: 1 });
  });

  test("receive one litre and return the rejected litre to the sending branch · " + locale, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { api, product, session, adminHeaders, tenant, login } = await fixture(request);
    const target = await api("/admin/tenants/" + tenant.id + "/stores", { name: "Nablus", nameAr: "نابلس" }, adminHeaders);
    const receiver = await api("/auth/select-store", { storeId: target.id }, bearer((await login()).token));
    const destination = bearer(receiver.token);
    const milk = await product("Milk", "حليب", "liter", 3, "005129");
    const incoming = await product("Milk", "حليب", "liter", 0, "005129", destination);
    const draft = await api("/inventory-transfers", { destinationStoreId: target.id, items: [{ productId: milk.id, quantity: 2 }] });
    const path = "/inventory-transfers/" + draft.id;
    const view = "/inventory-transfers?transfer=" + draft.id;
    await api(path + "/send", { expectedRevision: draft.revision });
    await visit(page, receiver.token, view, locale);
    const main = page.getByRole("main");
    const button = (name: string) => main.getByRole("button", { name, exact: true });
    await button(ar ? "استلام المخزون" : "Receive stock").click();
    const amount = await entry(main.getByRole("listitem"), (ar ? "المتاح للاستلام " : "Available to receive ") + "2 " + liter);
    await amount.fill(one);
    await button(ar ? "تأكيد الاستلام" : "Confirm delivery").click();
    await expect(main).toContainText(ar ? "استلام جزئي" : "Partly received");
    expect((await api(path)).items).toMatchObject([{ receivedQuantity: 1, receivableQuantity: 1, inTransitQuantity: 1 }]);
    const lookup = "/products/find-by-code?code=005129";
    expect(await api(lookup, undefined, destination)).toMatchObject({ id: incoming.id, stockQty: 1 });
    expect(await api(lookup)).toMatchObject({ id: milk.id, stockQty: 1 });

    const decision = async (action: "rejected" | "returned") => {
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: ar ? "مصير الكمية" : "Outcome" }).selectOption(action);
      await (await entry(dialog, "1 " + liter)).fill(one);
      await dialog.getByRole("textbox", { name: ar ? "السبب" : "Reason" }).fill("Wrong product");
      await dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true }).click();
      await expect(dialog).toBeHidden();
    };
    await button(ar ? "تسجيل فرق" : "Record discrepancy").click();
    await decision("rejected");
    expect((await api(path)).items).toMatchObject([{ rejectedQuantity: 1, inTransitQuantity: 1 }]);
    await visit(page, session.token, view, locale);
    await button(ar ? "تسوية المرفوض" : "Resolve rejected stock").click();
    await decision("returned");
    expect((await api(path)).items).toMatchObject([{ receivedQuantity: 1, returnedQuantity: 1, inTransitQuantity: 0 }]);
    expect((await api(lookup)).stockQty).toBe(2);
    expect((await api(lookup, undefined, destination)).stockQty).toBe(1);
  });
}

test("Arabic cashier keeps grams on reconnect and obtains fresh approval after a competing return", async ({ page, request }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { api, product, owner } = await fixture(request);
  const drawer = await api("/cash-sessions", { openingFloat: 100 });
  const cheese = await product("Cheese", "جبنة", "kg", 3, "005130");
  const sale = await api("/orders", { cashSessionId: drawer.id, items: [{ productId: cheese.id, quantity: 2 }],
    payments: [{ method: "cash", amount: 40, tenderedAmount: 40, changeAmount: 0 }] });
  const password = "fixture-user-54321";
  await api("/users", { name: "Noor", username: "cashier", role: "cashier", password });
  await api("/users", { name: "Rana", username: "supervisor", role: "manager", password, pin: "4858" });
  const cashier = await api("/auth/login", { username: "cashier", companyCode: owner.companyCode, password });
  await visit(page, cashier.token, "/orders", "ar");
  await page.getByRole("button", { name: "إرجاع", exact: true }).click();
  const form = page.getByRole("dialog", { name: /تسجيل مرتجع/ });
  const row = form.getByRole("article");
  await row.getByRole("combobox").selectOption("small");
  const grams = row.getByRole("textbox", { name: / غ$/ });
  await grams.fill("٥٠٠");
  const ask = form.getByRole("button", { name: "طلب موافقة المدير" });
  await expect(ask).toBeEnabled();
  const refreshed = page.waitForResponse(r => r.request().method() === "GET" && r.url().endsWith("/orders/" + sale.id));
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  expect((await refreshed).ok()).toBeTruthy();
  await expect(grams).toHaveValue("500");
  await ask.click();
  const approval = page.getByRole("dialog", { name: "موافقة المدير" });
  await expect(approval).toContainText("500 غ");
  const other = { originalOrderId: sale.id, cashSessionId: drawer.id, refundMethod: "original", reasonCode: "changed_mind",
    mode: "refund", lines: [{ orderItemId: sale.items[0].id, disposition: "restock", quantity: 1.25 }] };
  const quote = await api("/orders/refunds/quote", other);
  await api("/orders/refunds", { ...other, quoteId: quote.quoteId });
  const approve = async () => {
    await approval.locator("#approval-pin").fill("٤٨٥٨");
    const response = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/refunds"));
    await approval.getByRole("button", { name: "موافقة لهذا الإجراء" }).click();
    return response;
  };
  const stale = await approve();
  expect(stale.status()).toBe(422);
  expect((await stale.json()).error.fields.quoteId).toBeTruthy();
  await expect(approval).toBeHidden();
  await expect(row).toContainText("المتاح للإرجاع 750 غ");
  await expect(grams).toHaveValue("500");
  await expect(form.getByRole("alert")).toContainText("تغيّر المرتجع");
  await ask.click();
  await expect(approval).toContainText("500 غ");
  const fresh = await approve();
  expect(fresh.ok()).toBeTruthy();
  expect(fresh.request().postDataJSON().quoteId).not.toBe(stale.request().postDataJSON().quoteId);
  expect(fresh.request().headers()["idempotency-key"]).not.toBe(stale.request().headers()["idempotency-key"]);
  await expect(page.locator("[data-receipt]")).toContainText("500 غ");
  expect((await api("/products/find-by-code?code=005130")).stockQty).toBe(2.75);
  expect((await api("/orders/" + sale.id)).refundedAmount).toBe(35);
  expect((await api("/cash-sessions/" + drawer.id + "/stats")).expectedCash).toBe(105);
});
