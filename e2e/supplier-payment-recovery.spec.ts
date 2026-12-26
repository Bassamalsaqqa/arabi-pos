import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) for (const source of ["bills", "purchase"]) {
  test(`supplier payment survives a lost reply, dismissal, shift change and rejection · ${source} · ${locale}`, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object) => {
      const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(result.ok()).toBe(true);
      return (await result.json()).data;
    };
    const get = async (path: string) => {
      const result = await request.get(base + path, { headers });
      expect(result.ok()).toBe(true);
      return (await result.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 100 });
    const supplier = await post("/suppliers", { name: "Nablus" });
    const product = await post("/products", { name: "Coffee", unit: "piece", price: 7, trackStock: true, stockQty: 0 });
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: 8, unitCost: 5 }] });
    const path = "/purchase-orders/" + order.id;
    await post(path + "/send", { expectedRevision: order.revision });
    const received = await post(path + "/receipts", { createBill: true, supplierInvoiceNumber: "NB-01", items: [{
      itemId: order.items[0].id, acceptedQuantity: 8, unitCost: 5, backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0,
    }] });
    const [bill] = await get("/supplier-bills");
    const payments = "/supplier-bills/" + bill.id + "/payments";
    const purchase = "/purchase-orders?purchase=" + order.id;
    await visit(page, session.token, purchase, locale);

    // Lose only a real commit. Compare the request in memory without printing keys or payloads.
    let drop = true;
    let original: { key: string | null; body: string | null } | undefined;
    const statuses: number[] = [];
    const expectedBalances: number[] = [];
    await page.route("**" + payments, async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const key = await req.headerValue("idempotency-key");
      const body = req.postData();
      expectedBalances.push(req.postDataJSON().expectedRemainingAmount);
      const response = await route.fetch();
      statuses.push(response.status());
      if (drop) {
        expect(response.status()).toBe(201);
        expect(!!key).toBe(true);
        original = { key, body };
        drop = false;
        return route.abort("failed");
      }
      if (original) {
        expect(key === original.key && body === original.body).toBe(true);
        expect(response.status()).toBe(200);
        original = undefined;
      }
      await route.fulfill({ response });
    });

    const dialog = page.getByRole("dialog");
    const main = page.getByRole("main");
    const open = main.getByRole("button", { name: ar ? "تسديد دفعة" : "Record payment", exact: true });
    const resume = main.getByRole("button", { name: ar ? "مراجعة الدفعة" : "Review payment", exact: true });
    const amount = dialog.locator("#bill-payment");
    const note = dialog.getByLabel(ar ? /ملاحظة/ : /Note/);
    const transfer = dialog.getByRole("button", { name: ar ? "حوالة" : "Transfer" });
    const confirm = dialog.getByRole("button", { name: ar ? "تأكيد" : "Confirm", exact: true });
    const retry = dialog.getByRole("button", { name: ar ? "إعادة إرسال الدفعة" : "Retry payment", exact: true });
    await open.click();
    await amount.fill(ar ? "١٠" : "10");
    await note.fill("first");
    await confirm.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(note).toBeDisabled();
    await expect(amount).toBeDisabled();
    await expect(transfer).toBeDisabled();
    await page.keyboard.press("Escape");
    await resume.click();
    await expect(note).toHaveValue("first");
    await page.keyboard.press("Escape");
    const shift = "/cash-sessions/" + drawer.id;
    const { review } = await get(shift + "/stats");
    await post(shift + "/close", { review, closingAmount: 90 });
    const next = await post("/cash-sessions", { openingFloat: 200 });
    await page.goto("/supplier-bills");
    await main.getByRole("button", { name: /^Nablus/ }).click();
    await resume.click();
    await expect(note).toHaveValue("first");
    await expect(note).toBeDisabled();
    await expect(amount).toHaveValue("10.00");
    await retry.click();
    await expect(dialog).toBeHidden();
    expect(await get("/supplier-bills")).toMatchObject([{ remainingAmount: 30, paidAmount: 10, payments: [{ amount: 10, note: "first" }] }]);
    expect(await get("/cash-sessions/" + next.id + "/stats")).toMatchObject({ expectedCash: 200 });

    // A credit changes the preview while the draft still fits the outstanding balance.
    if (source === "purchase") await page.goto(purchase);
    await open.click();
    const full = dialog.getByRole("button", { name: ar ? "كامل المبلغ" : "Full amount", exact: true });
    const due = dialog.getByText(ar ? /^المتبقي(?! بعد)/ : /^Remaining/).locator("bdi");
    const after = dialog.getByText(ar ? /^المتبقي بعد الدفعة/ : /^Balance after payment/).locator("bdi");
    await expect(due).toContainText("30.00");
    await expect(note).toHaveValue("");
    await transfer.click();
    await amount.fill(ar ? "١٠" : "10");
    await note.fill("last");
    await post(path + "/returns", { reason: "Quality", expectedAmount: 5, expectedRemainingAmount: 30, items: [{
      itemId: order.items[0].id, receiptItemId: received.receipts[0].items[0].id, quantity: 1,
    }] });
    await expect(after).toContainText("20.00");
    const rejected = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(payments));
    await confirm.click();
    const response = await rejected;
    expect(response.status()).toBe(422);
    expect((await response.json()).error.fields).toHaveProperty("amount");
    await expect(due).toContainText("25.00");
    await expect(after).toContainText("15.00");
    await expect(dialog.getByRole("alert")).toContainText(ar ? "تغيّر الرصيد" : "The balance changed");
    await expect(amount).toHaveValue("10");
    await expect(amount).toBeEditable();
    await expect(amount).toHaveAttribute("aria-invalid", "false");
    await expect(note).toHaveValue("last");
    await expect(transfer).toHaveAttribute("aria-pressed", "true");
    expect(await get("/supplier-bills")).toMatchObject([{ remainingAmount: 25, paidAmount: 10, creditedAmount: 5 }]);
    expect(statuses).toEqual([201, 200, 422]);

    // A second concurrent change makes the full draft an overpayment.
    await amount.fill(ar ? "٢٥" : "25");
    await post(payments, { method: "transfer", amount: 5, expectedRemainingAmount: 25 });
    if (source === "purchase") {
      // Fail the first balance read after rejection. The cached amount must stay unusable.
      await page.route(url => url.pathname.endsWith("/supplier-bills/" + bill.id + "/balance"), route =>
        route.fulfill({ status: 503, json: { error: { code: "unavailable" } } }), { times: 1 });
    }
    await confirm.click();
    if (source === "purchase") {
      const reload = dialog.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again", exact: true });
      await expect(reload).toBeVisible();
      await expect(full).toBeDisabled();
      await expect(confirm).toBeDisabled();
      await expect(due).toHaveCount(0);
      await reload.click();
    }
    await expect(due).toContainText("20.00");
    await expect(amount).toHaveValue("25");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByText(ar ? "المبلغ أكبر من المتبقي." : "Amount exceeds the outstanding balance.")).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(note).toBeEditable();
    await expect(note).toHaveValue("last");
    await expect(transfer).toHaveAttribute("aria-pressed", "true");
    await full.click();
    await expect(amount).toHaveValue("20.00");
    await expect(amount).toHaveAttribute("aria-invalid", "false");
    await expect(after).toHaveText(/(?:^|\D)0\.00(?:\D|$)/);
    expect(statuses).toEqual([201, 200, 422, 422]);
    await expect(confirm).toBeEnabled();
    drop = true;
    // Two clicks in one turn must reserve only one write, even before React disables the button.
    await confirm.evaluate(button => {
      const submit = button as HTMLButtonElement;
      submit.click();
      submit.click();
    });
    await expect(retry).toBeEnabled();
    await page.reload();
    await expect(resume).toBeVisible();
    await page.goto(purchase);
    await resume.click();
    await expect(note).toHaveValue("last");
    await expect(transfer).toHaveAttribute("aria-pressed", "true");
    await retry.click();
    await expect(dialog).toBeHidden();
    await expect(resume).toHaveCount(0);
    await expect(open).toHaveCount(0);
    expect(statuses).toEqual([201, 200, 422, 422, 201, 200]);
    expect(expectedBalances).toEqual([40, 40, 30, 25, 20, 20]);
    const [paid] = await get("/supplier-bills");
    expect(paid.payments).toHaveLength(3);
    expect(paid).toMatchObject({ remainingAmount: 0, paidAmount: 35, creditedAmount: 5 });
  });
}
