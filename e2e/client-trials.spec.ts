import { expect, test, type Page } from "@playwright/test";
import type { Order, Product, StockMovement, Subscription } from "../src/types";
import { addDays, storeDay } from "../src/utils/storeTime";
import { platform } from "./platform";
import { pause } from "./till";
import { base, bearer, pos, shop, visit } from "./shop";

type Admin = Awaited<ReturnType<typeof platform>>;
type Preset = "market" | "cafe" | "blank";

async function handoff(admin: Page, api: Admin, page: Page, preset: Preset) {
  const code = preset + "-" + crypto.randomUUID().slice(0, 8);
  const password = crypto.randomUUID();
  const name = "Trial " + preset;
  await admin.goto("/admin/tenants?new=1");
  await admin.locator("#companyName").fill(name);
  await admin.locator("#ownerName").fill("Owner " + preset);
  await admin.locator("#ownerEmail").fill(code + "@example.test");
  await admin.locator("#ownerPassword").fill(password);
  await admin.getByTestId("setup-login").locator("summary").click();
  await admin.locator("#companyCode").fill(code);
  await admin.getByTestId("setup-options").locator("summary").click();
  await expect(admin.locator("#startPlan")).toHaveValue("trial");
  await expect(admin.locator("#startAs")).toHaveValue("trial");
  if (preset !== "blank") await admin.locator("#preset").selectOption(preset);
  const creating = admin.waitForResponse(r => r.url().endsWith("/admin/tenants") && r.request().method() === "POST");
  await admin.getByTestId("create-company").click();
  const created = await creating;
  expect(created.status()).toBe(201);
  const { tenant, store } = (await created.json()).data;
  expect(tenant).toMatchObject({ companyCode: code, plan: "trial", status: "trial" });
  const link = admin.getByTestId("owner-link");
  await expect(link).toHaveAttribute("href", "/login?setup=" + code + "&owner=1");
  await page.goto((await link.getAttribute("href"))!);
  await expect(page.locator("#companyCode")).toHaveValue(code);
  await expect(page.locator("#username")).toHaveValue("owner");
  await expect(page.locator("#password")).toBeEmpty();
  expect(await page.evaluate(() => sessionStorage.getItem("pos.remote.admin-token"))).toBeNull();
  await page.getByRole("button", { name: "English" }).click();
  await page.locator("#password").fill(password);
  const signingIn = page.waitForResponse(r => r.url().endsWith("/auth/login"));
  await page.locator("button[type=submit]").click();
  const login = (await (await signingIn).json()).data;
  expect(login.selectedStore).toMatchObject({ id: store.id, name });
  await expect(page).toHaveURL(/\/(products\?new=1|pos)$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const get = async (path: string) => {
    const response = await page.request.get(base + path, { headers: bearer(login.token) });
    expect(response.status(), path).toBe(200);
    return (await response.json()).data;
  };
  const terms = async (): Promise<Subscription> => api.get("/tenants/" + tenant.id + "/subscription");
  const subscription = await terms();
  expect(subscription).toMatchObject({ status: "trialing", rate: 0, currency: "ILS", access: { mode: "full" } });
  const { trialDurationDays } = await api.get("/settings/security");
  const local = (iso: string) => storeDay("Asia/Hebron", iso);
  expect(local(subscription.trialEndsAt!)).toBe(addDays(local(subscription.startsAt), trialDurationDays));
  expect(subscription.access.endsAt).toBe(subscription.trialEndsAt);
  expect(subscription.currentPeriodEndsAt).toBe(subscription.trialEndsAt);
  expect((await get("/store/settings")).localization.timezone).toBe("Asia/Hebron");
  expect(await get("/store/online-menu")).toMatchObject({ enabled: false, slug: "" });
  const catalog = async (): Promise<Product[]> => get("/products?active=all");
  const history = async (id: string): Promise<StockMovement[]> => get("/products/" + id + "/stock-movements");
  const snapshot = async () => {
    const products = await catalog();
    const movements = await Promise.all(products.map(p => history(p.id)));
    const { access, ...contract } = await terms();
    const { serverTime: _clock, ...entitlement } = access;
    return {
      products, movements, orders: await get("/orders"), held: await get("/held-orders"),
      sessions: await get("/cash-sessions"), customers: await get("/customers"), suppliers: await get("/suppliers"),
      owed: await get("/customers/total-outstanding"), summary: (await get("/reports/daily")).summary,
      subscription: { ...contract, access: entitlement }, invoices: await api.get("/invoices?tenantId=" + tenant.id),
    };
  };
  const initial = await snapshot();
  expect(initial).toMatchObject({
    orders: [], held: [], sessions: [], customers: [], suppliers: [], owed: 0, invoices: [],
    summary: { grossSales: 0, netSales: 0, refundAmount: 0 },
  });
  expect(initial.products).toHaveLength({ market: 5, cafe: 4, blank: 0 }[preset]);
  for (const [i, p] of initial.products.entries()) {
    expect(p.trackStock).toBe(preset === "market");
    expect(initial.movements[i]).toMatchObject(p.trackStock
      ? [{ referenceType: "opening", referenceId: p.id, delta: p.stockQty, balanceAfter: p.stockQty }] : []);
  }
  return { page, get, snapshot, initial, name, preset, tenantId: tenant.id, terms };
}

type Trial = Awaited<ReturnType<typeof handoff>>;

async function exercise({ page, get, initial, name, preset, snapshot }: Trial) {
  const market = preset === "market";
  const [first, second] = market ? ["Bottled water", "Chips"] : ["Espresso", "Cappuccino"];
  const [gross, tender, change, refund, net] = market ? [13, 20, 7, 4, 9] : [20, 50, 30, 8, 12];
  const firstItem = initial.products.find(p => p.name === first)!;
  const secondItem = initial.products.find(p => p.name === second)!;
  expect(firstItem).toMatchObject({ price: refund, stockQty: market ? 96 : 0 });
  expect(secondItem).toMatchObject({ price: market ? 5 : 12, stockQty: market ? 40 : 0 });
  const dialog = page.getByRole("dialog");
  // Existing setup links open the product editor even on a pre-stocked shop.
  if (page.url().endsWith("/products?new=1")) {
    await expect(dialog.locator("#product-price")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Sell", exact: true }).click();
  }
  await dialog.locator("#opening-float").fill("0");
  await dialog.getByRole("button", { name: "Open cash session" }).click();
  const item = (label: string) => page.locator(".till-products").getByRole("button", { name: new RegExp("^" + label) }).first();
  await item(first).click();
  if (market) await item(first).click();
  await item(second).click();
  if (!market) {
    await page.getByRole("button", { name: "Hold", exact: true }).click();
    await expect(page.getByText("Ticket held")).toBeVisible();
    expect(await get("/held-orders")).toHaveLength(1);
    expect(await get("/orders")).toEqual([]);
    await page.reload();
    await page.getByRole("button", { name: /Resume/ }).first().click();
    await dialog.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByText("Ticket resumed")).toBeVisible();
  }
  await page.locator("#cash-received").fill(tender.toFixed(2));
  await expect(page.getByTestId("change-due")).toContainText(change.toFixed(2));
  await page.getByRole("button", { name: "Complete sale" }).click();
  const receipt = page.locator("[data-receipt]");
  await expect(receipt).toContainText(name);
  const orders: Order[] = await get("/orders");
  expect(orders).toHaveLength(1);
  const [sale] = orders;
  expect(sale).toMatchObject({ total: gross, discount: 0, payments: [
    { method: "cash", amount: gross, tenderedAmount: tender, changeAmount: change },
  ] });
  expect(sale.items).toHaveLength(2);
  expect(sale.items.find(i => i.productId === firstItem.id)?.quantity).toBe(market ? 2 : 1);
  expect(sale.items.find(i => i.productId === secondItem.id)?.quantity).toBe(1);
  if (!market) expect(sale.heldOrderId).toBeTruthy();
  await expect(receipt).toContainText(sale.receiptNumber);
  await page.goto("/orders");
  await page.getByRole("searchbox").fill(sale.receiptNumber);
  await page.locator("main li").filter({ hasText: sale.receiptNumber }).getByRole("button", { name: "Return", exact: true }).click();
  const line = dialog.getByRole("article").filter({ hasText: first });
  await line.locator("input").fill("1");
  if (market) await expect(line.getByRole("combobox")).toContainText("Return to stock");
  else {
    await line.getByRole("combobox").click();
    await page.getByRole("option", { name: "Do not restock" }).click();
  }
  await dialog.getByRole("button", { name: "Confirm refund" }).click();
  await expect(receipt).toContainText(sale.receiptNumber);
  await page.goto("/cash-sessions");
  await page.getByRole("button", { name: "Close session", exact: true }).click();
  await dialog.locator("#closing-amount").fill(net.toFixed(2));
  await dialog.getByRole("button", { name: "Close session", exact: true }).click();
  await expect(receipt).toContainText(net.toFixed(2));
  await page.goto("/reports");
  await expect(page.getByRole("button", { name: /Net sales/ }).first()).toContainText(net.toFixed(2));
  const final = await snapshot();
  expect(final.owed).toBe(0);
  expect(final.customers).toEqual([]);
  expect(final.suppliers).toEqual([]);
  expect(final.sessions).toMatchObject([{ id: sale.cashSessionId, openingFloat: 0, status: "closed", closingAmount: net, difference: 0 }]);
  expect(await get("/cash-sessions/" + sale.cashSessionId + "/stats")).toMatchObject({ orders: 1, refunds: 1, totalSales: net, expectedCash: net });
  expect(final.summary).toMatchObject({ grossSales: gross, refundAmount: refund, netSales: net });
  expect(final.orders).toHaveLength(2);
  const returned = final.orders.find((o: Order) => o.refundOfOrderId === sale.id);
  expect(returned).toMatchObject({ total: -refund, items: [{ productId: firstItem.id }], payments: [{ method: "cash", amount: -refund }] });
  expect(final.held).toEqual([]);
  expect(final.invoices).toEqual([]);
  if (market) {
    for (const [product, qty, remaining] of [[firstItem, 2, 95], [secondItem, 1, 39]] as const) {
      const index = final.products.findIndex(p => p.id === product.id);
      expect(final.products[index].stockQty).toBe(remaining);
      expect(final.movements[index]).toMatchObject([
        ...(qty === 2 ? [{ delta: 1, balanceAfter: 95, referenceId: returned.id }] : []),
        { delta: -qty, balanceAfter: product.stockQty! - qty, referenceId: sale.id },
        { referenceType: "opening", delta: product.stockQty },
      ]);
    }
    await page.goto("/products");
    await page.getByRole("button", { name: /Actions Bottled water/ }).click();
    await page.getByRole("menuitem", { name: "Stock history" }).click();
    await expect(dialog.getByRole("listitem")).toHaveCount(3);
    await expect(dialog.getByRole("listitem").first()).toContainText("95");
  } else {
    expect(final.products).toEqual(initial.products);
    expect(final.movements).toEqual(initial.movements);
  }
  return final;
}

test("independent trial handoffs reconcile one grocery and one café sale beside a blank company", async ({ page, request, browser }) => {
  test.setTimeout(150_000);
  const api = await platform(page, request, "/tenants");
  expect(await api.get("/plans/plan_trial")).toMatchObject({ active: true, currency: "ILS", monthlyPrice: 0, capabilities: { onlineMenu: true } });
  const pages: Page[] = [];
  try {
    const create = async (preset: Preset) => {
      const owner = await browser.newPage({ baseURL: pos });
      pages.push(owner);
      return handoff(page, api, owner, preset);
    };
    const market = await create("market");
    const cafe = await create("cafe");
    const blank = await create("blank");
    const end = addDays(market.initial.subscription.periodEnd!, 3);
    await page.goto("/admin/tenants?tenant=" + market.tenantId);
    await page.getByTestId("action-extend").click();
    await page.locator("#extendUntil").fill(end);
    await page.locator("#termsReason").fill("Synthetic extra trial days");
    await page.getByTestId("confirm-terms").click();
    await expect.poll(market.terms).toMatchObject({ periodEnd: end, status: "trialing", rate: 0 });
    const extension = await market.terms();
    expect(storeDay("Asia/Hebron", extension.trialEndsAt!)).toBe(end);
    expect(extension.access.endsAt).toBe(extension.trialEndsAt);
    const sold = await exercise(market);
    expect(await cafe.snapshot()).toEqual(cafe.initial);
    expect(await blank.snapshot()).toEqual(blank.initial);
    await exercise(cafe);
    expect(await market.snapshot()).toEqual(sold);
    expect(await blank.snapshot()).toEqual(blank.initial);
  } finally {
    await Promise.all(pages.map(p => p.context().close()));
  }
});

test.describe("shared tablet", () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  async function switchTo(page: Page, owner: { companyCode: string; username: string; password: string }) {
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await page.getByRole("button", { name: /Sign out|Log out/ }).tap();
    await expect(page.locator("#username")).toBeEmpty();
    await expect(page.locator("#password")).toBeEmpty();
    await page.locator("#companyCode").fill(owner.companyCode);
    await page.locator("#username").fill(owner.username);
    await page.locator("#password").fill(owner.password);
    await page.locator("button[type=submit]").tap();
    await expect(page).toHaveURL(/\/pos$/);
  }

  test("queued cash cannot post after logout and stays available to the original shop", async ({ page, request }) => {
    const a = await shop(request, "market");
    const b = await shop(request, "cafe");
    for (const { headers } of [a, b]) {
      const result = await request.post(base + "/cash-sessions", {
        headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { openingFloat: 0 },
      });
      expect(result.status()).toBe(201);
    }
    await visit(page, a.session.token, "/pos");
    await page.getByRole("button", { name: /^Bottled water/ }).tap();
    const cash = page.locator("#cash-received");
    await cash.fill("10.00");
    const accepted = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.endsWith(".accepted")));
    const saved = await accepted();
    expect(saved).toHaveLength(1);
    const pending = saved[0][0].replace(/\.accepted$/, ".pending");
    const posts: string[] = [];
    page.on("request", r => {
      if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) posts.push(r.headers()["idempotency-key"]);
    });
    // Hold admission as another tab would, then drain the queue after company B signs in.
    const lock = await page.evaluateHandle(async key => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await new Promise<void>(held => {
        void navigator.locks.request(key, () => { held(); return gate; });
      });
      return async () => { release(); await navigator.locks.request(key, () => {}); };
    }, pending);
    try {
      await page.locator(".pos-action-primary").tap();
      await page.waitForFunction(async key => (await navigator.locks.query()).pending?.some(row => row.name === key), pending);
      await switchTo(page, b.owner);
      await expect(page.getByRole("button", { name: /^Espresso/ })).toBeVisible();
    } finally { await lock.evaluate(release => release()); }
    expect(posts).toEqual([]);
    expect(await accepted()).toEqual(saved);
    await expect(page.locator(".till-lines article")).toHaveCount(0);
    await expect(page.getByText("Add products to start a ticket")).toBeVisible();
    await page.getByRole("button", { name: /^Espresso/ }).tap();
    await expect(cash).toBeEmpty();
    await switchTo(page, a.owner);
    await expect(cash).toHaveValue("10.00");
    await expect(page.locator(".till-lines article")).toHaveText([/Bottled water/]);
    await expect(page.getByTestId("change-due")).toContainText("6.00");
    await page.locator(".pos-action-primary").tap();
    await expect(page.locator("[data-receipt]")).toContainText("Bottled water");
    const { acceptedDeviceId, ticketId } = JSON.parse(saved[0][1]);
    expect(posts).toEqual([acceptedDeviceId + "." + ticketId]);
    expect(await accepted()).toEqual([]);
  });

  test("a late checkout reply stays with its own shop and the original register recovers it once", async ({ page, request }) => {
    test.setTimeout(90_000);
    const a = await shop(request, "market");
    const b = await shop(request, "cafe");
    const post = async (path: string, data: object, headers = a.headers) => {
      const response = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(response.ok(), path).toBeTruthy();
      return (await response.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 0 });
    await post("/cash-sessions", { openingFloat: 0 }, b.headers);
    const register = await post("/registers", { name: "Market counter", code: "MKT" });
    await post("/registers/select", { registerId: register.id });
    const customer = await post("/customers", { name: "Market debtor", paymentTermsDays: 0 });
    await post("/customers/" + customer.id + "/opening-balance", { amount: 23, effectiveDate: "2025-01-01", note: "Synthetic" });
    await visit(page, a.session.token, "/settings?section=menu");
    const slug = page.getByLabel("Menu link", { exact: true });
    await slug.fill(a.owner.companyCode);
    const saving = page.waitForResponse(r => r.url().endsWith("/store/online-menu") && r.request().method() === "PATCH");
    await page.getByRole("button", { name: "Save draft" }).tap();
    expect((await saving).status()).toBe(200);
    expect((await request.get(base + "/public/menu/" + a.owner.companyCode)).status()).toBe(404);

    const more = page.getByRole("button", { name: "More", exact: true });
    const open = async (path: string) => {
      await more.tap();
      await page.getByRole("dialog").locator('a[href="' + path + '"]').tap();
    };
    await open("/customer-debts");
    await expect(page.getByRole("main")).toContainText("Market debtor");
    await expect(page.getByRole("main")).toContainText("23.00");
    await page.getByRole("link", { name: "Sell", exact: true }).tap();
    const identity = page.getByTestId("counter-identity");
    await expect(identity).toContainText("MKT");
    const search = page.locator(".till-products input").first();
    await search.fill("Bottled");
    await page.getByRole("button", { name: /^Bottled water/ }).tap();
    await page.locator("#cash-received").fill("10.00");
    const journal = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.endsWith(".pending")));
    const replies = pause();
    const submitted: string[] = [];
    let committed!: (order: Order) => void;
    const order = new Promise<Order>(resolve => { committed = resolve; });
    await page.route("**/api/v1/orders", async route => {
      if (route.request().method() !== "POST") return route.continue();
      submitted.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      committed((await response.json()).data);
      await replies.gate;
      await route.fulfill({ response });
    });
    try {
      await page.locator(".pos-action-primary").tap();
      const sale = await order;
      expect(sale).toMatchObject({ registerId: register.id, cashSessionId: drawer.id, total: 4 });
      const pending = await journal();
      expect(pending).toHaveLength(1);
      await switchTo(page, b.owner);
      await expect(page.getByRole("button", { name: /^Espresso/ })).toBeVisible();
      const delivered = page.waitForResponse(r => r.url().endsWith("/orders") && r.request().method() === "POST");
      replies.release();
      await delivered;
      await expect(identity).not.toContainText("MKT");
      await expect(page.locator(".till-lines article, [data-receipt], [role=dialog]")).toHaveCount(0);
      await expect(search).toBeEmpty();
      await expect(page.getByRole("main")).not.toContainText("Bottled water");
      await page.getByRole("link", { name: "Receipts", exact: true }).tap();
      await page.getByRole("button", { name: "Show all receipts" }).tap();
      await expect(page.getByText("No receipts yet")).toBeVisible();
      await open("/customer-debts");
      await expect(page.getByRole("main")).toContainText("No customers to show");
      await expect(page.getByRole("main")).not.toContainText("23.00");
      await open("/settings");
      await page.getByRole("button", { name: "Online menu", exact: true }).tap();
      await expect(slug).toBeEmpty();
      await expect(page.getByRole("main")).not.toContainText(a.owner.companyCode);
      expect(await journal()).toEqual(pending);
      await switchTo(page, a.owner);
      await page.getByRole("button", { name: "Use register" }).tap();
      await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
      await expect.poll(journal).toHaveLength(0);
      expect(submitted).toHaveLength(1);
      expect((await request.get(base + "/auth/me", { headers: a.headers })).status()).toBe(401);
      for (const [headers, expected] of [[bearer((await a.login()).token), [sale.id]], [b.headers, []]] as const) {
        const response = await request.get(base + "/orders", { headers });
        expect(response.status()).toBe(200);
        expect((await response.json()).data.map((o: Order) => o.id)).toEqual(expected);
      }
    } finally { replies.release(); }
  });
});
