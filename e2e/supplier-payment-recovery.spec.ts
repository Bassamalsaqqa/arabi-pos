import { expect, test } from "@playwright/test";
import { base, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("supplier payment survives a lost reply, dismissal and a shift change · " + locale, async ({ page, request }) => {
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
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: 10, unitCost: 4 }] });
    const path = "/purchase-orders/" + order.id;
    await post(path + "/send", { expectedRevision: order.revision });
    await post(path + "/receipts", { createBill: true, supplierInvoiceNumber: "NB-01", items: [{
      itemId: order.items[0].id, acceptedQuantity: 10, unitCost: 4, backorderedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0,
    }] });
    const [bill] = await get("/supplier-bills");
    const payments = "/supplier-bills/" + bill.id + "/payments";
    const purchase = "/purchase-orders?purchase=" + order.id;
    await visit(page, session.token, purchase, locale);

    // Lose only a real commit. Compare the request in memory without printing keys or payloads.
    let drop = true;
    let original: { key: string | null; body: string | null } | undefined;
    const statuses: number[] = [];
    await page.route("**" + payments, async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      const key = await req.headerValue("idempotency-key");
      const body = req.postData();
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

    // A concurrent payment makes the open draft stale. Laravel must reject it and allow correction.
    await open.click();
    await expect(note).toHaveValue("");
    await transfer.click();
    await amount.fill("30");
    await post(payments, { method: "transfer", amount: 5 });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(note).toBeEditable();
    await amount.fill("25");
    await note.fill("last");
    drop = true;
    await confirm.click();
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
    expect(statuses).toEqual([201, 200, 422, 201, 200]);
    const [paid] = await get("/supplier-bills");
    expect(paid.payments).toHaveLength(3);
    expect(paid).toMatchObject({ remainingAmount: 0, paidAmount: 40 });
  });
}
