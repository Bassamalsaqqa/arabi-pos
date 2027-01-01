import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import { base, shop, visit } from "./shop";
import { checkTill } from "./till-layout";

const sizes = [[320, 568], [360, 740], [390, 844], [412, 915], [600, 800], [768, 1024],
  [800, 600], [1024, 600], [1024, 768], [1280, 720], [1366, 768], [1920, 1080]] as const;

async function till(request: APIRequestContext, page: Page, locale = "en") {
  const session = await request.post(base + "/auth/login", {
    data: { companyCode: "demo-shop", username: "owner", password: "owner123" },
  });
  expect(session.ok()).toBeTruthy();
  const { token } = (await session.json()).data;
  const headers = { Authorization: "Bearer " + token, Accept: "application/json" };
  const current = await request.get(base + "/cash-sessions/current", { headers });
  if (!(await current.json()).data) {
    const opened = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 } });
    expect(opened.ok()).toBeTruthy();
  }
  const result = await request.get(base + "/products/find-by-code?code=000003", { headers });
  let water = (await result.json()).data;
  if (!water) {
    const categories = await request.get(base + "/categories", { headers });
    const fixture = await request.post(base + "/products", { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: {
      name: "Mineral Water", nameAr: "مياه معدنية", barcode: "000003", sku: "TILL-03",
      price: 3, cost: 1, unit: "piece", productType: "retail_item", modifierGroupIds: [],
      trackStock: true, active: true, stockQty: 100, lowStockThreshold: 2, categoryId: (await categories.json()).data[0].id,
    } });
    expect(fixture.ok()).toBeTruthy();
    water = (await fixture.json()).data;
  }
  await page.addInitScript(({ token, locale }) => {
    localStorage.setItem("pos.locale", locale);
    sessionStorage.setItem("pos.remote.merchant-token", token);
  }, { token, locale });
  await page.goto("/pos");
  await expect(page.locator(".till-products")).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Mineral Water|مياه معدنية) / })).toBeVisible();
  await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
  return { water, headers };
}

async function scan(page: Page, code = "000003") {
  const search = page.locator(".till-products input").first();
  await search.fill(code);
  await search.press("Enter");
}

async function startCashier(request: APIRequestContext, page: Page, locale: "ar" | "en") {
  const { owner, headers } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const username = "sara", password = "counter-user433";
  await post("/users", { name: "سارة", username, role: "cashier", password });
  await post("/products", { name: "Mineral Water", nameAr: "مياه معدنية", barcode: "000003", sku: "TILL-03", price: 3,
    unit: "piece", trackStock: true, active: true, stockQty: 100 });
  await post("/cash-sessions", { openingFloat: 0 });
  const session = await post("/auth/login", { companyCode: owner.companyCode, username, password });
  expect(session.user.role).toBe("cashier");
  await visit(page, session.token, "/pos", locale);
  await expect(page.getByRole("button", { name: /^(Mineral Water|مياه معدنية) / })).toBeVisible();
}

for (const locale of ["ar", "en"] as const) {
  test(`${locale} cashier corrects the last scan and asks for help without losing the ticket`, async ({ page, request }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: 390, height: 844 });
    await startCashier(request, page, locale);
    const writes: string[] = [];
    page.on("request", req => {
      if (req.method() !== "GET" && /\/(products|orders)(\/|$)/.test(req.url())) writes.push(req.method());
    });
    const search = page.locator(".till-search input");
    await scan(page);
    await scan(page);
    const added = page.getByTestId("ticket-add");
    await expect(added).toContainText(/2|٢/);
    await page.getByRole("button", { name: ar ? "تراجع عن المسح" : "Undo scan" }).click();
    await expect(search).toBeFocused();
    await scan(page, "009999");
    await expect(page.getByText(ar ? /اطلب مساعدة/ : /Show this code to a manager/)).toBeVisible();
    await expect(page.getByRole("button", { name: ar ? "إضافة منتج" : "Add product" })).toHaveCount(0);
    await expect(search).toHaveValue("009999");
    await page.keyboard.type("000003");
    await page.keyboard.press("Enter");
    await expect(added).toContainText(/2|٢/);
    await expect(search).toHaveValue("");
    expect(writes).toEqual([]);
  });

  test(`${locale} cashier sees items, controls and change at twelve counter sizes`, async ({ page, request }) => {
    test.setTimeout(100_000);
    const requests: string[] = [];
    page.on("request", r => requests.push(r.url()));
    await startCashier(request, page, locale);
    await scan(page, "٠٠٠٠٠٣");
    await expect(page.getByTestId("ticket-lines")).toContainText(locale === "ar" ? "مياه معدنية" : "Mineral Water");
    expect(requests.some(url => /\/(reports\/|customers\b|products\/find-by-code|stats\b)/.test(url))).toBe(false);
    for (const [width, height] of sizes) {
      await test.step(`${width}×${height}`, async () => {
        await page.setViewportSize({ width, height });
        await checkTill(page);
        const cash = page.locator("#cash-received");
        await cash.fill("۱۰٫۰۰");
        await expect(cash).toHaveValue("10.00");
        const change = page.getByTestId("change-due");
        await expect(change).toContainText("7.00");
        await expect(change).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".till-line-actions > div > bdi")).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".pos-action-primary")).toBeEnabled();
        expect(await page.locator(".till-payment").evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        if (process.env.POS_EVIDENCE_DIR) {
          await page.screenshot({ path: `${process.env.POS_EVIDENCE_DIR}/ticket-${locale}-${width}x${height}.png` });
        }
      });
    }
  });
}

test("lost confirmation recovers the posted receipt after reload and allows a distinct identical sale", async ({ page, request }) => {
  const { water, headers } = await till(request, page);
  let posted: string | undefined;
  let count = 0;
  await page.route("**/api/v1/orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    count++;
    const result = await route.fetch();
    expect(result.status()).toBe(201);
    if (!posted) {
      posted = (await result.json()).data.receiptNumber;
      return route.abort("failed");
    }
    return route.fulfill({ response: result });
  });
  await page.route("**/orders/checkout-result?*", route => route.abort("failed"));
  await scan(page);
  await page.getByRole("button", { name: "Exact amount" }).click();
  await page.keyboard.press("F8");
  await expect(page.getByRole("dialog")).toContainText("Sale awaiting confirmation");
  const saved = await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.endsWith(".pending"))?.[1]);
  expect(JSON.parse(saved!).items[0].productId).toEqual(water.id);
  expect(saved).not.toMatch(/approvalToken|password|pin|merchant-token|totalDebt|address|cost/i);
  await page.keyboard.press("F8");
  expect(count).toBe(1);
  await page.unroute("**/orders/checkout-result?*");
  await page.reload();
  await expect(page.locator("[data-receipt]")).toContainText(posted!);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".pending")))).toHaveLength(0);
  expect(count).toBe(1);
  await page.keyboard.press("Escape");
  await scan(page);
  await page.getByRole("button", { name: "Exact amount" }).click();
  await page.locator(".pos-action-primary").dblclick();
  await expect(page.locator("[data-receipt]")).toBeVisible();
  await expect(page.locator("[data-receipt]")).not.toContainText(posted!);
  expect(count).toBe(2);
  const stock = await request.get(base + "/products/find-by-code?code=000003", { headers });
  expect((await stock.json()).data.stockQty).toBe(water.stockQty - 2);
});

test("a split locks edits, requires external confirmation and survives reload", async ({ page, request }) => {
  await till(request, page);
  await scan(page);
  await page.getByRole("button", { name: "Other methods" }).click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "Card", exact: true }).click();
  await modal.locator("#split-amount").fill("1.05");
  const record = modal.getByRole("button", { name: /Record payment/ });
  await expect(record).toBeDisabled();
  await modal.getByLabel(/Terminal reference/).fill("E2E-1234");
  await modal.getByRole("checkbox").click();
  await record.click();
  await expect(page.getByRole("button", { name: "Hold", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Clear ticket" })).toBeDisabled();
  await page.reload();
  await expect(page.getByTestId("ticket-lines")).toContainText("1.05");
  await page.locator("#cash-received").fill("2");
  await expect(page.getByTestId("change-due")).toContainText("0.05");
  await page.locator("#cash-received").press("F8");
  await expect(page.locator("[data-receipt]")).toContainText("E2E-1234");
  await expect(page.locator("[data-receipt]")).toContainText("1.95");
});

test("F2 moves focus from cash to visible search synchronously and opens hidden search on a short phone", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startCashier(request, page, "ar");
  await scan(page);
  const cash = page.locator("#cash-received");
  const search = page.locator(".till-products [data-barcode]");
  await expect(cash).toBeEnabled();
  await cash.focus();
  await page.keyboard.type("١٫٠٥");
  await expect(cash).toHaveValue("1.05");
  await expect(search).toBeVisible();
  await expect(cash).toBeFocused();

  // Sample focus before a frame can run between Playwright keyboard calls.
  const focusAfterF2 = await cash.evaluate(input => {
    const key = new KeyboardEvent("keydown", { key: "F2", code: "F2", bubbles: true, cancelable: true });
    input.dispatchEvent(key);
    return { handled: key.defaultPrevented, search: document.activeElement?.matches(".till-products [data-barcode]") };
  });
  expect(focusAfterF2).toEqual({ handled: true, search: true });
  await page.keyboard.press("7");
  await expect(search).toHaveValue("7");
  await expect(cash).toHaveValue("1.05");

  await page.setViewportSize({ width: 568, height: 320 });
  await page.getByTestId("show-pay").click();
  await expect(search).toBeHidden();
  await cash.focus();
  await expect(cash).toBeFocused();
  await page.keyboard.press("F2");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("7");
  await expect(cash).toHaveValue("1.05");
});

test("a scanner suffix must never confirm a sale or replace tender and notes", async ({ page, request }) => {
  await till(request, page);
  let sales = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/v1/orders")) sales++;
  });
  await scan(page);
  const received = page.locator("#cash-received");
  await received.focus();
  await page.keyboard.type("000003");
  await page.keyboard.press("Enter");
  await expect(received).toHaveValue("", { timeout: 1500 });
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await page.keyboard.press("F2");
  await expect(page.locator(".till-products input").first()).toBeFocused();
  await page.keyboard.type("000003");
  await page.keyboard.press("Enter");
  await expect(page.locator(".till-amounts")).toContainText("6.00");
  // A scanner rollback must not leave the scanned digits as a previous payment.
  const saved = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(name => name.endsWith(".counter.draft"))!;
    const ticket = JSON.parse(sessionStorage.getItem(key)!);
    return {
      quantities: ticket.lines.map((line: { quantity: number }) => line.quantity),
      cash: ticket.cashText, previous: ticket.priorCashText, payments: ticket.payments,
      journal: Object.keys(localStorage).some(name => name.endsWith(".accepted") || name.includes(".cash-return.")),
    };
  });
  expect(saved).toEqual({ quantities: [2], cash: "", previous: undefined, payments: [], journal: false });
  await page.getByRole("button", { name: /note/i }).click();
  const note = page.getByRole("dialog").locator("textarea");
  await note.fill("keep this");
  await page.keyboard.type("000003");
  await page.keyboard.press("Enter");
  await expect(note).toHaveValue("keep this");
  await page.keyboard.press("F8");
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(sales).toBe(0);
});

test("a lost hold acknowledgement cannot leave an editable second copy", async ({ page, request }) => {
  const { headers } = await till(request, page);
  const keys = new Set<string>();
  let heldId: string | undefined;
  await page.route("**/api/v1/held-orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    keys.add(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const held = (await response.json()).data;
    expect(held.items[0].scannedCodes).toEqual(["000003"]);
    heldId = held.id;
    return route.abort("failed");
  });
  await scan(page);
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Confirm held ticket", { timeout: 2500 });
  await page.unroute("**/api/v1/held-orders");
  page.on("request", request => {
    if (request.url().endsWith("/api/v1/held-orders") && request.method() === "POST") keys.add(request.headers()["idempotency-key"]);
  });
  await page.reload();
  await expect(page.getByTestId("ticket-lines")).not.toContainText("Mineral Water");
  await expect(page.getByRole("button", { name: /Resume.*1/ })).toBeEnabled();
  expect(keys.size).toBe(1);
  await page.getByRole("button", { name: /Resume/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: /Resume/ }).first().click();
  await page.getByRole("button", { name: "Exact amount" }).click();
  const issued = page.waitForRequest(request => request.url().endsWith("/api/v1/orders") && request.method() === "POST");
  await page.locator(".pos-action-primary").click();
  expect((await issued).postDataJSON().items[0].scannedCodes).toEqual(["000003"]);
  await expect(page.locator("[data-receipt]")).toBeVisible();
  const after = await request.get(base + "/held-orders", { headers });
  expect((await after.json()).data.map((h: { id: string }) => h.id)).not.toContain(heldId);
});

test("one recorded payment cannot be reused in a second tab", async ({ page, request, context }) => {
  const { water, headers } = await till(request, page);
  await scan(page);
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Card", exact: true }).click();
  await dialog.getByLabel(/Terminal reference/).fill("E2E-single");
  await dialog.getByRole("checkbox").click();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  const other = await context.newPage();
  await other.addInitScript(token => sessionStorage.setItem("pos.remote.merchant-token", token), headers.Authorization.slice(7));
  await other.goto("/pos");
  await expect(other.locator(".pos-action-primary")).toBeEnabled();
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toContainText("E2E-single");
  await expect(other.locator(".pos-action-primary")).toBeDisabled();
  await other.keyboard.press("F8");
  const stock = await request.get(base + "/products/find-by-code?code=000003", { headers });
  expect((await stock.json()).data.stockQty).toBe(water.stockQty - 1);
  await other.close();
});

test("cashier keeps the decimal, cents and focus from the first key through a reload", async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startCashier(request, page, "ar");
  await scan(page);
  const cash = page.locator("#cash-received");
  await expect(cash).toBeEnabled();
  for (const amount of ["0.01", "1.05", "10.00", "105.90"]) {
    await cash.fill("");
    let typed = "";
    for (const key of amount) {
      typed += key;
      await page.keyboard.press(key);
      await expect(cash).toBeFocused();
      await expect(cash).toHaveValue(typed);
    }
    await page.reload();
    await expect(cash).toHaveValue(amount);
  }
  await expect(page.getByTestId("change-due")).toContainText("102.90");
});
