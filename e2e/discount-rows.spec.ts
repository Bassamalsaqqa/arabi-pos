import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { dictionaries } from "../src/i18n/dictionaries";
import type { Order, StockMovement } from "../src/types";
import { capture } from "./platform";
import { base, shop, visit } from "./shop";

async function fixture(request: APIRequestContext, stockQty = 2) {
  const { session, headers, owner } = await shop(request, "blank");
  const api = async (path: string, data?: object) => {
    const response = data
      ? await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data })
      : await request.get(base + path, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await api("/cash-sessions", { openingFloat: 100 });
  const product = await api("/products", { name: "Milk", nameAr: "حليب", price: 10, cost: 4, unit: "piece",
    barcode: "000710", active: true, trackStock: true, stockQty });
  const stock = async () => (await api("/products/find-by-code?code=" + product.barcode)).stockQty;
  const stats = () => api("/cash-sessions/" + drawer.id + "/stats");
  return { session, owner, headers, product, api, stats, stock };
}

async function scan(page: Page, code: string) {
  const input = page.locator(".till-products [data-barcode]");
  await input.fill(code);
  await input.press("Enter");
}

async function discountFirst(page: Page, percentage: boolean) {
  await page.getByTestId("ticket-lines").getByRole("button", { name: /^(Discount Milk|خصم حليب)/ }).click();
  const dialog = page.getByRole("dialog");
  if (percentage) {
    await dialog.locator("#discount-type").click();
    await page.getByRole("option", { name: /Percentage|نسبة مئوية/ }).click();
  }
  await dialog.locator("#controlled-discount-value").fill(percentage ? "50" : "5");
  await dialog.locator("#discount-reason").click();
  await page.getByRole("option", { name: /Damaged item|منتج تالف/ }).click();
  await dialog.getByRole("button", { name: /Apply discount|تطبيق الخصم/ }).click();
  await expect(dialog).toHaveCount(0);
}

for (const locale of ["ar", "en"] as const) {
  test("₪15 damaged and regular scans survive approval, hold, lost split reply, reprint and both returns · " + locale, async ({ page, request }) => {
    test.setTimeout(120_000);
    const { session, owner, api, product, stats, stock } = await fixture(request);
    const t = dictionaries[locale];
    const reason = t["discount.reason.damaged"];
    const staff = { username: "till", password: "till-test-98461" };
    await api("/users", { ...staff, name: "Noor", role: "cashier" });
    await api("/users", { username: "lead", name: "Rana", role: "manager", password: staff.password, pin: "4848" });
    const cashier = await api("/auth/login", { ...staff, companyCode: owner.companyCode });
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(page, cashier.token, "/pos", locale);
    await expect(page.getByRole("button", { name: /^(Milk|حليب) / })).toBeVisible();
    const till = page.getByTestId("ticket-lines").getByRole("article");
    const checkRows = async () => {
      await expect(till).toHaveCount(2);
      await expect(till.first()).toContainText(reason);
      await expect(till.first()).toContainText(t["common.quantity"] + " 1");
      await expect(till.first().locator("bdi.num.font-bold")).toContainText("5.00");
      await expect(till.last()).not.toContainText(reason);
      await expect(till.last().locator("bdi.num.font-bold")).toContainText("10.00");
      await expect(page.locator(".till-amounts")).toContainText("15.00");
    };
    const approve = async () => {
      const auth = page.getByRole("dialog", { name: t["approval.title"] });
      await expect(auth).toContainText(reason);
      await expect(auth).toContainText("15.00");
      await auth.locator("#approval-pin").fill("4848");
      await auth.getByRole("button", { name: t["approval.authorize"] }).click();
      await expect(auth).toHaveCount(0);
    };
    await scan(page, product.barcode);
    await discountFirst(page, true);
    await scan(page, product.barcode);
    await checkRows();
    await capture(page, "damaged-cart-" + locale);
    await page.getByRole("button", { name: t["pos.holdCart"], exact: true }).click();
    const hold = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/held-orders"));
    await approve();
    expect((await hold).status()).toBe(201);
    await expect(till).toHaveCount(0);
    const [held] = await api("/held-orders");
    const items = [
      { productId: product.id, unitPrice: 10, quantity: 1, lineDiscount: 5, discount: { reasonCode: "damaged", value: 50, type: "percentage" } },
      { productId: product.id, unitPrice: 10, quantity: 1, lineDiscount: 0, discount: null },
    ];
    expect(held).toMatchObject({ total: 15, items, discountApprovedByUserId: expect.any(String) });
    expect(await stock()).toBe(2);
    await page.locator(".till-head").getByRole("button", { name: new RegExp(t["pos.resumeHeld"] + ".*1") }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: t["pos.resumeHeld"], exact: true }).click();
    await checkRows();
    await page.getByRole("button", { name: t["pos.otherMethods"] }).click();
    await dialog.locator("#split-amount").fill("6");
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    await dialog.getByRole("button", { name: t["approval.request"] }).click();
    await approve();
    await dialog.getByLabel(t["pos.terminalRef"]).fill("CARD-006");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: new RegExp(t["pos.applyPart"]) }).click();
    await page.locator("#cash-received").fill("9");
    await expect(page.getByTestId("change-due")).toHaveText(/\b0\.00\b/);

    // Let Laravel commit, lose only the reply and block automatic lookup until reload.
    const writes: string[] = [];
    let sale!: Order;
    await page.route("**/api/v1/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      writes.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(201);
      sale = (await response.json()).data;
      return route.abort("failed");
    });
    await page.route("**/orders/checkout-result?*", route => route.abort("failed"));
    await page.locator(".pos-action-primary").click();
    await expect(dialog).toContainText(t["pos.pendingSale"]);
    const pendingKey = await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([key]) => key.endsWith(".pending"))![1]).idempotencyKey);
    expect(pendingKey).toBeTruthy();
    expect(writes).toEqual([pendingKey]);
    expect(sale).toMatchObject({ heldOrderId: held.id, discountApprovedByUserId: held.discountApprovedByUserId,
      subtotal: 20, discount: 5, total: 15, items, payments: expect.arrayContaining([
        expect.objectContaining({ method: "cash", tenderedAmount: 9, changeAmount: 0, amount: 9 }),
        expect.objectContaining({ method: "card", amount: 6, terminalReference: "CARD-006" }),
      ]) });
    await page.unroute("**/orders/checkout-result?*");
    const lookup = page.waitForResponse(r => r.url().includes("/orders/checkout-result?") && r.ok());
    await page.reload();
    expect((await lookup).request().headers()["idempotency-key"]).toBe(pendingKey);
    const paper = page.locator("[data-receipt]");
    await expect(paper).toContainText(sale.receiptNumber);
    await expect(paper).toContainText("15.00");
    expect(await page.evaluate(() => Object.keys(localStorage).some(key => key.endsWith(".pending")))).toBe(false);
    expect(writes).toEqual([pendingKey]);
    expect(await api("/held-orders")).toHaveLength(0);
    expect(await stats()).toMatchObject({ orders: 1, cashSales: 9, cardSales: 6, expectedCash: 109 });
    expect(await stock()).toBe(0);

    await visit(page, session.token, "/orders", locale);
    const receipt = page.locator("main li").filter({ hasText: sale.receiptNumber });
    await receipt.getByRole("button", { name: t["history.reprint"] }).click();
    await expect(paper).toContainText(t["receipt.copy"]);
    await expect(paper).toContainText("15.00");
    const rows = paper.locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText("5.00");
    await expect(rows.last()).not.toContainText("5.00");
    await dialog.getByRole("combobox", { name: t["receipt.reprintReason"] }).click();
    await page.getByRole("option", { name: t["receipt.reprintReason.customer_request"] }).click();
    await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; window.dispatchEvent(new Event("afterprint")); }; });
    const copy = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/" + sale.id + "/reprints"));
    await dialog.getByRole("button", { name: t["receipt.printNow"] }).click();
    expect((await copy).ok()).toBe(true);
    await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
    await dialog.locator("[data-popup-close]").click();
    await expect(dialog).toHaveCount(0);

    for (const [index, total] of [5, 10].entries()) {
      await receipt.getByRole("button", { name: t["history.return"], exact: true }).click();
      const lines = dialog.getByRole("article");
      const damaged = lines.filter({ hasText: reason });
      const regular = lines.filter({ hasNotText: reason });
      await expect(damaged).toContainText("5.00");
      await expect(regular).toContainText("10.00");
      await expect(damaged.getByRole("textbox")).toHaveCount(index === 0 ? 1 : 0);
      if (!index) {
        await capture(page, "damaged-return-" + locale);
        await page.setViewportSize({ width: 360, height: 740 });
        await capture(page, "damaged-return-phone-" + locale);
      }
      const target = index === 0 ? damaged : regular;
      await target.getByRole("button", { name: new RegExp(t["orders.maxReturn"]) }).click();
      const disposition = index === 0 ? "damaged" : "restock";
      if (!index) {
        await target.getByRole("combobox").click();
        await page.getByRole("option", { name: t["orders.return.disposition.damaged"], exact: true }).click();
        await dialog.locator("#reason-code").click();
        await page.getByRole("option", { name: t["orders.return.reason.damaged"], exact: true }).click();
      }
      await expect(target.getByRole("combobox")).toContainText(t[`orders.return.disposition.${disposition}`]);
      await expect(dialog.locator('[aria-live="polite"] dd').first()).toContainText(total.toFixed(2));
      await dialog.getByTestId("review-card-return").click();
      const reference = "REV-" + total;
      await dialog.getByLabel(t["pos.terminalRef"]).fill(reference);
      await dialog.getByRole("checkbox", { name: new RegExp(t["pos.terminalRefunded"]) }).check();
      const result = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/refunds"));
      await dialog.getByRole("button", { name: t["orders.refundDialog.confirm"] }).click();
      const response = await result;
      expect(response.status(), await response.text()).toBe(201);
      const refund: Order = (await response.json()).data;
      expect(refund).toMatchObject({ total: -total, refundOfOrderId: sale.id,
        items: [{ refundOfOrderItemId: sale.items[index].id, quantity: -1, lineTotal: -total, returnDisposition: disposition }],
        payments: expect.arrayContaining([expect.objectContaining({ method: "card", amount: -total * 0.4, terminalReference: reference }),
          expect.objectContaining({ method: "cash", amount: -total * 0.6 })]) });
      await expect(paper).toContainText(refund.receiptNumber);
      await dialog.locator("[data-popup-close]").click();
      await expect(dialog).toHaveCount(0);
      expect(await stock()).toBe(index);
      expect(await api("/orders/" + sale.id)).toMatchObject(index === 0
        ? { status: "partially_refunded", refundedAmount: 5 } : { status: "refunded", refundedAmount: 15 });
      const moves: StockMovement[] = await api("/products/" + product.id + "/stock-movements");
      expect(moves.filter(m => m.reason === "sale")).toMatchObject([0, 1].map(balanceAfter => ({ referenceId: sale.id, delta: -1, balanceAfter })));
      expect(moves.filter(m => m.reason === "return")).toMatchObject(index === 0 ? [] : [{ referenceId: refund.id, delta: 1, balanceAfter: 1 }]);
    }
    expect(await stats()).toMatchObject({ orders: 1, refunds: 2, returns: 15, totalSales: 0, cardSales: 0, cashSales: 0, expectedCash: 100 });
  });
}

test("two ₪10 units take exactly ₪15 cash after a single 50% concession", async ({ page, request }) => {
  const { session, product, stats, stock } = await fixture(request);
  await visit(page, session.token, "/pos");
  await expect(page.getByRole("button", { name: /^Milk / })).toBeVisible();
  await scan(page, product.barcode);
  await discountFirst(page, true);
  await scan(page, product.barcode);
  await expect(page.locator(".till-amounts")).toContainText("15.00");
  await page.locator("#cash-received").fill("15");
  await expect(page.getByTestId("change-due")).toHaveText(/\b0\.00\b/);
  const result = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await page.locator(".pos-action-primary").click();
  const sale: Order = (await (await result).json()).data;
  expect(sale).toMatchObject({ total: 15, discount: 5,
    items: [{ quantity: 1, discountShare: 5 }, { quantity: 1, discountShare: 0 }],
    payments: [{ method: "cash", amount: 15, tenderedAmount: 15, changeAmount: 0 }] });
  await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
  expect(await stock()).toBe(0);
  expect(await stats()).toMatchObject({ orders: 1, cashSales: 15, expectedCash: 115 });
});

test("a fixed concession stays on one unit through taps, shared stock limits and a price change", async ({ page, request }) => {
  const { session, headers, product, stats, stock } = await fixture(request, 3);
  await visit(page, session.token, "/pos");
  const milk = page.getByRole("button", { name: /^Milk / });
  await milk.click();
  await discountFirst(page, false);
  await milk.click();
  await scan(page, product.barcode);
  const lines = page.getByTestId("ticket-lines").getByRole("article");
  await expect(lines).toHaveCount(2);
  await expect(page.locator(".till-amounts")).toContainText("25.00");
  await scan(page, product.barcode);
  await expect(page.getByText("Out of stock", { exact: true }).first()).toBeVisible();
  await expect(page.locator(".till-amounts")).toContainText("25.00");
  const updated = await request.patch(base + "/products/" + product.id, { headers, data: { price: 12 } });
  expect(updated.ok(), await updated.text()).toBe(true);
  await page.reload();
  const review = page.getByRole("alert").filter({ hasText: "A price or availability changed" });
  await expect(review.locator("s")).toHaveCount(2);
  await expect(page.locator("#cash-received")).toBeDisabled();
  expect(await stats()).toMatchObject({ orders: 0 });
  await review.getByRole("button", { name: "Accept current prices" }).click();
  await expect(lines.first()).toContainText("Damaged item");
  await expect(lines.first()).toContainText("7.00");
  await expect(lines.last()).not.toContainText("Damaged item");
  await expect(lines.last()).toContainText("24.00");
  await page.getByRole("button", { name: "Exact amount" }).click();
  const result = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await page.locator(".pos-action-primary").click();
  const sale: Order = (await (await result).json()).data;
  expect(sale).toMatchObject({ total: 31, discount: 5, items: [
    { quantity: 1, unitPrice: 12, discount: { type: "fixed", value: 5, reasonCode: "damaged" } },
    { quantity: 2, unitPrice: 12, discount: null },
  ] });
  expect(await stock()).toBe(0);
});
