import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openFixture } from "./fixture";
import { base, shop, visit } from "./shop";
import { capture } from "./platform";

for (const locale of ["ar", "en"] as const) {
  test(`one trading day reconciles across the counter, books, export and printed close · ${locale}`, async ({ page, request, baseURL }) => {
    test.setTimeout(90_000);
    const ar = locale === "ar";
    const { session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object, key = crypto.randomUUID()) => {
      const reply = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": key }, data });
      expect(reply.ok(), await reply.text()).toBeTruthy();
      return (await reply.json()).data;
    };
    const get = async (path: string) => {
      const reply = await request.get(base + path, { headers });
      expect(reply.ok(), await reply.text()).toBeTruthy();
      return (await reply.json()).data;
    };
    const customer = await post("/customers", { name: "رنا", paymentTermsDays: 7 });
    // Opening credit predates today's activity. Only the disposable fixture has this initial balance.
    const db = openFixture(baseURL);
    try {
      const seeded = db.prepare("UPDATE customers SET store_credit_balance = 15 WHERE id = ? AND store_credit_balance = 0").run(customer.id);
      expect(seeded.changes).toBe(1);
    } finally { db.close(); }
    const milk = await post("/products", { name: "Milk", nameAr: "لبن", price: 5, cost: 2, unit: "piece",
      trackStock: true, active: true, stockQty: 100 });
    const drawer = await post("/cash-sessions", { openingFloat: 100 });
    const shift = "/cash-sessions/" + drawer.id;
    const stats = () => get(shift + "/stats");
    const sale = (payment: { method: string; amount: number; [key: string]: unknown }) => post("/orders", {
      cashSessionId: drawer.id, customerId: customer.id, items: [{ productId: milk.id, quantity: payment.amount / 5 }], payments: [payment],
    });
    await sale({ method: "cash", amount: 40, tenderedAmount: 50, changeAmount: 10 });
    const card = await sale({ method: "card", amount: 25, terminalConfirmed: true });
    await sale({ method: "store_credit", amount: 15, customerId: customer.id });
    await sale({ method: "debt", amount: 20, customerId: customer.id });
    expect(await stats()).toMatchObject({ orders: 4, grossSales: 100, totalSales: 100, expectedCash: 140 });
    const account = "/customers/" + customer.id;
    expect((await get(account)).customer).toMatchObject({ totalDebt: 20, storeCreditBalance: 0 });

    await page.setViewportSize({ width: ar ? 390 : 1280, height: 820 });
    await visit(page, session.token, "/orders", locale);
    await page.getByRole("searchbox").fill(card.receiptNumber);
    await page.locator("main li").filter({ hasText: card.receiptNumber }).getByRole("button", { name: /^(إرجاع|Return)$/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByPlaceholder("0", { exact: true }).fill(ar ? "٢" : "2");
    await dialog.getByTestId("review-card-return").click();
    await dialog.getByRole("checkbox", { name: /10\.00/ }).check();
    await dialog.getByRole("button", { name: ar ? "تأكيد المرتجع" : "Confirm refund" }).click();
    await expect(dialog.locator("[data-receipt]")).toContainText(card.receiptNumber);
    expect(await stats()).toMatchObject({ totalSales: 90, cardSales: 15, expectedCash: 140 });

    const collection = { method: "cash", amount: 20, cashSessionId: drawer.id };
    const key = crypto.randomUUID();
    const paid = await post(account + "/payments", collection, key);
    expect((await post(account + "/payments", collection, key)).id).toBe(paid.id);
    await post("/expenses", { cashSessionId: drawer.id, amount: 7, paymentMethod: "cash", category: "كهرباء" });
    const vendor = await post("/suppliers", { name: "الألبان" });
    const bill = await post("/supplier-bills", { supplierId: vendor.id, invoiceNumber: "D-01", totalAmount: 20 });
    await post("/supplier-bills/" + bill.id + "/payments", { cashSessionId: drawer.id, amount: 10, method: "cash" });
    await post(shift + "/events", { type: "safe_drop", amount: 8, reasonCode: "safe" });
    expect(await stats()).toMatchObject({ orders: 4, refunds: 1, totalSales: 90, expectedCash: 135, cashSales: 40,
      cardSales: 15, storeCreditSales: 15, debtSales: 20, expenses: 7, collections: 20, supplierPayments: 10, safeDrops: 8 });
    const figures = await get("/reports/range");
    expect(figures.summary).toMatchObject({ grossSales: 100, netSales: 90, orderCount: 4, averageOrderValue: 25, refundAmount: 10,
      refundCount: 1, cashReceived: 40, creditRedeemed: 15, cashCollected: 20, supplierPayments: 10, expenseAmount: 7 });
    expect(figures.current).toMatchObject({ outstandingBills: 10, customerDebt: 0 });
    const settingsPath = "/store/settings?editor=1";
    const { settings, revision } = await get(settingsPath);
    settings.operations.ownerQuestions = true;
    const optIn = await request.patch(base + settingsPath, { headers, data: { settings, revision } });
    expect(optIn.ok(), await optIn.text()).toBeTruthy();
    const ask = (question: string) => post("/reports/questions", { question, locale });
    const drawerQuestion = ar ? "كم لازم يكون بالدرج؟" : "Expected cash";
    const salesQuestion = ar ? "صافي المبيعات اليوم" : "Net sales today?";
    const expected = await ask(drawerQuestion);
    expect(expected).toMatchObject({ storeId: drawer.storeId, intent: "drawer_expected", period: "current_shift",
      outcome: "answer", complete: true, unit: "minor", value: 13500 });
    for (const path of ["/", "/reports"]) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: ar ? /صافي المبيعات/ : /Net sales/ }).first()).toContainText("90.00");
      await expect(page.getByRole("button", { name: ar ? /المقبوض نقداً/ : /Cash received/ }).first()).toContainText("40.00");
      await expect(page.getByRole("button", { name: ar ? /المتوقع في الدرج/ : /Expected in drawer/ }).first()).toContainText("135.00");
    }
    await page.getByRole("button", { name: ar ? "تصدير" : "Export", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: ar ? "ملخص المبيعات" : "Sales summary" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    for (const row of ["netSales,90.00,", "cashCollected,20.00,", "supplierPayments,10.00,", "expenseAmount,7.00,", "store_credit,15.00"]) expect(csv).toContain(row);

    await page.goto("/cash-sessions");
    const close = ar ? "إغلاق الجلسة" : "Close session";
    await page.getByRole("button", { name: close, exact: true }).click();
    await dialog.locator("#closing-amount").fill(ar ? "١٣٤٫٥٠" : "134.50");
    await expect(dialog.getByRole("status")).toContainText("0.50");
    const reason = ar ? "عجز بعد إعادة العد" : "Short after recount";
    await dialog.locator("#variance-reason").fill(reason);
    await dialog.getByRole("button", { name: close, exact: true }).click();
    const paper = dialog.locator("[data-receipt]");
    await expect(paper).toContainText(reason);
    await capture(page, "close-mixed-" + locale);
    await page.emulateMedia({ media: "print" });
    await expect(paper).toBeVisible();
    for (const amount of ["135.00", "134.50", "0.50", "90.00", "40.00", "15.00", "20.00", "10.00", "8.00", "7.00"]) {
      await expect(paper).toContainText(amount);
    }
    expect((await get("/cash-sessions"))[0]).toMatchObject({ id: drawer.id, status: "closed", difference: -0.5 });
    const closed = await get(shift + "/report");
    expect(closed.session).toMatchObject({ id: drawer.id, storeId: drawer.storeId, status: "closed", closingAmount: 134.5,
      expectedCash: expected.value / 100, difference: -0.5, varianceReason: reason });
    expect(closed.stats).toMatchObject({ orders: 4, refunds: 1, totalSales: 90, cashSales: 40, expectedCash: 135 });
    const net = await ask(salesQuestion);
    expect(net).toMatchObject({ storeId: drawer.storeId, intent: "sales_net", period: "today", outcome: "answer",
      complete: true, unit: "minor", value: closed.stats.totalSales * 100 });
    expect((await get("/reports/daily?date=" + net.range.from)).summary.netSales).toBe(closed.stats.totalSales);
    expect(await ask(drawerQuestion)).toMatchObject({ outcome: "unavailable", complete: false, value: null });
    const second = await post("/cash-sessions", { openingFloat: 0 });
    const next = "/cash-sessions/" + second.id;
    const verified = await get(next + "/stats");
    expect(verified.expectedCash).toBe(0);
    expect(await ask(drawerQuestion)).toMatchObject({ storeId: drawer.storeId, intent: "drawer_expected", outcome: "answer", value: 0 });
    const body = { review: verified.review, closingAmount: 0 };
    const retry = crypto.randomUUID();
    for (let i = 0; i < 2; ++i) expect(await post(next + "/close", body, retry)).toMatchObject({ difference: 0, status: "closed" });
    expect(await get("/cash-sessions")).toHaveLength(2);
  });
}
