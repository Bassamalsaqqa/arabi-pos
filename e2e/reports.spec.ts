import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { base, shop, visit } from "./shop";

async function tradingDay(request: APIRequestContext) {
  const { headers, session, owner } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 100 });
  const category = await post("/categories", { name: "Dairy", nameAr: "ألبان" });
  const milk = await post("/products", { name: "Fresh milk", nameAr: "حليب طازج", price: 10, cost: 4, unit: "piece",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 2,
    lowStockThreshold: 1, categoryId: category.id });
  const sale = await post("/orders", { items: [{ productId: milk.id, quantity: 1, modifiers: [] }], cashSessionId: drawer.id,
    payments: [{ method: "cash", amount: 7, tenderedAmount: 10, changeAmount: 3 }, { method: "card", amount: 3, terminalConfirmed: true }] });
  return { sale, headers, session, drawer, post, owner };
}

async function fit(page: Page, filename: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + filename + ".png", animations: "disabled" });
}

test("Arabic owner opens cash drill-down, checks the split and downloads the posting and its controls", async ({ page, request }) => {
  const { session, sale } = await tradingDay(request);
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/", "ar");
  const cash = page.getByRole("button", { name: /المقبوض نقداً/ });
  await expect(cash).toContainText("7.00");
  await expect(page.getByRole("button", { name: /المتوقع في الدرج/ })).toContainText("107.00");
  await fit(page,"today-ar");
  await cash.click();
  await expect(page).toHaveURL(/\/orders\?.*kind=sale.*method=cash|\/orders\?.*method=cash.*kind=sale/);
  await expect(page.getByRole("heading", { level: 1, name: "الفواتير" })).toBeVisible();
  await expect(page.getByText("المبلغ المطابق", { exact: false }).first()).toContainText("7.00");
  await expect(page.getByRole("main")).toContainText("10.00");
  await expect(page.getByRole("main")).toContainText(sale.receiptNumber);
  await expect(page.getByRole("main")).toContainText("7.00");
  await fit(page,"history-ar");
  await page.getByRole("button",{ name: new RegExp(sale.receiptNumber) }).first().click();
  await expect(page.getByRole("dialog")).toContainText("حليب طازج");
  await page.keyboard.press("Escape");
  await page.goto("/reports");
  await expect(page.getByRole("button", { name: /صافي المبيعات/ })).toContainText("10.00");
  await fit(page, "report-ar");
  for (const [name, sample] of [["حركات المحاسب", sale.receiptNumber], ["مجاميع المطابقة", "ILS,sale,cash,7.00"]]) {
    await page.getByRole("button", { name: "تصدير", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name }).click();
    const file = await download;
    expect(await file.failure()).toBeNull();
    expect((await readFile(await file.path(), "utf8"))).toContain(sample);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await fit(page, "report-wide-ar");
});

test("historical reports keep bad dates, failed reads and missing sales distinct", async ({ page, request }) => {
  const { session } = await tradingDay(request);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route("**/reports/range?*", route => route.fulfill({ status: 503, json: {} }));
  await visit(page, session.token, "/reports");
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(page.getByRole("button",{ name:/Net sales/ })).toHaveCount(0);
  await page.unroute("**/reports/range?*");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("button",{ name:/Net sales/ })).toContainText("10.00");
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2024-01-10");
  await page.getByLabel("To", { exact: true }).fill("2024-01-01");
  await expect(page.getByRole("alert")).toContainText("date");
  await expect(page.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await page.getByLabel("From", { exact: true }).fill("2024-01-01");
  await expect(page.getByText("No transactions in this period")).toBeVisible();
  await expect(page.getByText("Current balances")).toHaveCount(0);
  await fit(page,"report-empty-en");
});

test("an expense and its reversal have separate entries when net expenses are zero", async ({ page, request }) => {
  const { session, headers, drawer, post, sale } = await tradingDay(request);
  const expense = await post("/expenses", { paymentMethod: "cash", category: "Electricity", amount: 8.15,
    reference: "UT-54", cashSessionId: drawer.id });
  const result = await request.delete(base + "/expenses/" + expense.id, { headers, data: { reason: "Accidental duplicate" } });
  expect(result.ok(), await result.text()).toBeTruthy();
  await page.setViewportSize({ width: 320, height: 568 });
  await visit(page, session.token, "/reports");
  await page.getByRole("link", { name: /Expenses.*0.00/ }).click();
  const details = page.getByRole("dialog");
  await expect(details.getByText("Electricity", { exact: true })).toHaveCount(2);
  await expect(details).toContainText("-₪8.15");
  await expect(details).toContainText("UT-54");
  await fit(page, "report-entries");
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Net sales/ })).toContainText("10.00");
  await page.getByRole("button", { name: /Net sales/ }).click();
  await expect(page.getByRole("main")).toContainText(sale.receiptNumber);
});

test("voiding a split receipt requires terminal confirmation and restores the drawer only once", async ({ page, request }) => {
  const { session, headers, drawer } = await tradingDay(request);
  await visit(page, session.token, "/orders");
  await page.getByRole("button", { name: "Void", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Confirm void" });
  await dialog.getByLabel("Void reason").fill("Wrong basket");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await expect(confirm).toBeEnabled();
  await dialog.getByLabel("Terminal reference", { exact: false }).fill("TEST-123");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").click();
  await confirm.click();
  await expect(page.getByRole("main")).toContainText("Voided");
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(100);
});

test("cashier keeps the return quote after cancelling a manager PIN and can authorize it once", async ({ page, request }) => {
  const { owner, post, headers, drawer } = await tradingDay(request);
  const password = "fixture-user-54321";
  await post("/users", { name: "Cashier", username: "till", role: "cashier", password });
  await post("/users", { name: "Team lead", username: "lead", role: "manager", password, pin: "4848" });
  const login = await request.post(base + "/auth/login", { data: { companyCode: owner.companyCode, username: "till", password } });
  expect(login.ok(), await login.text()).toBeTruthy();
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, (await login.json()).data.token, "/orders");
  await page.getByRole("button", { name: "Return", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Record refund/ });
  await dialog.getByRole("button", { name: /All remaining/ }).click();
  await expect(dialog).toContainText("7.00");
  await expect(dialog).toContainText("3.00");
  await dialog.getByRole("checkbox", { name: /verified the refund/ }).click();
  const confirm = dialog.getByRole("button", { name: "Confirm refund" });
  await confirm.click();
  const auth = page.getByRole("dialog", { name: "Manager approval" });
  await expect(auth).toBeVisible();
  await expect(auth).toContainText("10.00");
  await expect(auth).toContainText("Refund");
  await page.keyboard.press("F2");
  await page.keyboard.press("F8");
  await expect(auth).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(auth).toContainText("Team lead");
  await auth.locator("#approval-pin").focus();
  await page.keyboard.press("F9");
  await page.keyboard.type("001234567890");
  await page.keyboard.press("Enter");
  await expect(auth.locator("#approval-pin")).toHaveValue("");
  await auth.locator("#approval-pin").fill("٤٨٤٨");
  await auth.getByRole("button", { name: "Approve this action" }).click();
  await expect(auth).toHaveCount(0);
  await expect(page.getByRole("dialog").filter({ hasText: "RF-" })).toBeVisible();
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(100);
});
