import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { accessibilityFailures } from "./accessibility";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, label: string) => page.getByText(label, { exact: true }).first().locator("..").locator("input");
const saved = (page: Page) => page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes("/store/settings"));
async function view(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/settings-" + name + ".png", animations: "disabled" });
  expect(await accessibilityFailures(page)).toEqual([]);
}

for (const ar of [true, false]) {
  test("a new refund reservation protects store credit without losing other edits · " + (ar ? "ar" : "en"), async ({ page, request }) => {
    const { session, headers } = await shop(request, "blank");
    const post = async (path: string, data: object, key = crypto.randomUUID()) => {
      const result = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": key }, data });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    const product = await post("/products", { name: "Tea", price: 10, unit: "piece", active: true, trackStock: false });
    const customer = await post("/customers", { name: "Hala", paymentTermsDays: 0 });
    const item = { customerId: customer.id, cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 1 }] };
    const refund = async (sale: { id: string; items: { id: string }[] }, refundMethod: string) => {
      const input = { originalOrderId: sale.id, cashSessionId: drawer.id, mode: "refund", reasonCode: "changed_mind",
        reason: "Customer request", lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "no_restock" }], refundMethod };
      const quote = await post("/orders/refunds/quote", input);
      return { ...input, quoteId: quote.quoteId, expectedRegisterId: null };
    };
    const first = await post("/orders", { ...item, payments: [{ method: "cash", amount: 10, tenderedAmount: 10 }] });
    await post("/orders/refunds", await refund(first, "store_credit"));
    const sale = await post("/orders", { ...item, payments: [
      { method: "card", amount: 6, terminalConfirmed: true }, { method: "store_credit", amount: 4, customerId: customer.id },
    ] });
    await page.setViewportSize({ width: 375, height: 740 });
    await visit(page, session.token, "/settings?section=payments", ar ? "ar" : "en");
    const credit = page.locator('[data-payment-method="store_credit"] [role=switch]');
    const debt = page.locator('[data-payment-method="debt"] [role=switch]');
    await credit.click();
    await debt.click();
    const body = await refund(sale, "original");
    const key = crypto.randomUUID();
    await post("/orders/" + sale.id + "/card-return", { kind: "refund", body }, key);
    const declined = saved(page);
    const save = button(page, ar ? "حفظ التغييرات" : "Save changes");
    await save.click();
    expect((await declined).status()).toBe(422);
    await expect(page.getByRole("alert")).toContainText(ar ? "رصيد" : "credit");
    await credit.click();
    await expect(debt).not.toBeChecked();
    const accepted = saved(page);
    await save.click();
    expect((await accepted).status()).toBe(200);
    await expect(credit).toBeDisabled();
    await expect(credit).toHaveAccessibleDescription(ar ? /رصيد/ : /credit/);
    await post("/orders/refunds", { ...body, terminalConfirmed: true, terminalReference: "REV-1" }, key);
    await page.reload();
    await expect(credit).toBeEnabled();
    await expect(debt).not.toBeChecked();
  });

  test("financial settings preserve decimal drafts and zero · " + (ar ? "ar" : "en"), async ({ page, request }) => {
    const { session, headers } = await shop(request);
    await page.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 768 });
    await visit(page, session.token, "/settings?section=payments", ar ? "ar" : "en");
    const limit = field(page, ar ? "الحد المباشر لخصم الكاشير (%)" : "Cashier direct discount limit (%)");
    const variance = field(page, ar ? "حد فرق الصندوق الذي يتطلب مديراً" : "Manager approval variance threshold");
    const save = button(page, ar ? "حفظ التغييرات" : "Save changes");
    await limit.clear();
    await limit.pressSequentially(ar ? "١٫٠٥" : "1.05");
    await expect(limit).toHaveValue("1.05");
    await variance.clear();
    await variance.pressSequentially(ar ? "۱٫۰۵" : "1.05");
    await expect(variance).toHaveValue("1.05");
    for (const invalid of ["", "1.005", "-1", "101"]) {
      await limit.fill(invalid);
      await expect(save).toBeDisabled();
    }
    await limit.fill("٠٫٥٧");
    await variance.fill("۱٫۰۰۵");
    await expect(save).toBeDisabled();
    await variance.fill("0");
    await view(page, ar ? "payments-ar" : "payments-en");
    const post = saved(page);
    await save.click();
    expect((await post).status()).toBe(200);
    const current = (await (await request.get(base + "/store/settings", { headers })).json()).data;
    expect(current.discounts.cashierMaxPercent).toBe(0.57);
    expect(current.cashControl.varianceApprovalThreshold).toBe(0);
    await page.reload();
    await expect(limit).toHaveValue("0.57");
    await expect(variance).toHaveValue("0.00");
    const switches = page.locator("[data-payment-method] [role=switch]");
    await expect(switches).toHaveCount(4);
    for (const toggle of await switches.all()) await toggle.click();
    await expect(save).toBeDisabled();
    await expect(page.getByRole("alert")).toContainText(ar ? "دفع" : "payment method");
  });
}

test("settings stay current across fast navigation and warn before overwriting a colleague", async ({ page, context, request }) => {
  const { headers, session } = await shop(request);
  await visit(page, session.token, "/settings");
  const other = await context.newPage();
  await visit(other, session.token, "/settings");
  await field(other, "Store name").fill("Second edit");
  await field(page, "Store name").fill("First edit");
  const result = saved(page);
  await button(page, "Save changes").click();
  expect((await result).ok()).toBeTruthy();
  await expect(page.getByText("Settings saved")).toBeVisible();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(field(page, "Store name")).toHaveValue("First edit");
  const conflict = saved(other);
  await button(other, "Save changes").click();
  expect((await conflict).status()).toBe(422);
  await expect(other.getByRole("alert")).toContainText("Settings changed");
  await expect(field(other, "Store name")).toHaveValue("Second edit");
  await expect(button(other, "Discard edits")).toHaveCount(0);
  await button(other, "Load saved settings").click();
  await expect(field(other, "Store name")).toHaveValue("First edit");
  expect((await (await request.get(base + "/store", { headers })).json()).data.name).toBe("First edit");
});

for (const ar of [true, false]) {
  test("receipt and identity preview the unsaved draft and explain locked currency · " + (ar ? "ar" : "en"), async ({ page, request }) => {
    const { headers, session } = await shop(request);
    const shift = await request.post(base + "/cash-sessions", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
    });
    expect(shift.status()).toBe(201);
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1366, height: 768 });
    await visit(page, session.token, "/settings", ar ? "ar" : "en");
    const currency = page.getByRole("combobox", { name: ar ? "العملة" : "Currency", exact: true });
    await expect(currency).toBeDisabled();
    const zone = page.getByRole("combobox", { name: ar ? "المنطقة الزمنية للمتجر" : "Business timezone", exact: true });
    await expect(zone).toBeDisabled();
    await expect(zone).toHaveAccessibleDescription(ar ? /التقارير/ : /reports/);
    await expect(page.getByRole("main")).toContainText(ar ? "أول حركة" : "first posting");
    await view(page, ar ? "shop-ar" : "shop-en");
    await field(page, ar ? "اسم المتجر بالعربية" : "Arabic store name").fill("دكّان الزيتون");
    await field(page, ar ? "اسم المتجر" : "Store name").fill("Olive corner");
    await button(page, ar ? "الفاتورة" : "Receipt").click();
    const preview = page.locator("[data-receipt]");
    await expect(preview).toContainText(ar ? "دكّان الزيتون" : "Olive corner");
    const width = page.getByRole("group", { name: ar ? "عرض الورق" : "Paper width" });
    await width.getByRole("button", { name: /58/ }).click();
    await expect(width.getByRole("button", { name: /58/ })).toHaveAttribute("aria-pressed", "true");
    await expect(preview).toHaveAttribute("data-receipt", "58mm");
    await page.getByLabel(ar ? "ملاحظة التذييل" : "Footer note").fill("شكرًا لزيارتكم");
    await expect(preview).toContainText("شكرًا لزيارتكم");
    const name = ar ? "اسم الكاشير" : "Cashier name";
    await expect(preview).toContainText("Shop Owner");
    await page.getByRole("switch", { name }).click();
    await expect(preview).not.toContainText("Shop Owner");
    await view(page, ar ? "receipt-ar" : "receipt-en");
    const get = async () => (await (await request.get(base + "/store", { headers })).json()).data;
    expect((await get()).name).toBe("Ramallah");
    const post = saved(page);
    await button(page, ar ? "حفظ التغييرات" : "Save changes").click();
    expect((await post).status()).toBe(200);
    expect(await get()).toMatchObject({ name: "Olive corner", nameAr: "دكّان الزيتون", settings: { receipt: { includeCashier: false, paperWidth: "58mm", footerNote: "شكرًا لزيارتكم" } } });
    await button(page, ar ? "الموظفون" : "Staff").click();
    await expect(page.getByRole("main").locator('a[href="/users"]')).toBeVisible();
    await view(page, ar ? "staff-ar" : "staff-en");
  });
}

test("a fresh till follows the shop language until the operator chooses one", async ({ page, request }) => {
  const { session } = await shop(request);
  await visit(page, session.token, "/settings", "en");
  await page.getByRole("group", { name: "Default store language" }).getByRole("button", { name: "English" }).click();
  const result = saved(page);
  await button(page, "Save changes").click();
  expect((await result).ok()).toBeTruthy();
  await page.evaluate(() => localStorage.removeItem("pos.locale"));
  await page.reload();
  await expect(field(page, "Store name")).toHaveValue("Ramallah");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  expect(await page.evaluate(() => localStorage.getItem("pos.locale"))).toBeNull();
  await page.getByRole("banner").getByRole("button", { name: "العربية", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("main")).toContainText("رام الله");
  await page.reload();
  await expect(field(page, "اسم المتجر")).toHaveValue("Ramallah");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await page.getByRole("banner").getByRole("button", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(field(page, "Store name")).toHaveValue("Ramallah");
});
