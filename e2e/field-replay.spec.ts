import { expect, test, type Locator } from "@playwright/test";
import { capture } from "./platform";
import { base, shop, visit } from "./shop";

test("Arabic counter · type 1.05, return the discounted 0.90 sale to stock and close at zero", async ({ page, request }) => {
  const { headers, session } = await shop(request, "blank");
  const api = async (path: string, data?: object) => {
    const response = data
      ? await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data })
      : await request.get(base + path, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const clickForPost = async (button: Locator, path: string) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1" + path)),
      button.click(),
    ]);
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  // Snapshot immediately. A retrying assertion could pass after the toast expires.
  const successToasts = page.locator('[data-sonner-toast][data-type="success"]');
  const expectUnobstructed = async (button: Locator) => {
    expect(await successToasts.count()).toBe(0);
    expect(await button.evaluate(node => {
      const box = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);
  };
  const expectReceipt = async (title: string) => {
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    await expect(dialog).toBeVisible();
    const close = dialog.locator("[data-popup-close]");
    await expect(close).toHaveAccessibleName("إغلاق");
    await expectUnobstructed(close);
    const desktop = page.viewportSize();
    if (desktop) {
      await page.setViewportSize({ width: 360, height: 740 });
      await expectUnobstructed(close);
      await page.setViewportSize(desktop);
    }
  };
  const register = await api("/registers", { name: "الواجهة", code: "FRONT" });
  const sku = "TRANSFER-ACCEPT-001";
  const product = await api("/products", {
    sku, name: "Mineral Water", nameAr: "مياه معدنية", price: 1, cost: 0.4, unit: "piece",
    active: true, trackStock: true, stockQty: 4,
  });
  const stock = () => api("/products/find-by-code?code=" + sku);
  expect(product).toMatchObject({ stockQty: 4, price: 1, cost: 0.4 });

  await visit(page, session.token, "/pos", "ar");
  await page.locator("#opening-float").fill("٠٫٠٠");
  const drawer = await clickForPost(page.getByRole("button", { name: "فتح جلسة صندوق" }), "/cash-sessions");
  expect(drawer.openingFloat).toBe(0);
  await expect(page.getByRole("status").filter({ hasText: "تم فتح الجلسة" })).toHaveAttribute("aria-live", "polite");
  expect(await successToasts.count()).toBe(0);
  const stats = () => api("/cash-sessions/" + drawer.id + "/stats");
  await page.getByRole("button", { name: /^مياه معدنية/ }).click();
  const discount = page.locator(".till-head").getByRole("button", { name: "خصم", exact: true });
  await expectUnobstructed(discount);
  await discount.click();
  await page.locator("#controlled-discount-value").fill("٠٫١٠");
  await page.getByRole("button", { name: "تطبيق الخصم" }).click();
  await expect(page.locator(".till-amounts > div").filter({ hasText: "المطلوب" })).toContainText("0.90");
  const cash = page.locator("#cash-received");
  await cash.click();
  for (const draft of ["1", "1.", "1.0", "1.05"]) {
    await page.keyboard.press(draft.slice(-1));
    await expect(cash).toHaveValue(draft);
  }
  await expect(page.getByTestId("change-due")).toBeVisible();
  await expect(page.getByTestId("change-due")).toHaveText(/\b0\.15\b/);
  await capture(page, "field-change-ar");

  const sale = await clickForPost(page.getByRole("button", { name: "إتمام البيع" }), "/orders");
  expect(sale).toMatchObject({
    registerId: register.id, cashSessionId: drawer.id, subtotal: 1, orderDiscount: { type: "fixed", value: 0.1 }, total: 0.9,
    payments: [{ method: "cash", amount: 0.9, tenderedAmount: 1.05, changeAmount: 0.15 }],
  });
  await expectReceipt("تمّ البيع");
  const paper = page.locator("[data-receipt]");
  const amountFor = (label: string) => paper.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd");
  await expect(paper).toContainText(sale.receiptNumber);
  await expect(paper.locator("tbody td").first()).toContainText("1.00");
  await expect(amountFor("المجموع")).toHaveText(/\b1\.00\b/);
  await expect(amountFor("الإجمالي")).toBeVisible();
  await expect(amountFor("الإجمالي")).toHaveText(/\b0\.90\b/);
  await capture(page, "field-sale-ar");
  expect(await stock()).toMatchObject({ id: product.id, stockQty: 3 });
  expect(await stats()).toMatchObject({ expectedCash: 0.9 });

  await visit(page, session.token, "/orders", "ar");
  await page.getByRole("searchbox").fill(sale.receiptNumber);
  await page.locator("main li").filter({ hasText: sale.receiptNumber }).getByRole("button", { name: "إرجاع", exact: true }).click();
  const form = page.getByRole("dialog", { name: /تسجيل مرتجع/ });
  const quote = await clickForPost(form.getByRole("button", { name: /كلّ المتبقي/ }), "/orders/refunds/quote");
  expect(quote).toMatchObject({ amountCents: 90, lines: [{ quantity: 1, disposition: "restock", amountCents: 90 }] });
  const preview = form.getByText("إجمالي المرتجع", { exact: true }).locator("..").locator("bdi");
  await expect(preview).toBeVisible();
  await expect(preview).toHaveText(/\b0\.90\b/);
  await capture(page, "field-quote-ar");
  const refund = await clickForPost(form.getByRole("button", { name: "تأكيد المرتجع" }), "/orders/refunds");
  expect(refund).toMatchObject({
    refundOfOrderId: sale.id, total: -0.9, items: [{ returnDisposition: "restock", quantity: -1 }],
    payments: [{ method: "cash", amount: -0.9 }],
  });
  await expectReceipt("تم تسجيل المرتجع");
  await expect(paper.getByText("إيصال مرتجع", { exact: true })).toBeVisible();
  await expect(paper).toContainText(refund.receiptNumber);
  await expect(paper).toContainText(sale.receiptNumber);
  await expect(paper.getByRole("columnheader", { name: "صافي المرتجع" })).toBeVisible();
  await expect(paper.locator("tbody")).not.toContainText("1.00");
  await expect(paper.locator("tbody td").last()).toHaveText(/\b0\.90\b/);
  await expect(amountFor("المجموع")).toHaveCount(0);
  await expect(amountFor("إجمالي المرتجع")).toBeVisible();
  await expect(amountFor("إجمالي المرتجع")).toHaveText(/[-−]\D*0\.90\b/);
  await expect(amountFor("نقداً")).toHaveText(/[-−]\D*0\.90\b/);
  await capture(page, "field-refund-ar");
  expect(await stock()).toMatchObject({ id: product.id, stockQty: 4 });
  expect(await stats()).toMatchObject({
    orders: 1, discounts: 0.1, refunds: 1, returns: 0.9, totalSales: 0, cashSales: 0, expectedCash: 0,
    movementCount: 3, payIns: 0, payOuts: 0,
  });

  await visit(page, session.token, "/cash-sessions", "ar");
  const close = { name: "إغلاق الجلسة", exact: true };
  await page.getByRole("button", close).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#closing-amount").fill("٠٫٠٠");
  await expect(dialog).toContainText("الدرج مطابق");
  await dialog.getByRole("button", close).click();
  await expect(paper).toContainText("الدرج مطابق");
  await capture(page, "field-closed-ar");
  expect(await api("/cash-sessions")).toMatchObject([
    { id: drawer.id, status: "closed", openingFloat: 0, expectedCash: 0, closingAmount: 0, difference: 0 },
  ]);
});
