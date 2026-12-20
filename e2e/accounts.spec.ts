import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function evidence(page: Page, name: string) {
  const box = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - innerWidth,
    modal: [...document.querySelectorAll('[role="dialog"]')].map(d => d.scrollWidth - d.clientWidth),
  }));
  expect(box.page).toBeLessThanOrEqual(1);
  expect(box.modal.every(px => px <= 1)).toBeTruthy();
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png", animations: "disabled" });
}

test("a dated opening balance, interrupted collection and an expense reversal leave the shared drawer balanced", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const opening = await request.post(base + "/cash-sessions", {
    headers: { ...headers, "Idempotency-Key": "open-money" }, data: { openingFloat: 100 },
  });
  const drawer = (await opening.json()).data.id;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, session.token, "/customer-debts");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  await button("New customer").click();
  await dialog.getByLabel("Name", { exact: true }).fill("آية | Aya");
  await button("Save").click();
  await button("Opening debt").click();
  await dialog.locator("#account-amount").fill("٢٠٫٠٠");
  await dialog.getByLabel("Debt reference").fill("Opening sheet 3");
  await button("Save").click();
  await expect(dialog.locator("[data-receipt]")).toContainText("OB-");
  await dialog.locator("[data-popup-close]").click();
  await button("Record payment").click();
  await dialog.locator("#account-amount").fill("20.01");
  await expect(button("Confirm")).toBeDisabled();
  await dialog.locator("#account-amount").fill("١٢٫٤٥");
  await expect(dialog).toContainText("7.55");
  await evidence(page, "collection-en");
  const keys: string[] = [];
  await page.route("**/customers/*/payments", async route => {
    keys.push(route.request().headers()["idempotency-key"]);
    const result = await route.fetch();
    if (keys.length === 1) {
      expect(result.status()).toBe(201);
      return route.fulfill({ status: 502, json: { message: "Connection interrupted" } });
    }
    expect(result.status()).toBe(200);
    return route.fulfill({ response: result });
  });
  await button("Confirm").click();
  await expect(dialog.getByRole("alert")).toContainText("Check the history");
  await button("Confirm").click();
  await expect(dialog.locator("[data-receipt]")).toContainText("CP-");
  await expect(dialog.locator("[data-receipt]")).toContainText("7.55");
  await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event("afterprint")); });
  await button("Print receipt").click();
  await expect(dialog.locator("[data-receipt]")).toContainText("Duplicate copy");
  const copy = page.waitForResponse(r => r.url().endsWith("/reprints") && r.request().method() === "POST");
  await button("Print receipt").click();
  expect((await copy).ok()).toBeTruthy();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
  await dialog.locator("[data-popup-close]").click();
  await expect(button("Reverse payment")).toBeVisible();
  await evidence(page, "account-en");
  await page.goto("/expenses");
  await button("Record expense").click();
  await dialog.getByLabel("Expense type").fill("Delivery");
  await dialog.getByLabel("Amount").fill("٧٫٠٠");
  await button("Save").click();
  await button("Reverse expense · Delivery").click();
  const stats = async () => (await (await request.get(base + "/cash-sessions/" + drawer + "/stats", { headers })).json()).data;
  expect(await stats()).toMatchObject({ orders: 0, totalSales: 0, collections: 12.45, expenses: 7, expectedCash: 105.45 });
  await expect(button("Reverse expense")).toBeDisabled();
  await dialog.getByLabel("Reason for reversal").fill("Wrong branch");
  await button("Reverse expense").click();
  await expect(dialog).toBeHidden();
  await page.getByRole("switch").click();
  await expect(page.getByRole("main")).toContainText("Wrong branch");
  await evidence(page, "expense-en");
  expect(await stats()).toMatchObject({ orders: 0, totalSales: 0, collections: 12.45, expenses: 0, expectedCash: 112.45 });
});

test("Arabic supplier, purchase bill and partial payment affect the payable and cash exactly once", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const opening = await request.post(base + "/cash-sessions", {
    headers: { ...headers, "Idempotency-Key": "open-vendor" }, data: { openingFloat: 100 },
  });
  const drawer = (await opening.json()).data.id;
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/supplier-bills", "ar");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  await button("فاتورة جديدة").click();
  await modal.getByLabel("الإجمالي").fill("٤٠");
  await modal.getByLabel("رقم الفاتورة").fill("00042");
  await modal.getByRole("button", { name: "إضافة مورد" }).click();
  const editor = page.getByRole("dialog", { name: "إضافة مورد" });
  await editor.getByLabel("الاسم").fill("مخبز أهلاً وسهلاً");
  await editor.getByRole("button", { name: "حفظ" }).click();
  await expect(modal.getByLabel("الإجمالي")).toHaveValue("40");
  await expect(modal.locator("option:checked")).toHaveText("مخبز أهلاً وسهلاً");
  await evidence(page, "create-bill-ar");
  await button("حفظ").click();
  await button("تسديد دفعة").click();
  await modal.getByLabel("المبلغ").fill("40.01");
  await expect(button("تأكيد")).toBeDisabled();
  await modal.getByLabel("المبلغ").fill("١٥٫٠٠");
  await expect(modal).toContainText("25.00");
  await button("تأكيد").click();
  await expect(modal).toBeHidden();
  await expect(page.getByRole("main")).toContainText("25.00");
  await evidence(page, "vendor-balance-ar");
  const stats = await request.get(base + "/cash-sessions/" + drawer + "/stats", { headers });
  expect((await stats.json()).data).toMatchObject({ supplierPayments: 15, expectedCash: 85, expenses: 0, orders: 0 });
  await button("فاتورة جديدة").click();
  await modal.getByLabel("الإجمالي").fill("40");
  await modal.getByLabel("رقم الفاتورة").fill("00042");
  await button("حفظ").click();
  await expect(modal.getByRole("alert")).toContainText("مسجّل");
  const bills = await request.get(base + "/supplier-bills", { headers });
  expect((await bills.json()).data).toHaveLength(1);
});

test("Arabic expenses explain a closed period and only cash changes the drawer", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const { id } = await post("/cash-sessions", { openingFloat: 100 });
  for (const [paymentMethod, category] of [["cash", "مياه"], ["card", "اتصالات"], ["transfer", "توصيل"]]) {
    await post("/expenses", { category, paymentMethod, reference: "M-189", cashSessionId: id, amount: 2.75 });
  }
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/expenses", "ar");
  const reverse = page.getByRole("button", { name: /^عكس المصروف/ });
  await expect(reverse).toHaveCount(3);
  await expect(page.getByRole("main")).toContainText("8.25");
  await evidence(page, "expenses-before-ar");
  await page.getByRole("button", { name: "عكس المصروف · اتصالات" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("سبب العكس").fill("مكرّر");
  const path = "/cash-sessions/" + id;
  const stats = (await (await request.get(base + path + "/stats", { headers })).json()).data;
  expect(stats.expectedCash).toBe(97.25);
  await post(path + "/close", { review: stats.review, closingAmount: 97.25 });
  const submit = dialog.getByRole("button", { name: "عكس المصروف" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("أُغلقت الفترة");
  await expect(submit).toBeDisabled();
  await dialog.locator("[data-popup-close]").click();
  await page.reload();
  await expect(page.getByRole("main")).toContainText("8.25");
  await expect(reverse).toHaveCount(0);
  await expect(page.getByText("فترة مغلقة", { exact: true })).toHaveCount(3);
  await evidence(page, "expenses-closed-ar");
});
