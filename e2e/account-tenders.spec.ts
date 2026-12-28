import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { base, billing, shop, visit } from "./shop";
import { capture } from "./platform";
import { pause } from "./till";

const other = (page: Page) => page.getByRole("button", { name: /Other methods|طرق أخرى/ });
const dialog = (page: Page) => page.getByRole("dialog");
const record = (page: Page) => dialog(page).getByRole("button", { name: /Record payment|تسجيل الدفعة/ });
const addToAccount = (page: Page) => dialog(page).getByRole("button", { name: /Add to account|سجّل عالحساب/ });
const person = { name: "Aya", phone: "0590000111", creditLimit: 4, paymentTermsDays: 14 };
const customer = (page: Page) => dialog(page).getByRole("button", { name: /0590000111/ });

async function ticket(request: APIRequestContext, page: Page, credit = 0, locale: "en" | "ar" = "en", phone = locale === "ar") {
  const { headers, owner, session } = await shop(request, "blank");
  const post = async (url: string, data: object) => {
    const response = await request.post(base + url, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const get = async (url: string) => {
    const response = await request.get(base + url, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const first = await post("/customers", person);
  const second = await post("/customers", { ...person, phone: "0590000222" });
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Dairy" });
  const product = { unit: "piece", productType: "retail_item", modifierGroupIds: [], active: true,
    trackStock: true, lowStockThreshold: 1, stockQty: 20, cost: 1, categoryId: category.id };
  await post("/products", { ...product, price: 10, name: "Milk", nameAr: "لبن" });
  const cashSessionId = drawer.id;
  const order = (productId: string, amount: number, redeem = false) => post("/orders", {
    cashSessionId, items: [{ productId, quantity: 1, modifiers: [] }],
    ...(redeem ? { customerId: first.id, payments: [{ method: "store_credit", customerId: first.id, amount }] }
      : { payments: [{ method: "cash", amount, tenderedAmount: amount, changeAmount: 0 }] }),
  });
  const creditRefund = async (sale: { id: string; items: { id: string }[] }, customerId: string) => {
    const body = { cashSessionId, originalOrderId: sale.id, customerId, refundMethod: "store_credit", mode: "refund",
      reasonCode: "changed_mind", reason: "Customer asked for credit",
      lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }] };
    const quote = await post("/orders/refunds/quote", body);
    return post("/orders/refunds", { ...body, quoteId: quote.quoteId });
  };
  const bread = credit ? await post("/products", { ...product, price: credit, name: "Bread" }) : null;
  if (bread) await creditRefund(await order(bread.id, credit), first.id);
  const employee = { username: "till", password: "staff-test-87654" };
  const cashier = await post("/users", { ...employee, name: "Noor", role: "cashier" });
  const login = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
  if (phone) await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, login.token, "/pos", locale);
  await page.getByRole("button", { name: /^(Milk|لبن) / }).click();
  if (phone) await page.getByTestId("show-ticket").click();
  await expect(other(page)).toBeEnabled();
  const account = (id = first.id) => get("/customers/" + id);
  const stats = () => get("/cash-sessions/" + drawer.id + "/stats");
  return { first, second, headers, post, get, cashier, account, stats, creditRefund, session, cashierToken: login.token,
    spend: () => order(bread.id, credit, true) };
}

async function choose(page: Page, method: "debt" | "store_credit", pick = true) {
  await other(page).click();
  await dialog(page).getByRole("button", {
    name: method === "debt" ? /^(On account|آجل)$/ : /^(Store credit|رصيد المتجر)$/,
  }).click();
  if (pick) {
    await expect(method === "debt" ? addToAccount(page) : record(page)).toBeDisabled();
    await customer(page).click();
  }
  await expect(dialog(page).getByText("Aya", { exact: true })).toBeVisible();
}

async function apply(page: Page, amount: string, method: "debt" | "store_credit" | "cash" = "debt") {
  await page.locator("#split-amount").fill(amount);
  await (method === "debt" ? addToAccount(page) : record(page)).click();
  await expect(dialog(page)).toHaveCount(0);
}

async function remove(page: Page) {
  await dialog(page).getByRole("button", { name: /^Remove / }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

for (const decision of ["cancel", "switch method", "remove last part"] as const) {
  test("a tentative customer never receives a later cash refund · " + decision, async ({ request, page }) => {
    const { second, account, creditRefund } = await ticket(request, page);
    await choose(page, "debt");
    if (decision === "remove last part") {
      await apply(page, "4");
      await page.reload();
      await other(page).click();
      await remove(page);
    }
    if (decision === "switch method") {
      await dialog(page).getByRole("button", { name: "Cash", exact: true }).click();
      await apply(page, "10", "cash");
    } else {
      await page.keyboard.press("Escape");
      await page.locator("#cash-received").fill("10");
    }
    const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
    await page.locator(".pos-action-primary").click();
    const sale = (await (await response).json()).data;
    expect(sale.customerId).toBeNull();
    await creditRefund(sale, second.id);
    expect((await account()).customer.storeCreditBalance).toBe(0);
    expect((await account(second.id)).customer.storeCreditBalance).toBe(10);
  });
}

for (const method of ["debt", "store_credit"] as const) {
  test("a stale customer split blocks further cash and terminal confirmation · " + method, async ({ request, page }) => {
    const { headers, first, spend } = await ticket(request, page, method === "debt" ? 0 : 6);
    await choose(page, method);
    await apply(page, method === "debt" ? "4" : "6", method);
    if (method === "debt") {
      const result = await request.patch(base + "/customers/" + first.id, { headers, data: { ...person, creditLimit: 3.99 } });
      expect(result.ok(), await result.text()).toBeTruthy();
    } else await spend();
    const read = page.waitForResponse(r => r.url().includes("/customers?") && r.url().includes(first.id));
    await page.reload();
    expect((await read).ok()).toBeTruthy();
    await other(page).click();
    await expect(dialog(page).getByRole("checkbox")).not.toBeVisible({ timeout: 1600 });
    await expect(dialog(page).getByRole("alert")).toContainText(/credit|balance/);
    await page.keyboard.press("Escape");
    await expect(page.locator("#cash-received")).toBeDisabled();
    await expect(page.locator(".cash-chip").first()).toBeDisabled();
    await other(page).click();
    await remove(page);
    await expect(dialog(page).getByRole("checkbox")).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.locator("#cash-received")).toBeEnabled();
  });
}

for (const action of ["Complete sale", "Hold"]) {
  test("a new discount approval rule applies to the preserved ticket on retry · " + action, async ({ page, request }) => {
    const { post, get, headers, account, stats } = await ticket(request, page);
    await post("/users", { name: "Supervisor", password: "staff-test-54321", pin: "4848", username: "lead", role: "manager" });
    await page.getByRole("button", { name: "Discount", exact: true }).last().click();
    await page.locator("#controlled-discount-value").fill("0.50");
    await dialog(page).getByRole("button", { name: "Apply discount" }).click();
    const sale = action === "Complete sale";
    if (sale) {
      await choose(page, "debt");
      await apply(page, "4");
      await page.locator("#cash-received").fill("5.50");
    }
    const { settings, revision } = await get("/store/settings?editor=1");
    settings.operations.permissionMode = "manager_pin_optional";
    const updated = await request.patch(base + "/store/settings", { headers, data: { settings, revision } });
    expect(updated.ok(), await updated.text()).toBeTruthy();
    const refused = page.waitForResponse(r => r.status() === 422 && r.request().method() === "POST");
    const submit = page.getByRole("button", { name: action });
    await submit.click();
    expect((await (await refused).json()).error.fields).toHaveProperty("approval");
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    await submit.click();
    const approval = page.getByRole("dialog", { name: "Manager approval" });
    await expect(approval).toContainText("9.50", { timeout: 5000 });
    await approval.locator("#approval-pin").fill("٤٨٤٨");
    await approval.getByRole("button", { name: "Approve this action" }).click();
    if (sale) {
      await expect(page.locator("[data-receipt]")).toContainText("9.50");
      expect(await stats()).toMatchObject({ orders: 1, expectedCash: 5.5 });
      expect((await account()).movements).toHaveLength(1);
      expect((await account()).customer.totalDebt).toBe(4);
    } else {
      await expect(page.getByRole("button", { name: /Resume.*1/ })).toBeEnabled();
      expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    }
  });
}

test("a cashier can intentionally link a customer to cash after distinguishing identical names", async ({ request, page }) => {
  const { first } = await ticket(request, page);
  await other(page).click();
  await dialog(page).getByRole("button", { name: "Link a customer", exact: true }).click();
  await customer(page).click();
  await expect(dialog(page)).toContainText("0590000111");
  await dialog(page).getByRole("button", { name: "Link to ticket" }).click();
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await expect(page.getByTestId("ticket-lines")).toContainText("0590000111");
  await page.locator("#cash-received").fill("10");
  const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
  await page.keyboard.press("F8");
  expect((await (await response).json()).data.customerId).toBe(first.id);
});

for (const locale of ["ar", "en"] as const) {
  for (const scenario of ["cash-debt", "card-credit", "debt", "credit", "removed"] as const) {
    test("paused ticket and manager review show only recorded methods · " + scenario + " · " + locale, async ({ page, request }) => {
      const ar = locale === "ar";
      const credit = scenario === "card-credit" || scenario === "credit";
      const cash = scenario === "cash-debt" || scenario === "removed";
      const card = scenario === "card-credit";
      const method = credit ? "store_credit" : "debt";
      const { account, stats, session, cashierToken } = await ticket(request, page, credit ? 4 : 0, locale, false);
      const change = await billing(request, session.tenant.id);
      const before = await stats();
      const customerBefore = await account();
      if (cash || card) {
        await other(page).click();
        await dialog(page).getByRole("button", { name: cash ? /^(Cash|نقداً)$/ : /^(Card|بطاقة)$/ }).click();
        await page.locator("#split-amount").fill("6");
        if (card) await dialog(page).getByRole("checkbox").check();
        await record(page).click();
      }
      await choose(page, method);
      await apply(page, "4", method);
      await other(page).click();
      await dialog(page).getByRole("button", { name: /^(Remove|إزالة) .*4\.00/ }).click();
      const warning = page.getByRole("alertdialog");
      await expect(warning).toBeVisible();
      if (scenario === "removed") {
        await warning.getByRole("button", { name: /^(Remove|إزالة)$/ }).click();
        await expect(warning).toHaveCount(0);
      }
      await change("pause");
      await page.setViewportSize({ width: 360, height: 740 });
      await page.reload();
      const review = page.getByRole("status").filter({ hasText: "10.00" });
      await expect(review).toBeVisible();
      await capture(page, "register-" + scenario + "-" + locale);
      const checkEntries = async (panel: Locator) => {
        if (cash || card) {
          await expect(panel.getByText(cash ? /^(Cash|نقداً).*6\.00/ : /^(Card|بطاقة).*6\.00/)).toBeVisible();
          await expect(panel).toContainText(cash ? /Never return cash twice|لا تُعد النقد مرتين/ : /Never reverse a charge twice|لا تُكرّر إلغاء العملية/);
        }
        if (!cash) await expect(panel).not.toContainText(/cash received|return cash|نقد/i);
        if (!card) await expect(panel).not.toContainText(/terminal|card charge|بطاقة/i);
        if (scenario === "removed") {
          await expect(panel).not.toContainText(/4\.00|On account|آجل|unconfirmed|لم تتأكّد/);
        } else {
          await expect(panel.getByText(credit ? /^(Store credit|رصيد المتجر).*4\.00/ : /^(On account|آجل).*4\.00/)).toBeVisible();
          await expect(panel).toContainText(ar ? "لا تدفع له هذا المبلغ" : "No payout for this amount");
          await expect(panel).toContainText(ar ? "لم تتأكّد إزالة هذا المبلغ" : "Removal of this amount is unconfirmed");
        }
      };
      await expect(review).toContainText(ar ? "مراجعة الفاتورة" : "Review ticket");
      await expect(review).not.toContainText(/received money|returned or partial|مبلغ مستلم|لردّ المبلغ/i);
      await checkEntries(review);
      await visit(page, session.token, "/cash-sessions", locale);
      await page.getByRole("button", { name: ar ? "مراجعة فواتير الجهاز" : "Review tickets on this device" }).click();
      const manager = dialog(page);
      await expect(manager.getByRole("checkbox")).toBeVisible();
      await capture(page, "manager-" + scenario + "-" + locale);
      await checkEntries(manager);
      const attestation = cash ? /cash received was returned once|نقد استُلم أُعيد مرة واحدة/
        : card ? /card charge was reversed once|خصم على البطاقة أُلغيت مرة واحدة/
        : /balance is unchanged and no payment was taken|رصيد الزبون لم يتغيّر ولم تُستلم أي دفعة/;
      await expect(manager.getByRole("checkbox")).toHaveAccessibleName(attestation);
      const save = manager.getByRole("button", { name: ar ? "حفظ المراجعة" : "Save review" });
      await expect(save).toBeDisabled();
      await manager.getByRole("textbox").fill("Checked the recorded entries");
      await expect(save).toBeDisabled();
      await page.keyboard.press("Escape");
      await change("resume");
      await visit(page, cashierToken, "/pos", locale);
      await page.getByTestId("show-ticket").click();
      await expect(page.locator(".pos-action-primary")).toBeDisabled();
      if (scenario === "removed") await expect(other(page)).toBeEnabled();
      else await expect(page.getByRole("button", { name: /Review removal|راجع إزالة المبلغ/ })).toBeEnabled();
      expect(await stats()).toMatchObject({ orders: before.orders, expectedCash: before.expectedCash });
      expect(await account()).toMatchObject({ customer: customerBefore.customer, movements: customerBefore.movements,
        storeCreditMovements: customerBefore.storeCreditMovements });
    });
  }

  for (const method of ["debt", "store_credit", "cash", "card"] as const) {
    test("removal follows the saved method through reload and a failed save · " + method + " · " + locale, async ({ page, request }) => {
      const ar = locale === "ar";
      const { account, stats } = await ticket(request, page, method === "store_credit" ? 4 : 0, locale, true);
      const before = await stats();
      const customerBefore = await account();
      const onAccount = method === "debt" || method === "store_credit";
      if (onAccount) {
        await choose(page, method);
        await apply(page, "4", method);
      } else {
        await other(page).click();
        await dialog(page).getByRole("button", { name: method === "cash" ? /^(Cash|نقداً)$/ : /^(Card|بطاقة)$/ }).click();
        await page.locator("#split-amount").fill("4");
        if (method === "card") await dialog(page).getByRole("checkbox").check();
        await record(page).click();
      }
      await other(page).click();
      const remove = ar ? "إزالة" : "Remove";
      const part = dialog(page).getByRole("button", { name: new RegExp("^" + remove + " .*4\\.00") });
      const warning = page.getByRole("alertdialog");
      const guidance = {
        debt: ar ? ["ما بيتغيّر دَين الزبون", "تخلّي المبلغ عالحساب", "ما انضاف المبلغ لدَين الزبون"]
          : ["The customer’s debt won’t change", "Keep this amount on account", "hasn’t been added to the customer’s debt"],
        store_credit: ar ? ["ما بيتغيّر رصيد الزبون", "تستخدم رصيد المتجر", "ما انخصم المبلغ من رصيد الزبون"]
          : ["The customer’s store credit won’t change", "Keep using store credit", "hasn’t been deducted from the customer’s store credit"],
        cash: ar ? ["أعد هذا المبلغ نقدًا", "لا تُعد المبلغ مرة ثانية", "لا تُعد النقد مرة ثانية"]
          : ["Return this cash", "Do not return it twice", "Do not return the cash again"],
        card: ar ? ["ألغِ عملية البطاقة", "لا تُكرّر الإلغاء", "لا تُكرّر إلغاء عملية البطاقة"]
          : ["Reverse the card payment", "Do not repeat a reversal", "Do not reverse it again"],
      }[method];
      const check = async (index: number) => {
        await expect(warning).toContainText("4.00");
        await expect(warning).toContainText(guidance[index]);
        if (onAccount) {
          await expect(warning).not.toContainText(/cash|terminal|revers|return|refund|payment|نقد|بطاقة|أعد المبلغ|أُعيد|إلغاء العملية|الدفعة/i);
          await capture(page, "remove-" + method + "-" + ["initial", "interrupted", "retry"][index] + "-" + locale);
        }
      };
      await part.click();
      await check(0);
      await page.reload();
      await page.getByTestId("show-ticket").click();
      await expect(page.locator(".pos-action-primary")).toBeDisabled();
      await page.getByRole("button", { name: onAccount ? /Review removal|راجع إزالة المبلغ/ : /Review this payment|راجع الدفعة/ }).click();
      await check(1);
      await warning.getByRole("button", { name: onAccount ? /Keep on ticket|خلّيه عالفاتورة/ : /Payment still valid|الدفعة ما زالت صحيحة/ }).click();
      await part.click();
      await expect(warning).toContainText(guidance[0]);
      await page.evaluate(() => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key.endsWith(".draft")) {
            Storage.prototype.setItem = write;
            throw new DOMException("Storage full", "QuotaExceededError");
          }
          return write.call(this, key, value);
        };
      });
      await warning.getByRole("button", { name: remove, exact: true }).click();
      await check(2);
      await expect(warning.getByRole("button")).toHaveCount(1);
      await warning.getByRole("button", { name: ar ? "إعادة الحفظ" : "Retry saving" }).click();
      await expect(warning).toHaveCount(0);
      await expect(part).toHaveCount(0);
      await page.reload();
      await page.getByTestId("show-ticket").click();
      await expect(page.locator(".till-amounts")).toContainText("10.00");
      await expect(other(page)).toBeEnabled();
      expect(await stats()).toMatchObject({ orders: before.orders, expectedCash: before.expectedCash });
      expect(await account()).toMatchObject({ customer: customerBefore.customer, movements: customerBefore.movements,
        storeCreditMovements: customerBefore.storeCreditMovements });
    });
  }

  test("on-account amount needs a verified customer and takes no cash · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { first, stats, account } = await ticket(request, page, 0, locale, true);
    await other(page).click();
    await dialog(page).getByRole("button", { name: ar ? "آجل" : "On account", exact: true }).click();
    const amount = dialog(page).getByLabel(ar ? "المبلغ عالحساب" : "Amount to put on account");
    const add = dialog(page).getByRole("button", { name: ar ? /سجّل عالحساب/ : /Add to account/ });
    await expect(record(page)).toHaveCount(0);
    await expect(dialog(page)).not.toContainText(ar ? "الجزء المدفوع" : "amount paid");
    await amount.fill("4");
    await expect(add).toBeDisabled();
    await expect(customer(page)).toContainText(ar ? "اختر" : "Select");
    await capture(page, "on-account-choose-" + locale);
    const lookup = pause();
    await page.route(url => url.pathname.endsWith("/customers") && url.searchParams.get("id") === first.id,
      async route => { await lookup.gate; await route.continue(); }, { times: 1 });
    await customer(page).press("Enter");
    try {
      await expect(dialog(page).getByRole("status")).toHaveText(ar ? "جارٍ التحميل…" : "Loading…");
      await expect(add).toBeDisabled();
      await capture(page, "on-account-loading-" + locale);
    } finally { lookup.release(); }
    await expect(dialog(page)).toContainText(person.phone);
    await expect(add).toBeEnabled();
    await capture(page, "on-account-verified-" + locale);
    await add.click();
    await expect(page.getByTestId("ticket-lines")).toContainText(person.phone);
    expect((await account()).customer.totalDebt).toBe(0);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });

  test("cashier recovers one cash, store credit and debt sale after losing the reply · " + locale, async ({ page, request }) => {
    const { account, cashier, first, stats } = await ticket(request, page, 3, locale);
    await choose(page, "store_credit");
    await page.locator("#split-amount").fill("٣٫٠١");
    await expect(record(page)).toBeDisabled();
    await expect(dialog(page).getByRole("alert")).toBeVisible();
    await apply(page, "٣", "store_credit");
    await choose(page, "debt", false);
    await page.locator("#split-amount").fill("4.01");
    await expect(addToAccount(page)).toBeDisabled();
    expect((await account()).customer).toMatchObject({ totalDebt: 0, storeCreditBalance: 3 });
    await apply(page, "4");
    await expect(page.getByTestId("ticket-lines")).toContainText(person.phone);
    await page.locator("#cash-received").fill("٣٫٠٠");
    await capture(page, "mixed-tender-" + locale);
    let count = 0;
    let posted: { receiptNumber: string; id: string; customerId: string; cashierId: string } | undefined;
    await page.route("**/api/v1/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      count++;
      const response = await route.fetch();
      expect(response.status(), await response.text()).toBe(201);
      posted = (await response.json()).data;
      await route.abort("failed");
    });
    await page.route("**/orders/checkout-result?*", route => route.abort("failed"));
    await page.locator("#cash-received").press("F8");
    await expect.poll(() => posted?.id).toBeTruthy();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("F8");
    await page.unroute("**/orders/checkout-result?*");
    await page.reload();
    const receipt = page.locator("[data-receipt]");
    await expect(receipt).toContainText(posted!.receiptNumber);
    await expect(receipt).toContainText(locale === "ar" ? "النقد المستلم" : "Cash received");
    await expect(receipt).toContainText(locale === "ar" ? "آجل" : "On account");
    await expect(receipt).toContainText(locale === "ar" ? "رصيد المتجر" : "Store credit");
    await capture(page, "mixed-receipt-" + locale);
    expect(posted).toMatchObject({ cashierId: cashier.id, customerId: first.id });
    const book = await account();
    expect(book.customer).toMatchObject({ totalDebt: 4, storeCreditBalance: 0 });
    expect(book.movements).toMatchObject([{ amount: 4, orderId: posted!.id }]);
    expect(book.storeCreditMovements).toHaveLength(2);
    expect(book.storeCreditMovements).toContainEqual(expect.objectContaining({ amount: 3, balanceAfter: 0, orderId: posted!.id }));
    expect((await stats()).expectedCash).toBe(6);
    expect(count).toBe(1);
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /\.(accepted|pending)$/.test(key)))).toHaveLength(0);
  });
}

test("a customer archived while the till is away can be removed without losing an approved card", async ({ page, request }) => {
  const { first, post } = await ticket(request, page);
  await choose(page, "debt");
  await apply(page, "4.00");
  await other(page).click();
  await dialog(page).getByLabel(/Terminal reference/).fill("AUTH-201");
  await dialog(page).getByRole("checkbox").check();
  await post("/customers/" + first.id + "/archive", {});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  await expect(dialog(page).getByRole("alert")).toContainText("Customer unavailable", { timeout: 3000 });
  await record(page).click();
  await page.reload();
  await expect(page.locator("#cash-received")).toHaveCount(0);
  await other(page).click();
  await expect(dialog(page)).toContainText("AUTH-201");
  await dialog(page).getByRole("button", { name: /^Remove On account/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await page.locator("#cash-received").fill("4");
  await page.keyboard.press("F8");
  await expect(page.locator("[data-receipt]")).toContainText("AUTH-201");
});
