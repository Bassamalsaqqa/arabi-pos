import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, visit } from "./shop";
import { pause, prepare } from "./till";
import type { StockMovement } from "../src/types";

const withoutWebLocks = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(navigator, "locks", { value: undefined });
});

const journal = (page: Page) => page.evaluate(() => Object.keys(localStorage)
  .filter(key => key.endsWith(".accepted") || key.endsWith(".pending") || key.includes(".cash-return."))
  .sort().map(key => [key, localStorage.getItem(key)]));

for (const mode of ["fallback", "native sender", "native retry"] as const) {
  test(`peer retry protects the pending sale until the original settles · ${mode}`, async ({ page, context, request }) => {
    if (mode !== "native sender") await withoutWebLocks(page);
    const { session, post, product, stats } = await prepare(request, page);
    await page.locator("#cash-received").fill("10.00");
    await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
    const peer = await context.newPage();
    if (mode !== "native retry") await withoutWebLocks(peer);
    const paused = pause();
    let peerPosts = 0;
    peer.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) peerPosts++; });
    await page.route("**/api/v1/orders", async route => {
      await paused.gate;
      await route.continue();
    }, { times: 1 });
    const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
    try {
      await page.locator(".pos-action-primary").click();
      await expect.poll(() => journal(page)).toHaveLength(2);
      await visit(peer, session.token, "/pos");
      expect(await page.evaluate(() => !!navigator.locks)).toBe(mode === "native sender");
      expect(await peer.evaluate(() => !!navigator.locks)).toBe(mode === "native retry");
      const retry = peer.getByRole("button", { name: "Retry the same sale" });
      await expect(retry).toBeEnabled();
      await expect(peer.locator(".till-grid")).toContainText("Out of stock");
      const pending = await journal(page);
      await retry.click();
      await expect(peer.getByText(/Finish payment in the other tab first/)).toBeVisible();
      await expect(retry).toBeEnabled();
      expect(peerPosts).toBe(0);
      expect(await journal(page)).toEqual(pending);
      for (const tab of [page, peer]) {
        await expect(tab.locator(".till-amounts")).not.toContainText(/Return the full amount|Change to give/);
        await expect(tab.locator("#cash-received")).toBeDisabled();
      }
      expect((await journal(page)).some(([key]) => key?.endsWith(".pending"))).toBe(true);
      // With stock restored the delayed original can now commit. No tab may have
      // told the cashier to return the 10.00 while the retry saw zero stock.
      if (mode !== "fallback") await post(`/products/${product.id}/stock-movements`, { delta: 1, reason: "restock" });
    } finally { paused.release(); }
    if (mode !== "fallback") {
      expect((await response).status()).toBe(201);
      await expect(page.locator("[data-receipt]")).toContainText("7.00");
      await expect(peer.getByRole("dialog")).toBeHidden();
      await expect(peer.getByRole("alertdialog")).toHaveCount(0);
      await expect(peer.locator(".till-amounts")).not.toContainText("Return the full amount");
      expect(await journal(peer)).toEqual([]);
      expect(peerPosts).toBe(0);
      expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
      return;
    }
    expect((await response).status()).toBe(422);
    const state = async (tab: Page) => {
      if (await tab.getByRole("alertdialog").isVisible()) return "confirm";
      return await tab.getByText("Return the full amount", { exact: true }).isVisible() ? "return" : "waiting";
    };
    await expect.poll(async () => (await Promise.all([state(page), state(peer)])).sort()).toEqual(["confirm", "return"]);
    const winner = await page.getByRole("alertdialog").isVisible() ? peer : page;
    await expect(winner.locator(".till-amounts")).toContainText("10.00");
    await expect(winner.getByTestId("change-due")).toHaveCount(0);
    const marked = await journal(winner);
    expect(marked).toHaveLength(2);
    expect(marked.some(([key]) => key?.includes(".cash-return."))).toBe(true);
    await winner.reload();
    await expect(winner.getByRole("alertdialog")).toContainText("10.00");
    expect(await journal(winner)).toEqual(marked);
    await winner.getByRole("button", { name: "Cash returned" }).click();
    await expect(winner.locator("#cash-received")).toHaveValue("");
    expect(await journal(winner)).toEqual([]);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });
}

test("without Web Locks or IndexedDB a sale stays intact and can be retried after reload", async ({ page, request }) => {
  await withoutWebLocks(page);
  const { stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  const saved = await journal(page);
  expect(saved).toHaveLength(1);
  await page.evaluate(() => { Object.defineProperty(window, "indexedDB", { value: undefined }); });
  await page.locator(".pos-action-primary").click();
  await expect(page.getByText(/Check browser storage before selling/)).toBeVisible();
  expect(await journal(page)).toEqual(saved);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  await page.reload();
  await expect(page.locator("#cash-received")).toHaveValue("10.00");
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(page)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3, expectedCash: 3 });
});

test("a queued fallback checkout rechecks a handback claimed by a Web Locks tab", async ({ page, context, request }) => {
  await withoutWebLocks(page);
  const { session, post, product, stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });

  // Load the duplicate up to catalogue verification before starting the timed wait.
  const peer = await context.newPage();
  const catalog = pause();
  await peer.route(url => url.pathname === "/api/v1/products", async route => {
    await catalog.gate;
    await route.continue();
  });
  await visit(peer, session.token, "/pos");
  await expect(peer.locator("#cash-received")).toHaveValue("10.00");

  // Delay delivery of this tab's open result. The peer can still use the real
  // database and claim the handback before this stale checkout is admitted.
  const gate = await page.evaluateHandle(() => {
    const open = indexedDB.open.bind(indexedDB);
    let resume: () => void;
    indexedDB.open = (...args) => {
      const request = open(...args);
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        resume = () => request.dispatchEvent(new Event("success"));
        document.documentElement.dataset.waitingForAdmission = "true";
      }, { once: true });
      return request;
    };
    return () => resume();
  });
  let posts = 0;
  context.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) posts++; });
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("html")).toHaveAttribute("data-waiting-for-admission", "true");
  catalog.release();
  try {
    await expect(peer.locator(".till-amounts")).toContainText("Return the full amount");
  } finally { await gate.evaluate(release => release()); }
  await expect(page.getByRole("alertdialog")).toContainText("Don’t return it twice");
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await expect(page.getByText(/Check browser storage before selling/)).toHaveCount(0);
  expect(posts).toBe(0);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

// Keep admission held until the tab really closes. Wait for the transport outcome
// first, since closing a page can release a paused route to the upstream server.
async function withholdCheckoutReply(page: Page) {
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const request = new Request(...args);
      if (request.method !== "POST" || new URL(request.url).pathname !== "/api/v1/orders") return send(...args);
      // Read the entire network response for Playwright, but never deliver it to the till.
      await Promise.allSettled([send(...args).then(response => response.arrayBuffer())]);
      return new Promise<Response>(() => {});
    };
  });
}

type Fixture = Awaited<ReturnType<typeof prepare>>;

async function loseBeforeSend(page: Page, request: APIRequestContext, { drawer, headers, stats }: Fixture) {
  await withholdCheckoutReply(page);
  await page.route("**/api/v1/orders", route => route.abort("failed"), { times: 1 });
  const failed = page.waitForEvent("requestfailed", r => r.method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await page.locator(".pos-action-primary").click();
  const original = await failed;
  const key = original.headers()["idempotency-key"];
  expect(key).toBeTruthy();
  expect(original.headers()["x-checkout-recovery"]).toBeUndefined();
  const saved = await journal(page);
  expect(saved).toHaveLength(2);
  await page.close();
  const check = await request.get(base + "/orders/checkout-result?cashSessionId=" + drawer.id, {
    headers: { ...headers, "Idempotency-Key": key },
  });
  expect(check.status()).toBe(200);
  expect((await check.json()).data).toBeNull();
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  return { key, saved, original };
}

test("closing the sending tab releases fallback admission for the original saved sale", async ({ page, context, request }) => {
  await withoutWebLocks(page);
  const fixture = await prepare(request, page);
  const { session, stats } = fixture;
  await page.locator("#cash-received").fill("10.00");
  const { key, saved } = await loseBeforeSend(page, request, fixture);

  const peer = await context.newPage();
  await withoutWebLocks(peer);
  await visit(peer, session.token, "/pos");
  const retry = peer.getByRole("button", { name: "Retry the same sale" });
  await expect(retry).toBeEnabled();
  expect(await journal(peer)).toEqual(saved);
  const retrying = peer.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await retry.click();
  expect((await retrying).headers()["idempotency-key"]).toBe(key);
  await expect(peer.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(peer)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});

test("closing after commit recovers one receipt even when the original arrives again", async ({ page, context, request }) => {
  await withoutWebLocks(page);
  const { session, headers, product, drawer } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  await withholdCheckoutReply(page);
  const posting = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await page.locator(".pos-action-primary").click();
  const response = await posting;
  expect(response.status()).toBe(201);
  const sale = (await response.json()).data;
  const original = response.request();
  const key = original.headers()["idempotency-key"];
  expect(key).toBeTruthy();
  expect(await journal(page)).toHaveLength(2);
  await page.close();
  const peer = await context.newPage();
  await withoutWebLocks(peer);
  const proof = peer.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders/checkout-result"));
  await visit(peer, session.token, "/pos");
  const verified = await proof;
  expect(verified.status()).toBe(200);
  expect(verified.request().headers()["idempotency-key"]).toBe(key);
  expect((await verified.json()).data.matchedOrderId).toBe(sale.id);
  await expect(peer.locator("[data-receipt]")).toContainText(sale.receiptNumber);
  await expect(peer.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(peer)).toEqual([]);
  const delayed = await request.post(original.url(), { headers: { ...headers, "Idempotency-Key": key }, data: original.postDataJSON() });
  expect(delayed.status()).toBe(200);
  expect((await delayed.json()).data).toMatchObject({ id: sale.id, receiptNumber: sale.receiptNumber });
  const report = await request.get(base + "/cash-sessions/" + drawer.id + "/report", { headers });
  expect((await report.json()).data).toMatchObject({
    stats: { orders: 1, expectedCash: 3, totalSales: 3 },
    events: [{ type: "opening_float", amount: 0 }, { type: "sale", sourceId: sale.payments[0].id, amount: 3 }],
  });
  const history = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
  const movements: StockMovement[] = (await history.json()).data;
  expect(movements.filter(row => row.reason === "sale")).toMatchObject([{ referenceId: sale.id, delta: -1, balanceAfter: 0 }]);
});

test("an upstream original cannot post after a rejected retry and cash handback", async ({ page, context, request }) => {
  const fixture = await prepare(request, page);
  const { session, product, headers, post, stats } = fixture;
  await page.locator("#cash-received").fill("10.00");
  // Capture the entire original upstream. Losing the tab cannot recall a forwarded POST.
  const { key, original } = await loseBeforeSend(page, request, fixture);
  const data = original.postDataJSON();
  await post(`/products/${product.id}/stock-movements`, { delta: -1, reason: "damage" });
  const fresh = await context.newPage();
  await visit(fresh, session.token, "/pos");
  const retry = fresh.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await fresh.getByRole("button", { name: "Retry the same sale" }).click();
  const rejection = await retry;
  expect(rejection.status()).toBe(422);
  expect((await rejection.json()).error.code).toBe("checkout_rejected");
  await expect(fresh.locator(".till-amounts")).toContainText("Return the full amount");
  await fresh.getByRole("button", { name: "Return cash and clear the amount" }).click();
  await fresh.getByRole("alertdialog").getByRole("button", { name: "Cash returned" }).click();
  await expect(fresh.locator("#cash-received")).toHaveValue("");
  await post(`/products/${product.id}/stock-movements`, { delta: 2, reason: "restock" });
  const deliver = () => request.post(original.url(), { headers: { ...headers, "Idempotency-Key": key }, data });
  for (const delayed of await Promise.all([deliver(), deliver()])) {
    expect(delayed.status()).toBe(422);
    expect((await delayed.json()).error.fields.idempotencyKey).toBeTruthy();
  }
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });

  await fresh.reload();
  await expect(fresh.locator(".till-lines article")).toHaveCount(1);
  await fresh.locator("#cash-received").fill("10.00");
  const corrected = fresh.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/v1/orders"));
  await fresh.locator(".pos-action-primary").click();
  expect((await corrected).headers()["idempotency-key"]).not.toBe(key);
  await expect(fresh.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(fresh)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});

async function queueCheckout(page: Page, pending: string, native: boolean) {
  if (native) {
    const gate = await page.evaluateHandle(async key => {
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      await new Promise<void>(held => {
        void navigator.locks.request(key, () => { held(); return gate; });
      });
      return async () => {
        release();
        // The queued checkout holds the same lock until admission and any POST finish.
        await navigator.locks.request(key, () => {});
      };
    }, pending);
    await page.locator(".pos-action-primary").click();
    await page.waitForFunction(async key => (await navigator.locks.query()).pending?.some(lock => lock.name === key), pending);
    return gate;
  }

  // Defer the real IndexedDB open event, then wait for the sender to close
  // its connection. A storage timeout must not pass as a cancelled sale.
  const gate = await page.evaluateHandle(key => {
    const open = indexedDB.open.bind(indexedDB);
    let resume!: () => void;
    let close!: () => void;
    const closed = new Promise<void>(resolve => { close = resolve; });
    indexedDB.open = (...args) => {
      const request = open(...args);
      if (args[0] !== "pos.tender-admission." + key) return request;
      indexedDB.open = open;
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        const db = request.result;
        let entered = false;
        const begin = db.transaction.bind(db);
        db.transaction = (...args) => { entered = true; return begin(...args); };
        const finish = db.close.bind(db);
        db.close = () => { finish(); close(); };
        resume = () => {
          request.dispatchEvent(new Event("success"));
          if (!entered) throw new Error("IndexedDB admission timed out before the cashier changed");
        };
        document.documentElement.dataset.queued = "true";
      }, { once: true });
      return request;
    };
    return async () => { resume(); await closed; };
  }, pending);
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("html")).toHaveAttribute("data-queued", "true");
  return gate;
}

for (const mode of ["Web Locks", "IndexedDB"]) {
  test(`queued checkout stays with the original cashier after sign-out · ${mode}`, async ({ page, request }) => {
    if (mode === "IndexedDB") await withoutWebLocks(page);
    const { owner, post, product, headers, stats, drawer } = await prepare(request, page);
    await post(`/products/${product.id}/stock-movements`, { delta: 1, reason: "restock" });
    const cashier = async (username: string) => {
      const password = crypto.randomUUID();
      const user = await post("/users", { name: username, username, password, role: "cashier" });
      return { id: user.id, username, password };
    };
    const a = await cashier("sara");
    const b = await cashier("rana");
    const login = await request.post(base + "/auth/login", { data: {
      companyCode: owner.companyCode, username: a.username, password: a.password,
    } });
    expect(login.ok()).toBeTruthy();
    const session = (await login.json()).data;
    await visit(page, session.token, "/pos");
    const water = page.getByRole("button", { name: /^Still water/ });
    const cash = page.locator("#cash-received");
    const changeCashier = async (next: typeof a) => {
      await page.getByRole("button", { name: /Sign out|Log out/ }).click();
      await page.locator("#companyCode").fill(owner.companyCode);
      await page.locator("#username").fill(next.username);
      await page.locator("#password").fill(next.password);
      await page.locator('button[type="submit"]').click();
      await expect(water).toBeVisible();
      await expect(page.getByRole("banner")).toContainText(next.username);
    };
    const posts: string[] = [];
    page.on("request", r => {
      if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) posts.push(r.headers()["idempotency-key"]);
    });
    await water.click();
    await cash.fill("10.00");
    const saved = await journal(page);
    expect(saved).toHaveLength(1);
    const scope = `pos.v2.remote.${session.selectedStore.id}.${a.id}.counter`;
    expect(saved[0][0]).toBe(scope + ".accepted");
    const ticket = JSON.parse(saved[0][1]!);
    const key = ticket.acceptedDeviceId + "." + ticket.ticketId;
    expect(await page.evaluate(() => !!navigator.locks)).toBe(mode === "Web Locks");
    const gate = await queueCheckout(page, scope + ".pending", mode === "Web Locks");
    try { await changeCashier(b); }
    finally { await gate.evaluate(release => release()); }
    expect(posts).toEqual([]);
    expect(await journal(page)).toEqual(saved);
    await expect(page.locator(".till-lines article")).toHaveCount(0);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });

    const sell = async (cashierId: string) => {
      const response = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
      await page.locator(".pos-action-primary").click();
      const posted = await response;
      expect(posted.status()).toBe(201);
      const sale = (await posted.json()).data;
      expect(sale).toMatchObject({ cashierId, cashSessionId: drawer.id, registerId: null, total: 3 });
      await expect(page.locator("[data-receipt]")).toContainText(sale.receiptNumber);
      return sale.id;
    };
    await water.click();
    await cash.fill("3.00");
    const second = await sell(b.id);
    expect(posts).toHaveLength(1);
    expect(posts[0]).not.toBe(key);
    expect(await journal(page)).toEqual(saved);
    await page.keyboard.press("Escape");
    await changeCashier(a);
    await expect(cash).toHaveValue("10.00");
    await expect(page.getByTestId("change-due")).toContainText("7.00");
    const first = await sell(a.id);
    expect(posts).toEqual([posts[0], key]);
    expect(await journal(page)).toEqual([]);
    await page.reload();
    await expect(water).toBeVisible();
    await expect(page.locator(".till-lines article")).toHaveCount(0);
    expect(await stats()).toMatchObject({ orders: 2, expectedCash: 6, totalSales: 6 });
    const history = await request.get(base + "/products/" + product.id + "/stock-movements", { headers });
    const movements: StockMovement[] = (await history.json()).data;
    expect(movements.filter(row => row.reason === "sale").map(row => [row.referenceId, row.delta]).sort())
      .toEqual([[first, -1], [second, -1]].sort());
  });
}
