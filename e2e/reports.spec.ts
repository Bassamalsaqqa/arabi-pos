import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { base, shop, visit } from "./shop";

async function tradingDay(request: APIRequestContext) {
  const { headers, session, owner } = await shop(request);
  const post = async (path: string, data: object, key = crypto.randomUUID()) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": key }, data });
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
  await dialog.getByTestId("review-card-return").click();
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
  await expect(dialog.getByRole("checkbox", { name: /verified the refund/ })).toHaveCount(0);
  const confirm = dialog.getByRole("button", { name: "Request approval" });
  await confirm.click();
  const auth = page.getByRole("dialog", { name: "Manager approval" });
  await expect(auth).toBeVisible();
  await expect(auth).toContainText("10.00");
  await expect(auth).toContainText("Refund");
  await expect(auth).toContainText("Customer changed mind");
  await expect(auth).toContainText("3.00");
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
  const terminal = page.getByRole("dialog").filter({ has: page.getByRole("checkbox", { name: /verified the refund/ }) });
  const record = terminal.getByRole("button", { name: "Confirm refund" });
  await expect(record).toBeDisabled();
  const keys = new Set<string>();
  await page.route("**/orders/refunds", async route => {
    const req = route.request();
    keys.add(req.headers()["idempotency-key"]);
    expect(req.postDataJSON().terminalReference).toBe("fixture-300");
    const response = await route.fetch();
    if (response.status() === 201) return route.abort("failed");
    return route.fulfill({ response });
  });
  await terminal.getByLabel(/Terminal reference/).fill("fixture-300");
  await terminal.getByRole("checkbox", { name: /verified the refund/ }).check();
  await record.click();
  await expect(terminal.getByRole("checkbox")).toBeChecked();
  await terminal.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "RF-" })).toBeVisible();
  expect(keys.size).toBe(1);
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(100);
});

async function reviewDay(request: APIRequestContext, page: Page, route: string, locale: "ar" | "en" = "en", manager = true) {
  const day = await tradingDay(request);
  const password = "fixture-user-54321";
  await day.post("/users", { name: "Cashier", username: "till", role: "cashier", password });
  if (manager) await day.post("/users", { name: "Team lead", username: "lead", role: "manager", password, pin: "4848" });
  const login = await request.post(base + "/auth/login", { data: { companyCode: day.owner.companyCode, username: "till", password } });
  await visit(page, (await login.json()).data.token, route, locale);
  return day;
}

test("card void shows the reason, amount and split to the manager before any terminal step", async ({ page, request }) => {
  const { drawer, headers } = await reviewDay(request, page, "/orders");
  await page.getByRole("button", { name: "Void", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Void reason").fill("Wrong basket");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Request approval" }).click();
  const auth = page.getByRole("dialog", { name: "Manager approval" });
  for (const text of ["Wrong basket", "10.00", "7.00", "3.00"]) await expect(auth).toContainText(text);
  await auth.locator("#approval-pin").fill("4848");
  await auth.getByRole("button", { name: "Approve this action" }).click();
  const confirm = dialog.getByRole("button", { name: "Confirm void" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await confirm.click();
  await expect(page.getByRole("main")).toContainText("Voided");
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(100);
});

for (const scenario of ["missing", "changed", "split"] as const) {
  test("a discounted card sale requires approval before the terminal · " + scenario, async ({ page, request }) => {
    const ar = scenario === "split";
    await page.setViewportSize(ar ? { width: 360, height: 740 } : { width: 1280, height: 768 });
    const { drawer, headers } = await reviewDay(request, page, "/pos", ar ? "ar" : "en", scenario !== "missing");
    await page.getByRole("button", { name: ar ? /^حليب طازج/ : /^Fresh milk/ }).click();
    if (ar) await page.getByTestId("show-ticket").click();
    await page.getByRole("button", { name: ar ? "خصم" : "Discount", exact: true }).last().click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#controlled-discount-value").fill("٢٫٠٠");
    await dialog.getByRole("button", { name: ar ? "تطبيق الخصم" : "Apply discount" }).click();
    await page.getByRole("button", { name: ar ? "طرق أخرى" : "Other methods" }).click();
    await expect(dialog.locator("#split-amount")).toHaveValue("8.00");
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    const approval = dialog.getByRole("button", { name: ar ? "طلب موافقة المدير" : "Request approval" });
    const auth = page.getByRole("dialog", { name: ar ? "موافقة المدير" : "Manager approval" });
    const requestApproval = async () => {
      await approval.click();
      await expect(auth).toContainText("8.00");
      await expect(auth).toContainText("2.00");
      await expect(auth).toContainText(ar ? "عرض ترويجي" : "Promotion");
    };
    if (ar) await dialog.locator("#split-amount").fill("3");
    await requestApproval();
    if (scenario === "missing") {
      await expect(auth).toContainText("No manager");
      await page.keyboard.press("Escape");
      await expect(approval).toBeEnabled();
      await expect(dialog.getByRole("checkbox")).toHaveCount(0);
      return;
    }
    const confirm = async () => {
      await auth.locator("#approval-pin").fill("٤٨٤٨");
      await auth.getByRole("button", { name: ar ? "موافقة لهذا الإجراء" : "Approve this action" }).click();
      await expect(auth).toHaveCount(0);
      await expect(dialog.getByRole("checkbox")).toBeVisible();
    };
    if (ar) {
      await expect(auth).toContainText("3.00");
      await expect(auth).toContainText("5.00");
      await fit(page, "preterminal-discount-ar");
    }
    await confirm();
    if (scenario === "changed") {
      await dialog.locator("#split-amount").fill("6.00");
      await expect(dialog.getByRole("checkbox")).toHaveCount(0);
      await requestApproval();
      await expect(auth).toContainText("6.00");
      await confirm();
    }
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: ar ? /تسجيل الدفعة/ : /Record payment/ }).click();
    await page.locator("#cash-received").fill(ar ? "5.00" : "2.00");
    const saved = page.waitForResponse(r => r.url().endsWith("/orders") && r.request().method() === "POST", { timeout: 5000 });
    await page.locator(".pos-action-primary").click();
    const result = await saved;
    expect(result.status(), await result.text()).toBe(201);
    expect((await result.json()).data).toMatchObject({ discount: 2, total: 8, payments: [{ method: "card", amount: ar ? 3 : 6 }, { method: "cash", amount: ar ? 5 : 2 }] });
    const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
    expect((await stats.json()).data.expectedCash).toBe(ar ? 112 : 109);
  });
}

test("cashier requests one-use approval to hold a discounted sale, then add cash to the drawer", async ({ page, request }) => {
  const { headers, drawer } = await reviewDay(request, page, "/pos");
  const buttons = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: /^Fresh milk/ }).click();
  await buttons("Discount").last().click();
  await page.locator("#controlled-discount-value").fill("2");
  await buttons("Apply discount").click();
  await buttons("Hold").click();
  const auth = page.getByRole("dialog", { name: "Manager approval" });
  for (const item of ["Hold", "8.00", "2.00", "Promotion"]) await expect(auth).toContainText(item);
  await auth.locator("#approval-pin").fill("٤٨٤٨");
  await buttons("Approve this action").click();
  await expect(page.getByRole("button", { name: /Resume.*1/ })).toBeEnabled();
  await page.goto("/cash-sessions");
  await buttons("Cash movement").click();
  await page.locator("#drawer-event-amount").fill("۱٫۰۵");
  await page.locator("#drawer-event-reason").fill("Petty cash");
  await page.locator("#drawer-event-note").fill("Coins for change");
  await buttons("Record movement").click();
  for (const item of ["Cash in", "1.05", "Petty cash", "Coins for change"]) await expect(auth).toContainText(item);
  await auth.locator("#approval-pin").fill("4848");
  await buttons("Approve this action").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(108.05);
});
for (const at of ["refund", "renewal", "void", "interrupted", "exchange"] as const) {
  test("manager approval checks the receipt again before offering the terminal · " + at, async ({ page, request }) => {
    const { post, sale, drawer, headers } = await reviewDay(request, page, "/orders");
    const reversing = at === "void" || at === "exchange";
    await page.getByRole("button", { name: reversing ? "Void" : "Return", exact: true }).click();
    const dialog = page.getByRole("dialog");
    if (reversing) await dialog.getByLabel("Void reason").fill("Wrong order");
    else await dialog.getByRole("button", { name: /All remaining/ }).click();
    await dialog.getByRole("button", { name: "Request approval" }).click();
    const auth = page.getByRole("dialog", { name: "Manager approval" });
    const proof = page.getByRole("checkbox", { name: /verified the refund|confirmed the reversal/ });
    const approve = async () => {
      await auth.locator("#approval-pin").fill("4848");
      await auth.getByRole("button", { name: "Approve this action" }).click();
      await expect(auth).toHaveCount(0);
    };
    if (at === "renewal") {
      await page.route("**/staff/approvals", async route => {
        const response = await route.fetch();
        const body = await response.json();
        body.data.expiresAt = new Date(Date.now() + 1400).toISOString();
        await route.fulfill({ response, json: body });
      }, { times: 1 });
      await approve();
      await expect(proof).toBeVisible();
      await expect(dialog.getByRole("alert")).toContainText("Approval expired");
      await expect(proof).toHaveCount(0, { timeout: 1500 });
      await dialog.getByRole("button", { name: "Request approval" }).click();
    }
    await expect(auth).toBeVisible();
    if (at === "exchange") {
      const original = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: sale.items[0].productId, quantity: 1 }],
        payments: [{ method: "cash", amount: 10, tenderedAmount: 10 }] });
      const input = { originalOrderId: original.id, exchangeOrderId: sale.id, mode: "exchange", cashSessionId: drawer.id,
        lines: [{ orderItemId: original.items[0].id, quantity: 1, disposition: "damaged" }], refundMethod: "cash", reasonCode: "defective" };
      const quote = await post("/orders/refunds/quote", input);
      await post("/orders/refunds", { ...input, quoteId: quote.quoteId });
    } else if (reversing) {
      const key = crypto.randomUUID();
      const body = { reason: "Voided at original register", expectedRegisterId: null };
      await post("/orders/" + sale.id + "/card-return", { kind: "void", body }, key);
      await post("/orders/" + sale.id + "/void", { ...body, terminalConfirmed: true }, key);
    } else if (at === "interrupted") {
      await page.route("**/orders/refunds/quote", route => route.abort("failed"), { times: 1 });
    } else {
      const input = { originalOrderId: sale.id, cashSessionId: drawer.id, mode: "refund", reasonCode: "changed_mind",
        lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }], refundMethod: "original" };
      const quote = await post("/orders/refunds/quote", input);
      const key = crypto.randomUUID();
      const body = { ...input, quoteId: quote.quoteId, expectedRegisterId: null };
      if (at === "renewal") {
        const pending = await request.get(base + "/cash-sessions/card-returns", { headers });
        const [claim] = (await pending.json()).data;
        expect(claim.orderId).toBe(sale.id);
        const other = await request.post(base + "/orders/" + sale.id + "/card-return", {
          headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { kind: "refund", body },
        });
        expect(other.status()).toBe(422);
        expect((await other.json()).error.fields.cardReturn).toBeTruthy();
        await post("/cash-sessions/card-returns/" + claim.id + "/resolve", {
          decision: "cancelled", reason: "Cashier stopped. No payout on the terminal.",
          stopped: true, verified: true, cardCents: 0, cashCents: 0,
        });
      }
      await post("/orders/" + sale.id + "/card-return", { kind: "refund", body }, key);
      await post("/orders/refunds", { ...body, terminalConfirmed: true }, key);
    }
    let writes = 0;
    page.on("request", req => { if (req.method() === "POST" && /\/(refunds|void)$/.test(req.url())) writes++; });
    await approve();
    const alert = dialog.getByRole("alert");
    if (at === "interrupted") {
      await expect(alert).toContainText("Couldn’t verify", { timeout: 2500 });
      await expect(proof).toHaveCount(0);
      await dialog.getByRole("button", { name: "Try again" }).click();
      await expect(proof).toBeVisible();
    } else {
      await expect(alert).toContainText("receipt changed", { timeout: 2500 });
      await expect(proof).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: /Confirm refund|Confirm void/ })).toHaveCount(0);
    }
    expect(writes).toBe(0);
    const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
    expect((await stats.json()).data.expectedCash).toBe(at === "interrupted" || at === "exchange" ? 107 : 100);
  });
}

test("an approved card refund blocks another employee from closing the browser drawer", async ({ page, context, request }) => {
  const { session, headers, drawer } = await reviewDay(request, page, "/orders");
  const owner = await context.newPage();
  await visit(owner, session.token, "/cash-sessions");
  const close = owner.getByRole("button", { name: "Close session", exact: true });
  await expect(close).toBeEnabled();
  await page.getByRole("button", { name: "Return", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /All remaining/ }).click();
  await dialog.getByRole("button", { name: "Request approval" }).click();
  const auth = page.getByRole("dialog", { name: "Manager approval" });
  await auth.locator("#approval-pin").fill("4848");
  await auth.getByRole("button", { name: "Approve this action" }).click();
  await dialog.getByRole("checkbox", { name: /verified the refund/ }).check();
  await expect(close).toBeDisabled({ timeout: 2000 });
  await owner.reload();
  await expect(close).toBeDisabled();
  await dialog.getByRole("button", { name: "Confirm refund" }).click();
  await expect(page.getByRole("dialog").filter({ hasText: "RF-" })).toBeVisible();
  await expect(close).toBeEnabled();
  const stats = await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers });
  expect((await stats.json()).data.expectedCash).toBe(100);
});
