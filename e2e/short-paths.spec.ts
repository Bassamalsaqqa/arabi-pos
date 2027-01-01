import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { base, bearer, shop, visit } from "./shop";
import { platform } from "./platform";

test.skip(!process.env.E2E_PORTS, "Requires the isolated test:e2e runner.");
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

// Only count events inside one ready-screen task. Never log text or field values.
async function measure(page: Page, task: string, ready: Locator, run: () => Promise<void>) {
  await expect(ready).toBeEnabled();
  await expect(ready).toBeVisible();
  const end = await page.evaluateHandle(() => {
    const counts = { pointerdown: 0, keydown: 0, input: 0, focusin: 0 };
    const controller = new AbortController();
    for (const name of Object.keys(counts) as (keyof typeof counts)[]) {
      document.addEventListener(name, event => {
        if (event.isTrusted) counts[name]++;
      }, { capture: true, signal: controller.signal });
    }
    let lastScroll = -Infinity;
    let scrollBursts = 0;
    document.addEventListener("scroll", event => {
      if (!event.isTrusted) return;
      if (event.timeStamp - lastScroll >= 200) scrollBursts++;
      lastScroll = event.timeStamp;
    }, { capture: true, signal: controller.signal });
    return () => {
      controller.abort();
      return { ...counts, scrollBursts };
    };
  });
  try {
    await run();
    console.log(task, JSON.stringify(await end.evaluate(stop => stop())));
  } finally {
    await end.dispose();
  }
}

async function enter(field: Locator, value: string) {
  await expect(field).toBeVisible();
  if (!await field.evaluate(el => el === document.activeElement)) await field.tap();
  await field.fill(value);
}

function api(request: APIRequestContext, headers: Record<string, string>) {
  return async (path: string, data?: object, auth = headers) => {
    const response = await request.fetch(base + path, { method: data ? "POST" : "GET", data,
      headers: { ...auth, "Idempotency-Key": crypto.randomUUID() } });
    expect(response.ok(), path).toBeTruthy();
    return (await response.json()).data;
  };
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const product = { name: "Coffee", nameAr: "قهوة", price: 3, unit: "piece", trackStock: true, barcode: "001204" };

for (const locale of ["en", "ar"] as const) {
  for (const keyboard of [false, true]) test("owner adds a customer with credit · " + locale + (keyboard ? " tab" : " touch"), async ({ page, request }) => {
    const ar = locale === "ar";
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    const { session, headers } = await shop(request, "blank");
    await visit(page, session.token, "/customer-debts", locale);
    const add = button(page, ar ? "عميل جديد" : "New customer");
    const dialog = page.getByRole("dialog");
    await measure(page, locale + (keyboard ? " credit tab" : " credit touch"), add, async () => {
      await add.tap();
      const name = dialog.getByLabel(ar ? "الاسم" : "Name", { exact: true });
      await expect(page.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
      await expect(name).toBeFocused();
      await name.fill("Aya");
      const summary = dialog.locator("summary");
      if (keyboard) {
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(summary).toBeFocused();
        await page.keyboard.press("Enter");
      } else await summary.tap();
      const limit = dialog.getByLabel(ar ? "حد الائتمان" : "Credit limit", { exact: true });
      if (keyboard) for (let i = 0; i < 3; i++) {
        await page.keyboard.press("Tab");
        if (await limit.evaluate(el => document.activeElement === el)) break;
      }
      else await limit.tap();
      await expect(limit).toBeFocused();
      await limit.fill(ar ? "١٠٠" : "100");
      const terms = dialog.getByLabel(ar ? "مهلة السداد" : "Payment terms", { exact: true });
      if (keyboard) await page.keyboard.press("Tab");
      else await terms.tap();
      await expect(terms).toBeFocused();
      await terms.fill(ar ? "١٤" : "14");
      await button(page, ar ? "حفظ" : "Save").tap();
      await expect(page.getByRole("heading", { name: "Aya" })).toBeVisible();
    });
    expect(await api(request, headers)("/customers")).toMatchObject([{ creditLimit: 100, paymentTermsDays: 14 }]);
  });
}

test("owner adds cashier, cashier takes exact cash and settles an account", async ({ page, request }) => {
  const { headers, session, owner } = await shop(request, "blank");
  const call = api(request, headers);
  await call("/products", { ...product, stockQty: 10 });
  const drawer = await call("/cash-sessions", { openingFloat: 0 });
  await visit(page, session.token, "/users");
  const add = button(page, "Add user");
  const dialog = page.getByRole("dialog");
  const credentials = { username: "rana", password: "test-" + crypto.randomUUID() };
  await measure(page, "staff", add, async () => {
    await add.tap();
    const inputs = dialog.locator("input");
    await expect(inputs.first()).toBeFocused();
    await inputs.first().fill("Rana Haddad");
    await page.keyboard.press("Tab");
    await expect(inputs.nth(1)).toBeFocused();
    await inputs.nth(1).fill(credentials.username);
    await page.keyboard.press("Tab");
    await expect(dialog.locator("#member-password")).toBeFocused();
    await dialog.locator("#member-password").fill(credentials.password);
    await dialog.getByRole("button", { name: "Save", exact: true }).tap();
    await expect(page.getByRole("listitem").filter({ hasText: "Rana Haddad" })).toBeVisible();
  });
  const cashier = await call("/auth/login", { ...credentials, companyCode: owner.companyCode });
  expect(cashier.user.role).toBe("cashier");
  await visit(page, cashier.token, "/pos");
  const tile = page.locator(".till-grid > div > button:first-child").first();
  await measure(page, "cash", tile, async () => {
    await tile.tap();
    await page.locator(".cash-chip").first().tap();
    await page.locator(".pos-action-primary").tap();
    await expect(page.locator("[data-receipt]")).toContainText("3.00");
  });
  expect(await call("/orders")).toMatchObject([{ total: 3, payments: [{ method: "cash", changeAmount: 0 }] }]);
  expect(await call("/products")).toMatchObject([{ stockQty: 9 }]);

  const buyer = await call("/customers", { name: "Aya", creditLimit: 100, paymentTermsDays: 14 });
  await page.goto("/pos");
  await measure(page, "on account", tile, async () => {
    await tile.tap();
    await button(page, "Other methods").tap();
    await button(page, "On account").tap();
    await dialog.getByRole("button", { name: /Aya/ }).tap();
    await expect(dialog.locator("#split-amount")).toHaveValue("3.00");
    await dialog.getByRole("button", { name: /Add to account/ }).tap();
    await page.locator(".pos-action-primary").tap();
    await expect(page.locator("[data-receipt]")).toContainText("3.00");
  });
  const account = () => call("/customers/" + buyer.id);
  const stats = () => call("/cash-sessions/" + drawer.id + "/stats");
  expect((await account()).customer.totalDebt).toBe(3);
  expect((await stats()).expectedCash).toBe(3);
  await page.goto("/customer-debts?customer=" + buyer.id);
  const pay = button(page, "Record payment");
  await measure(page, "collect", pay, async () => {
    await pay.tap();
    await button(page, "Full amount").tap();
    await button(page, "Confirm").tap();
    await expect(dialog.locator("[data-receipt]")).toContainText("CP-");
  });
  expect((await account()).customer.totalDebt).toBe(0);
  expect(await stats()).toMatchObject({ expectedCash: 6, collections: 3 });
});

test("publish pickup and dine-in, download table QR", async ({ page, request }) => {
  const { session, owner } = await shop(request);
  await visit(page, session.token, "/settings?section=menu");
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const slug = field("Menu link");
  await measure(page, "publish", slug, async () => {
    await expect(slug).toHaveValue("");
    await enter(slug, owner.companyCode);
    await enter(field("International WhatsApp number"), "970599123456");
    await page.getByRole("switch", { name: "Dine in" }).tap();
    await button(page, "Publish menu").tap();
    await button(page, "Confirm publication").tap();
    await expect(field("Table code")).toBeVisible();
  });
  const link = page.getByRole("link", { name: "Download QR code" });
  const code = owner.companyCode;
  await expect(page.getByRole("link", { name: "Open menu" })).toHaveAttribute("href", new RegExp("/" + code + "$"));
  expect((await request.get(base + "/public/menu/" + code)).ok()).toBeTruthy();
  await measure(page, "table QR", field("Table code"), async () => {
    await enter(field("Table code"), "12");
    await expect(page.getByRole("link", { name: "Open menu" })).toHaveAttribute("href", /[?]table=12$/);
    await expect(link).toHaveAttribute("download", "menu-" + code + "-12.png");
    const download = page.waitForEvent("download");
    await link.tap();
    expect(await (await download).failure()).toBeNull();
  });
});

test("issue yearly invoice from company", async ({ page, request }) => {
  const { get, change } = await platform(page, request, "/invoices");
  const plan = await get("/plans/plan_pro");
  const code = "annual-" + crypto.randomUUID().slice(0, 8);
  const { tenant } = await change("/tenants", { name: "Market", companyCode: code, ownerName: "Aya",
    ownerEmail: code + "@example.test", ownerUsername: "owner", ownerPassword: "test-" + crypto.randomUUID(),
    plan: "pro", status: "active", branchName: "Ramallah", billingInterval: "yearly",
    rate: plan.yearlyPrice, planRevision: plan.revision });
  const today = (await get("/overview")).asOf;
  await page.goto("/admin/tenants?tenant=" + tenant.id + "&tab=invoices");
  const issue = page.getByRole("link", { name: "Issue invoice", exact: true });
  await measure(page, "annual", issue, async () => {
    await issue.tap();
    await expect(page.locator("#billAmount")).toHaveValue(plan.yearlyPrice.toFixed(2));
    await expect(page.locator("#dueDate")).toHaveValue("");
    await expect(page.getByTestId("confirm-issue")).toBeDisabled();
    await enter(page.locator("#dueDate"), today);
    await page.getByTestId("confirm-issue").tap();
    await expect(page.getByTestId("bill-details")).toContainText(tenant.name);
  });
  const bills = await get("/invoices?tenantId=" + tenant.id);
  expect(bills).toHaveLength(1);
  expect(await get("/invoices/" + bills[0].id)).toMatchObject({
    status: "issued", billingInterval: "yearly", amount: plan.yearlyPrice, dueDate: today,
  });
});

async function manager(request: APIRequestContext) {
  const { owner, headers } = await shop(request, "blank");
  const create = api(request, headers);
  const credentials = { username: "manager", password: "test-" + crypto.randomUUID() };
  await create("/users", { ...credentials, name: "Sam", role: "manager" });
  const session = await create("/auth/login", { ...credentials, companyCode: owner.companyCode });
  expect(session.user.role).toBe("manager");
  return { token: session.token, call: api(request, bearer(session.token)) };
}

test("manager counts and approves one item", async ({ page, request }) => {
  const { token, call } = await manager(request);
  await call("/products", { ...product, stockQty: 10 });
  await visit(page, token, "/stock-counts");
  const start = button(page, "New count");
  await measure(page, "count", start, async () => {
    await start.tap();
    await button(page, "Start count").tap();
    await enter(page.getByRole("textbox", { name: /Counted.*Coffee/ }), "9");
    await button(page, "Save counts").tap();
    await button(page, "Submit for review").tap();
    await expect(button(page, "Approve count")).toBeVisible();
  });
  await measure(page, "approve", button(page, "Approve count"), async () => {
    await button(page, "Approve count").tap();
    await page.getByRole("dialog").getByRole("button", { name: "Approve count" }).tap();
    await expect(page.getByRole("main")).toContainText("Approved");
  });
  expect(await call("/products")).toMatchObject([{ stockQty: 9 }]);
});

test("manager receives a sent order, part pays and returns for credit", async ({ page, request }) => {
  const { token, call } = await manager(request);
  const supplier = await call("/suppliers", { name: "Nablus" });
  const item = await call("/products", { ...product, cost: 4, price: 9, stockQty: 0 });
  const order = await call("/purchase-orders", {
    supplierId: supplier.id, items: [{ productId: item.id, quantity: 10, unitCost: 4 }],
  });
  await call("/purchase-orders/" + order.id + "/send", { expectedRevision: order.revision });
  await visit(page, token, "/purchase-orders?purchase=" + order.id);
  const main = page.getByRole("main");
  const pay = button(page, "Record payment");
  const receive = button(page, "Receive delivery");
  await measure(page, "receive and bill", receive, async () => {
    await receive.tap();
    await button(page, "Fill outstanding quantities").tap();
    await expect(main.getByRole("textbox", { name: /Accepted.*Coffee/ })).toHaveValue("10");
    await main.getByRole("checkbox", { name: "Record supplier bill" }).tap();
    await enter(main.getByLabel("Invoice number"), "NB-01");
    await expect(main).toContainText("40.00");
    await button(page, "Confirm delivery").tap();
    await expect(pay).toBeVisible();
  });
  expect(await call("/supplier-bills")).toMatchObject([{ totalAmount: 40, remainingAmount: 40 }]);
  await measure(page, "part payment", pay, async () => {
    await pay.tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator("#bill-payment")).toBeFocused();
    await dialog.locator("#bill-payment").fill("15");
    await dialog.getByRole("button", { name: "Transfer" }).tap();
    await dialog.getByRole("button", { name: "Confirm" }).tap();
    await expect(dialog).toBeHidden();
    await expect(main).toContainText("25.00");
  });
  const returnStock = button(page, "Return to supplier");
  await measure(page, "supplier credit", returnStock, async () => {
    await returnStock.tap();
    await enter(main.getByRole("textbox", { name: /Return quantity.*Coffee/ }), "2");
    await enter(main.getByLabel("Reason for return"), "Quality");
    await expect(main).toContainText("8.00");
    await expect(main).toContainText("17.00");
    await button(page, "Confirm return").tap();
    await expect(main).toContainText("Quality");
  });
  expect(await call("/products")).toMatchObject([{ stockQty: 8 }]);
  expect(await call("/supplier-bills")).toMatchObject([{ paidAmount: 15, creditedAmount: 8, remainingAmount: 17 }]);
});

test("two branches resolve rejected stock", async ({ page, request }) => {
  const { adminHeaders, tenant, session, headers, login } = await shop(request, "blank");
  const call = api(request, headers);
  const target = await call("/admin/tenants/" + tenant.id + "/stores", { name: "Nablus", nameAr: "نابلس" }, adminHeaders);
  const destination = await call("/auth/select-store", { storeId: target.id }, bearer((await login()).token));
  const other = api(request, bearer(destination.token));
  await call("/products", { ...product, cost: 2, stockQty: 10 });
  await other("/products", { ...product, cost: 1, stockQty: 0 });
  await visit(page, session.token, "/inventory-transfers");
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Confirm", exact: true });
  const start = button(page, "New transfer");
  await measure(page, "dispatch", start, async () => {
    await start.tap();
    const branch = main.getByRole("combobox");
    await expect(branch.locator("option")).toHaveCount(2);
    // Native picker selection is recorded separately from trusted pointer events.
    await branch.selectOption(target.id);
    await expect(branch).toHaveValue(target.id);
    const search = main.getByRole("searchbox");
    await enter(search, "001204");
    await search.press("Enter");
    await enter(main.getByRole("textbox", { name: /Qty.*Coffee/ }), "5");
    await button(page, "Save draft").tap();
    await button(page, "Dispatch stock").tap();
    await confirm.tap();
    await expect(main).toContainText("In transit");
  });
  const path = page.url();
  await visit(page, destination.token, path);
  const receive = button(page, "Receive stock");
  await measure(page, "partial receipt", receive, async () => {
    await receive.tap();
    await enter(main.getByRole("textbox", { name: /Received.*Coffee/ }), "3");
    await button(page, "Confirm delivery").tap();
    await expect(main).toContainText("Partly received");
  });
  async function decide(action: string, decision: string, reason: string) {
    const open = button(page, action);
    await measure(page, decision, open, async () => {
      await open.tap();
      await expect(dialog.getByRole("combobox")).toHaveValue(decision);
      await enter(dialog.getByRole("textbox", { name: "Qty", exact: true }), "2");
      await enter(dialog.getByRole("textbox", { name: "Reason" }), reason);
      await confirm.tap();
      await expect(main).toContainText(reason);
    });
  }
  await decide("Record discrepancy", "rejected", "Wrong pack");
  expect(await call("/products")).toMatchObject([{ stockQty: 5 }]);
  expect(await other("/products")).toMatchObject([{ stockQty: 3 }]);
  await visit(page, session.token, path);
  await decide("Resolve rejected stock", "returned", "Back on shelf");
  expect(await call("/products")).toMatchObject([{ stockQty: 7 }]);
  expect(await other("/products")).toMatchObject([{ stockQty: 3 }]);
});
