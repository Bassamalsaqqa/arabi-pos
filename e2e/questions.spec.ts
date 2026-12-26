import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { capture } from "./platform";
import { expectSearchHint } from "./search-hint";
import { base, shop, visit } from "./shop";

const path = "/reports/questions";
const open = (page: Page) => page.getByRole("button", { name: /اسأل المحل|Ask the shop/ });
const reply = (page: Page) => page.getByTestId("shop-answer");
const ask = (page: Page, question: string) => page.getByRole("button", { name: question, exact: true }).click();

async function fixture(request: APIRequestContext, enable = true) {
  const { headers, session, owner } = await shop(request, "blank");
  const post = async (url: string, data: object) => {
    const response = await request.post(base + url, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const settings = base + "/store/settings?editor=1";
  const configure = async (enabled: boolean, blind = false) => {
    const { settings: next, revision } = (await (await request.get(settings, { headers })).json()).data;
    next.operations.ownerQuestions = enabled;
    next.cashControl.blindClose = blind;
    const saved = await request.patch(settings, { headers, data: { settings: next, revision } });
    expect(saved.ok(), await saved.text()).toBe(true);
  };
  if (enable) await configure(true);
  return { headers, session, post, owner, configure };
}

async function postSaleAndReturn(post: Awaited<ReturnType<typeof fixture>>["post"]) {
  const drawer = await post("/cash-sessions", { openingFloat: 45 });
  const category = await post("/categories", { name: "Dairy", nameAr: "ألبان" });
  const product = { price: 10, cost: 4, unit: "piece", productType: "retail_item", modifierGroupIds: [], active: true,
    trackStock: true, lowStockThreshold: 1, categoryId: category.id };
  const milk = await post("/products", { ...product, stockQty: 10, name: "Milk", nameAr: "لبن" });
  await post("/products", { ...product, stockQty: 0, soldOut: true, name: "Unavailable", nameAr: "متوقف" });
  const sale = await post("/orders", { items: [{ productId: milk.id, quantity: 10, modifiers: [] }], cashSessionId: drawer.id,
    payments: [{ method: "cash", amount: 100, tenderedAmount: 100, changeAmount: 0 }] });
  const refund = { originalOrderId: sale.id, cashSessionId: drawer.id,
    lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }],
    refundMethod: "cash", reasonCode: "changed_mind", mode: "refund" };
  const quote = await post("/orders/refunds/quote", refund);
  await post("/orders/refunds", { ...refund, quoteId: quote.quoteId });
}

test("owner opts in on a phone and opens one reconciled Arabic answer and its exact stock report", async ({ page, request }) => {
  const { session, post } = await fixture(request, false);
  await postSaleAndReturn(post);

  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/", "ar");
  await expect(page.getByRole("main")).toContainText("90.00");
  await expect(open(page)).toHaveCount(0);
  await page.goto("/settings");
  const toggle = page.getByRole("switch", { name: "اسأل المحل" });
  await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 3100 });
  await toggle.click();
  const saved = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().includes("/store/settings"));
  await ask(page, "حفظ التغييرات");
  expect((await saved).ok()).toBe(true);
  await page.goto("/");
  await open(page).click();
  const panel = page.getByRole("region", { name: "اسأل المحل" });
  await expect(panel.getByRole("button", { name: /؟$/ })).toHaveCount(4);
  await ask(page, "قديش بعنا اليوم؟");
  await expect(reply(page)).toContainText("صافي المبيعات");
  await expect(reply(page)).toContainText("90.00");
  await expect(reply(page)).toContainText("10.00");
  await expect(reply(page)).toContainText("رام الله");
  await capture(page, "questions-sales-ar");
  expect(await accessibilityFailures(page)).toEqual([]);
  await ask(page, "كم لازم يكون بالدرج؟");
  await expect(reply(page)).toContainText("135.00");
  await expect(reply(page)).not.toContainText("90.00");
  await expect(reply(page).getByRole("link")).toHaveAttribute("href", "/cash-sessions");
  await ask(page, "مين عليه دين؟");
  await expect(reply(page)).toContainText("0");
  await expect(reply(page).getByRole("link")).toHaveAttribute("href", "/customer-debts");
  await ask(page, "شو قرب يخلص؟");
  await expect(reply(page)).toContainText("لبن بقي 1");
  await expect(reply(page)).not.toContainText("متوقف");
  await reply(page).getByRole("link", { name: "عرض التقرير" }).click();
  await expect(page).toHaveURL(/products\?lowStock=sellable/);
  await expect(page.getByRole("main")).toContainText("لبن");
  await expect(page.getByRole("main")).not.toContainText("متوقف");
});

for (const locale of ["ar", "en"] as const) {
  test("total sales separate returns and net on a narrow phone · " + locale, async ({ page, request }) => {
    const { session, post, headers } = await fixture(request);
    await postSaleAndReturn(post);
    await page.setViewportSize({ width: 320, height: 640 });
    const gross = "\u2066100.00 ₪\u2069";
    const returns = "\u206610.00 ₪\u2069";
    const net = "\u206690.00 ₪\u2069";
    const ar = locale === "ar";
    await visit(page, session.token, "/", locale);
    await open(page).click();
    const field = page.getByRole("textbox", { name: ar ? "سؤالك" : "Your question" });
    const submit = async (question: string) => {
      await field.fill(question);
      const response = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === "POST");
      await field.press("Enter");
      return (await (await response).json()).data;
    };
    await expectSearchHint(field, ar ? "سؤالك" : "Your question");
    const answer = await submit(ar ? "شو إجمالي مبيعات اليوم؟" : "What were total sales today?");
    const daily = await request.get(base + "/reports/daily?date=" + answer.range.from, { headers });
    expect((await daily.json()).data.summary).toMatchObject({ grossSales: 100, refundAmount: 10, netSales: 90 });
    const before = ar ? "المبيعات قبل المرتجعات " + gross : "Sales before returns " + gross;
    const returned = ar ? "المرتجعات " + returns : "Returns " + returns;
    const after = ar ? "صافي المبيعات " + net : "Net sales " + net;
    const message = reply(page).locator("p").first();
    await expect.poll(() => message.innerText()).toBe([before, returned, after].join("\n"));
    await expect(reply(page).getByRole("link")).toHaveAttribute("href", "/reports?from=" + answer.range.from + "&to=" + answer.range.to);
    expect(await reply(page).evaluate(el => getComputedStyle(el).direction)).toBe(ar ? "rtl" : "ltr");
    expect(await reply(page).evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    await capture(page, "questions-totals-" + locale);
    await submit(ar ? "شو مبيعات اليوم قبل المرتجعات؟" : "Gross sales today?");
    await expect(message).toHaveText(before);
    await submit(ar ? "صافي المبيعات اليوم" : "Net sales today?");
    await expect(message).toHaveText(ar ? "صافي المبيعات " + net + " بعد إرجاع " + returns + "."
      : "Net sales were " + net + " after " + returns + " in refunds.");
  });
}

test("questions load only when opened, lose their answer on language change and link to yesterday in local time", async ({ page, request }) => {
  const { session, headers } = await fixture(request);
  const urls: string[] = [];
  page.on("request", req => { if (req.url().includes("ShopQuestions") || req.url().includes(path)) urls.push(req.url()); });
  await page.setViewportSize({ width: 1440, height: 860 });
  await visit(page, session.token, "/pos");
  await expect(page.getByTestId("counter-identity").or(page.getByRole("main")).last()).toBeVisible();
  await expect(open(page)).toHaveCount(0);
  await page.goto("/");
  await expect(open(page)).toBeVisible({ timeout: 3100 });
  expect(urls).toEqual([]);
  await open(page).click();
  await ask(page, "Sales today?");
  await expect(reply(page)).toContainText("Net sales were");
  await expect(reply(page)).toContainText("0.00");
  await ask(page, "العربية");
  await expect(reply(page)).toHaveCount(0);
  await ask(page, "قديش بعنا اليوم؟");
  await expect(reply(page)).toContainText("صافي المبيعات");
  await ask(page, "English");
  await expect(reply(page)).toHaveCount(0);
  const field = page.getByRole("textbox", { name: "Your question" });
  await field.fill("how much did we sell yesterday?");
  const response = page.waitForResponse(r => r.url().endsWith(path));
  await field.press("Enter");
  const answer = (await (await response).json()).data;
  expect(answer.period).toBe("yesterday");
  expect(urls.filter(url => url.includes(path))).toHaveLength(3);
  expect(urls.every(url => !url.includes("yesterday"))).toBeTruthy();
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("how much did we sell");
  await expect(reply(page)).toContainText("Ramallah");
  await capture(page, "questions-sales-en");
  const daily = await request.get(base + "/reports/daily?date=" + answer.range.from, { headers });
  expect((await daily.json()).data.summary.netSales * 100).toEqual(answer.value);
  await reply(page).getByRole("link", { name: "View report" }).click();
  await expect(page).toHaveURL(new RegExp("reports\\?from=" + answer.range.from + "&to=" + answer.range.to));
});

test("a blind drawer, a timeout, a wrong branch and a rate limit never leave the last figure on screen", async ({ page, request }) => {
  const { session, post, configure } = await fixture(request);
  await post("/cash-sessions", { openingFloat: 47.1 });
  await visit(page, session.token, "/");
  await expect(open(page)).toBeVisible({ timeout: 3100 });
  await open(page).click();
  await ask(page, "Expected cash");
  await expect(reply(page)).toContainText("47.10");
  await configure(true, true);
  await ask(page, "Expected cash");
  const panel = page.getByRole("region", { name: "Ask the shop" });
  await expect(panel.getByRole("alert")).toContainText(/permission|private/);
  await expect(panel).not.toContainText("47.10");
  await page.route("**" + path, route => route.abort("timedout"), { times: 1 });
  await ask(page, "Sales today?");
  await expect(panel.getByRole("alert")).toContainText(/answer/);
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(reply(page)).toContainText("0.00");
  await page.route("**" + path, route => route.fulfill({ json: { data: { storeId: "disconnected", message: "Private figure 62.44" } } }), { times: 1 });
  await ask(page, "Low stock?");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel).not.toContainText("62.44");
  await page.route("**" + path, route => route.fulfill({ status: 429, json: { error: { code: "too_many_requests" } } }), { times: 1 });
  await ask(page, "Who owes money?");
  await expect(panel.getByRole("alert")).toContainText(/minute/);
  await expect(reply(page)).toHaveCount(0);
  await open(page).click();
  await expect(panel).toHaveCount(0);
});

test("uncertain questions clarify without an amount, closing aborts reads and disabled owners lose access", async ({ page, request }) => {
  const { session, configure } = await fixture(request);
  await page.setViewportSize({ width: 320, height: 568 });
  await visit(page, session.token, "/", "ar");
  await open(page).click();
  const field = page.getByRole("textbox", { name: "سؤالك" });
  await field.fill("قديش بعنا اليوم وامبارح؟");
  await field.press("Enter");
  await expect(reply(page)).toContainText("اختر سؤالًا واحدًا");
  await expect(reply(page)).not.toContainText("₪");
  await expect(reply(page).getByRole("link")).toHaveCount(0);
  await field.fill("احذف الفواتير");
  await field.press("Enter");
  await expect(reply(page)).toContainText("ملخّصات فقط");
  await capture(page, "questions-unsupported-ar");
  let send!: () => void;
  const deferred = new Promise<void>(resolve => { send = resolve; });
  await page.route("**" + path, async route => {
    const response = await route.fetch();
    await deferred;
    await route.fulfill({ response });
  }, { times: 1 });
  const started = page.waitForRequest(r => r.url().endsWith(path));
  const cancelled = page.waitForEvent("requestfailed", r => r.url().endsWith(path));
  await ask(page, "قديش بعنا اليوم؟");
  await started;
  await page.keyboard.press("Escape");
  await expect(open(page)).toBeFocused();
  await open(page).click();
  send();
  await cancelled;
  await expect(reply(page)).toHaveCount(0);
  await configure(false);
  await ask(page, "مين عليه دين؟");
  await expect(page.getByRole("region", { name: "اسأل المحل" }).getByRole("alert")).toContainText("محجوبة");
  await page.reload();
  await expect(page.getByRole("main")).toContainText("صافي المبيعات");
  await expect(open(page)).toHaveCount(0);
});

test("a manager can read the dashboard but never sees owner questions, even for an enabled branch", async ({ page, request }) => {
  const { owner, post } = await fixture(request);
  const login = { companyCode: owner.companyCode, username: "shift", password: "test-staff-46321" };
  await post("/users", { username: login.username, password: login.password, name: "مدير الفرع", role: "manager" });
  const auth = await request.post(base + "/auth/login", { data: login });
  expect(auth.ok()).toBe(true);
  const calls: string[] = [];
  page.on("request", req => { if (req.url().includes("ShopQuestions") || req.url().includes(path)) calls.push(req.url()); });
  await visit(page, (await auth.json()).data.token, "/", "ar");
  await expect(page.getByRole("main")).toContainText("صافي المبيعات");
  await expect(open(page)).toHaveCount(0);
  expect(calls).toEqual([]);
});
