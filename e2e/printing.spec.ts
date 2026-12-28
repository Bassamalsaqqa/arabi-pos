import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function paper(request: APIRequestContext, paperWidth: string, autoPrint = false) {
  const { session, headers } = await shop(request);
  const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
  Object.assign(settings.receipt, { paperWidth, autoPrint, enabled: true });
  const saved = await request.patch(base + "/store/settings", { data: { settings }, headers });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Coffee", nameAr: "قهوة" });
  const coffee = await post("/products", { name: "Single origin coffee from the local roastery, medium with cardamom",
    nameAr: "قهوة عربية مطحونة طازجة من المحمصة المحلية مع الهيل", price: 24, cost: 10, unit: "kg", barcode: "003042",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 10,
    lowStockThreshold: 1, categoryId: category.id });
  const sale = await post("/orders", { items: [{ productId: coffee.id, quantity: 0.125, modifiers: [] }], cashSessionId: drawer.id,
    payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }] });
  return { sale, session };
}

async function observePrint(page: Page) {
  await page.addInitScript(() => {
    window.print = () => { document.body.dataset.requests = String(Number(document.body.dataset.requests ?? 0) + 1); };
  });
  return page.locator("body");
}

for (const locale of ["ar", "en"] as const) {
  const width = locale === "ar" ? "58mm" : "80mm";
  test(`${locale} ${width} copy waits for its audit and prints one wrapped receipt on thermal and A4 paper`, async ({ page, request }) => {
    const { session, sale } = await paper(request, width);
    const body = await observePrint(page);
    await page.setViewportSize({ width: 320, height: 568 });
    await visit(page, session.token, "/orders", locale);
    await page.getByRole("button", { name: new RegExp(sale.receiptNumber) }).first().click();
    const receipt = page.locator("[data-receipt]");
    const copy = locale === "ar" ? "نسخة مكررة" : "Duplicate copy";
    await expect(receipt).toContainText(copy);
    await expect(receipt).toHaveAttribute("data-receipt", width);
    await expect(receipt).toContainText(locale === "ar" ? "125 غ" : "125 g");
    await expect(receipt).toContainText("7.00");
    const print = page.getByRole("button", { name: /Print receipt|طباعة الإيصال/ });
    await expect(print).toBeDisabled();
    await expect(print).toBeInViewport({ ratio: 1 });
    await page.emulateMedia({ media: "print" });
    await expect(receipt.getByText(copy, { exact: true })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("combobox", { name: /Reprint reason|سبب إعادة الطباعة/ }).click();
    await page.getByRole("option", { name: /Printer failure|تعطل الطابعة/ }).click();
    const endpoint = "**/orders/*/reprints";
    await page.route(endpoint, route => route.fulfill({ status: 503, json: {} }));
    await print.click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/record|تسجيل/);
    expect(await body.getAttribute("data-requests")).toBeNull();
    await page.unroute(endpoint);
    for (let i = 1; i <= 2; i++) {
      const posted = page.waitForResponse(r => r.url().endsWith("/reprints") && r.request().method() === "POST");
      await print.click();
      expect((await posted).ok()).toBeTruthy();
      await expect(body).toHaveAttribute("data-requests", String(i));
      await page.emulateMedia({ media: "print" });
      await expect(receipt.getByText(copy, { exact: true })).toBeVisible();
      expect(await receipt.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const paper = i === 1 ? { width, height: "250mm" } : { format: "A4" };
      await page.pdf({ ...paper, path: process.env.POS_EVIDENCE_DIR && `${process.env.POS_EVIDENCE_DIR}/receipt-${locale}-${i}.pdf` });
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await expect(receipt.getByText(copy, { exact: true })).toBeHidden();
      await page.emulateMedia({ media: "screen" });
    }
    await expect(print).toBeEnabled();
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ animations: "disabled", path: `${process.env.POS_EVIDENCE_DIR}/copy-${locale}.png` });
  });
}

test("a blocked auto-print leaves the completed sale available for an explicit retry and a cancelled print becomes a copy", async ({ page, request }) => {
  const { session } = await paper(request, "58mm", true);
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const body = await observePrint(page);
  await visit(page, session.token, "/pos");
  await page.evaluate(() => {
    const print = window.print;
    window.print = () => { window.print = print; throw new Error("Printer not available"); };
  });
  await page.getByRole("button", { name: /^Single origin coffee/ }).first().click();
  const quantity = page.getByRole("dialog");
  await quantity.getByRole("combobox", { name: "Unit · Weight", exact: true }).selectOption({ label: "kg" });
  await quantity.getByRole("textbox", { name: "Weight · kg", exact: true }).fill("1");
  await quantity.getByRole("button", { name: /Add to ticket.*24\.00/ }).click();
  await page.locator("#cash-received").fill("24");
  await page.locator(".pos-action-primary").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-receipt]")).toContainText("24.00");
  await expect(dialog.getByRole("alert")).toContainText(/print/i);
  expect(errors).toEqual([]);
  await dialog.getByRole("button", { name: "Print receipt" }).click();
  await expect(body).toHaveAttribute("data-requests", "1");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(dialog.locator("[data-receipt]")).toContainText("Duplicate copy");
  await expect(dialog.getByRole("button", { name: "Print receipt" })).toBeDisabled();
  expect(await body.getAttribute("data-requests")).toEqual("1");
});
