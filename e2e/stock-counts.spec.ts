import { expect, test, type APIRequestContext } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, shop, visit } from "./shop";

async function stock(request: APIRequestContext) {
  const { session, headers } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const cash = await post("/cash-sessions", { openingFloat: 0 });
  const product = await post("/products", { name: "Milk", nameAr: "حليب", barcode: "000510", unit: "piece",
    trackStock: true, price: 3, stockQty: 10 });
  const sell = (quantity: number) => post("/orders", { cashSessionId: cash.id,
    items: [{ productId: product.id, quantity, modifiers: [] }],
    payments: [{ method: "cash", amount: quantity * 3, tenderedAmount: quantity * 3, changeAmount: 0 }] });
  return { session, sell, post, headers, product };
}

for (const locale of ["ar", "en"] as const) {
  test("a physical count preserves sales on both sides of the observation · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
    const { session, sell, headers } = await stock(request);
    await visit(page, session.token, "/stock-counts", locale);
    const button = (label: string) => page.getByRole("button", { name: label, exact: true });
    const check = async (label: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + label + "-" + locale + ".png" });
      expect(await accessibilityFailures(page)).toEqual([]);
    };
    await button(ar ? "جرد جديد" : "New count").click({ timeout: 5000 });
    await button(ar ? "بدء الجرد" : "Start count").click();
    const quantity = page.getByRole("textbox", { name: ar ? /الفعلي.*حليب/ : /Counted.*Milk/ });
    const submit = button(ar ? "إرسال للمراجعة" : "Submit for review");
    await expect(quantity).toHaveValue("");
    await expect(submit).toBeDisabled();
    await sell(2);
    await quantity.fill("٨");
    const save = button(ar ? "حفظ العد" : "Save counts");
    await save.click();
    await expect(page.getByRole("alert")).toContainText(ar ? "أعد العد" : "Count again");
    await expect(submit).toBeDisabled();
    await button(ar ? "إعادة العد" : "Recount").click();
    await expect(quantity).toHaveValue("");
    const scanner = page.locator("main [data-barcode]");
    await scanner.focus();
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press("F9");
      await page.keyboard.type("000510");
      await page.keyboard.press("Enter");
    }
    await expect(quantity).toHaveValue("8");
    await check("count");
    await save.click();
    await expect(submit).toBeEnabled();
    await submit.click();
    await sell(1);
    await page.reload();
    const approve = button(ar ? "اعتماد الجرد" : "Approve count");
    await expect(approve).toBeVisible();
    await check("review-count");
    await approve.click();
    await page.getByRole("dialog").getByRole("button", { name: ar ? "اعتماد الجرد" : "Approve count" }).click();
    await expect(page.getByRole("main")).toContainText(ar ? "معتمد" : "Approved");
    const lookup = await request.get(base + "/products/find-by-code?code=000510", { headers });
    expect((await lookup.json()).data.stockQty).toBe(7);
    await expect(page.getByRole("main").getByText("7", { exact: true })).toBeVisible();
    await check("approved-count");
  });
}

test("empty means uncounted, a confirmed zero posts once, and cancellation leaves the shelf alone", async ({ page, request }) => {
  const { session, post, headers, product } = await stock(request);
  const count = await post("/stock-counts", { type: "cycle", name: "Back shelf", productIds: [product.id] });
  await visit(page, session.token, "/stock-counts?count=" + count.id);
  const quantity = page.getByRole("textbox", { name: /Counted.*Milk/ });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const submit = button("Submit for review");
  await expect(quantity).toHaveValue("");
  await expect(submit).toBeDisabled();
  await quantity.fill("0.125");
  await expect(button("Save counts")).toBeDisabled();
  await quantity.fill("0");
  await page.route("**/stock-counts/*/items/*?line=1", async route => {
    const saved = await route.fetch();
    expect(saved.ok()).toBeTruthy();
    await route.abort("failed");
  }, { times: 1 });
  await button("Save counts").click();
  await expect(page.getByRole("alert").filter({ hasText: /unconfirmed/ })).toBeVisible();
  await button("Save counts").click();
  await submit.click();
  await button("Approve count").click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve count" }).click();
  await expect(page.getByRole("main")).toContainText("Approved");
  const movements = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
  expect((await movements.json()).data.filter((m: { referenceType: string }) => m.referenceType === "stock_count")).toMatchObject([{ delta: -10, balanceAfter: 0 }]);
  const next = await post("/stock-counts", { type: "full", name: "Cancelled" });
  await page.goto("/stock-counts?count=" + next.id);
  await button("Cancel count").click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel count" }).click();
  await expect(quantity).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("Cancelled");
});

test("a scan cannot follow a reassigned code to the wrong count line", async ({ page, request }) => {
  const { post, product, headers, session } = await stock(request);
  const count = await post("/stock-counts", { type: "cycle", name: "Drinks", productIds: [product.id] });
  await visit(page, session.token, "/stock-counts?count=" + count.id);
  const scanner = page.locator("main [data-barcode]");
  await scanner.fill("000510");
  await scanner.press("Enter");
  const entered = page.getByRole("textbox", { name: /Counted.*Milk/ });
  await expect(entered).toHaveValue("1");
  expect((await request.patch(base + "/products/" + product.id, { headers, data: { barcode: "000520" } })).ok()).toBeTruthy();
  await post("/products", { name: "Other milk", barcode: "000510", price: 3, unit: "piece", trackStock: true, stockQty: 10 });
  await page.getByRole("button", { name: "Save counts" }).click();
  await expect(page.getByRole("main")).toContainText("Scan no longer identifies this item");
  await expect(entered).toBeDisabled();
  await page.getByRole("button", { name: "Recount" }).click();
  await expect(entered).toHaveValue("");
  await scanner.fill("000520");
  await scanner.press("Enter");
  await expect(entered).toHaveValue("1");
  await page.getByRole("button", { name: "Save counts" }).click();
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeEnabled();
});

test("a returned item remains visible after tracking was disabled at zero", async ({ page, request }) => {
  const { post, sell, headers, session, product } = await stock(request);
  const sale = await sell(10);
  const disabled = await request.patch(base + "/products/" + product.id, { headers, data: { trackStock: false } });
  expect(disabled.ok()).toBeTruthy();
  const input = { originalOrderId: sale.id, cashSessionId: sale.cashSessionId,
    lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }],
    refundMethod: "cash", reasonCode: "changed_mind", mode: "refund" };
  const quote = await post("/orders/refunds/quote", input);
  await post("/orders/refunds", { ...input, quoteId: quote.quoteId });
  await visit(page, session.token, "/products");
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Milk" });
  await expect(row).toContainText("1");
  await page.getByRole("button", { name: /^Milk/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Units awaiting tracking");
  const toggle = dialog.getByRole("switch", { name: "Track stock" });
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Adjust stock.*Milk.*1/ })).toBeVisible();
  const result = await request.get(base + "/products/find-by-code?code=000510", { headers });
  expect((await result.json()).data).toMatchObject({ stockQty: 1, trackStock: true });
});
