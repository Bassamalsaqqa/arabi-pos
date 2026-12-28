import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { admin, base, bearer, visit } from "./shop";
import { prepare } from "./till";

const journal = (page: Page) => page.evaluate(() => Object.entries(localStorage)
  .filter(([key]) => /\.(accepted|pending|review)$/.test(key)).sort());
const recheck = (page: Page) => page.getByText(/couldn’t check your session/);

// Keep the initiating screen mounted until its delayed request returns. Both
// logins and the revocation are real, using only this test shop's sessions.
async function changeLogin(page: Page, request: APIRequestContext, old: string, next: () => Promise<{ token: string }>) {
  expect((await request.post(base + "/auth/logout", { headers: bearer(old) })).status()).toBe(204);
  const { token } = await next();
  await page.evaluate(value => sessionStorage.setItem("pos.remote.merchant-token", value), token);
}

async function reconnect(page: Page, submit: Locator, change: () => Promise<void>) {
  await page.route("**/api/v1/health", async route => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await change();
    await route.fulfill({ response });
  }, { times: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByText(/The server is unavailable/)).toBeVisible();
  await submit.click();
  await expect(recheck(page)).toBeVisible();
}

async function cashierTill(page: Page, request: APIRequestContext) {
  const shop = await prepare(request, page);
  const employee = { username: "till", password: "Test-" + crypto.randomUUID() };
  const lead = { username: "lead", password: "Test-" + crypto.randomUUID() };
  const cashier = await shop.post("/users", { ...employee, role: "cashier", name: "Noor" });
  const manager = await shop.post("/users", { ...lead, role: "manager", name: "Rana", pin: "4848" });
  const staff = (user: typeof employee) => shop.post("/auth/login", { ...user, companyCode: shop.owner.companyCode });
  const signIn = () => staff(employee);
  const first = await signIn();
  await visit(page, first.token, "/pos");
  await page.getByRole("button", { name: /^Still water/ }).click();
  return { ...shop, cashier, manager, first, signIn, managerLogin: () => staff(lead) };
}

test("device review never submits or clears another login’s cash decision", async ({ page, request }) => {
  const { headers, login, stats, cashier, managerLogin } = await cashierTill(page, request);
  await page.locator("#cash-received").fill("10");
  await expect.poll(() => journal(page)).toHaveLength(1);
  const saved = await journal(page);
  expect((await request.patch(base + "/users/" + cashier.id, { headers, data: { active: false } })).ok()).toBeTruthy();
  const supervisor = await login();
  await visit(page, supervisor.token, "/cash-sessions");
  const review = page.getByRole("button", { name: "Review tickets on this device" });
  const dialog = page.getByRole("dialog");
  const save = dialog.getByRole("button", { name: "Save review" });
  const inspect = async () => {
    await review.click();
    await expect(dialog).toContainText("Noor");
    await expect(dialog).toContainText("10.00");
    await dialog.getByRole("textbox").fill("Matched cash and returned the unposted tender");
    await dialog.getByRole("checkbox").check();
  };
  let writes = 0;
  page.on("request", r => { if (r.url().endsWith("/cash-sessions/recoveries")) writes++; });
  await inspect();
  await reconnect(page, save, () => changeLogin(page, request, supervisor.token, managerLogin));
  expect(writes).toBe(0);
  expect(await journal(page)).toEqual(saved);

  // A real resolution with a late reply must keep the lock and the original
  // tender until a fresh inspection confirms it, without another write.
  const renewed = await login();
  await visit(page, renewed.token, "/cash-sessions");
  await inspect();
  await page.route("**/cash-sessions/recoveries", async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await changeLogin(page, request, renewed.token, managerLogin);
    await route.fulfill({ response });
  }, { times: 1 });
  await save.click();
  await expect(recheck(page)).toBeVisible();
  const locked = await journal(page);
  expect(locked).toHaveLength(2);
  expect(locked).toContainEqual(saved[0]);
  expect(locked.some(([key]) => key.endsWith(".review"))).toBe(true);
  await page.getByRole("button", { name: "Try again" }).click();
  await review.click();
  await expect(dialog).toContainText("Review already recorded");
  await save.click();
  await expect(dialog).toBeHidden();
  expect(writes).toBe(1);
  expect(await journal(page)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("a cashier reopens the original account sale after a login change during ordinary and recovery approval", async ({ page, request }) => {
  const { headers, login, post, stats, cashier, manager, first, signIn } = await cashierTill(page, request);
  const customer = await post("/customers", { name: "Aya", phone: "0590000111", creditLimit: 4, paymentTermsDays: 14 });
  let current = first;
  await page.getByRole("button", { name: "Discount", exact: true }).last().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#controlled-discount-value").fill("1.00");
  await dialog.getByRole("button", { name: "Apply discount" }).click();
  await page.getByRole("button", { name: "Other methods" }).click();
  await dialog.getByRole("button", { name: "On account", exact: true }).click();
  await dialog.getByRole("button", { name: /0590000111/ }).click();
  await dialog.locator("#split-amount").fill("2");
  await dialog.getByRole("button", { name: /Add to account/ }).click();
  const complete = page.locator(".pos-action-primary");
  const authorize = dialog.getByRole("button", { name: "Approve this action" });
  const retry = dialog.getByRole("button", { name: "Retry the same sale" });
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() === "POST" && /\/(orders|staff\/(approvals|settlements))$/.test(r.url())) writes.push(new URL(r.url()).pathname);
  });
  const openApproval = async (pending: boolean) => {
    if (pending) {
      await retry.click();
      await dialog.getByRole("button", { name: "Request approval" }).click();
    } else await complete.click();
    await dialog.locator("#approval-pin").fill("٤٨٤٨");
  };
  let originalKey = "";
  for (const pending of [false, true]) {
    await openApproval(pending);
    const saved = await journal(page);
    expect(saved).toHaveLength(pending ? 2 : 1);
    writes.length = 0;
    await reconnect(page, authorize, () => changeLogin(page, request, current.token, login));
    expect(writes).toEqual([]);
    expect(await journal(page)).toEqual(saved);
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
    current = await signIn();
    await visit(page, current.token, "/pos");
    await openApproval(pending);
    if (!pending) {
      // Interrupt the original POST before Laravel receives it. Recovery
      // must renew the grant and preserve the original command and key.
      await page.route("**/api/v1/orders", async route => {
        originalKey = route.request().headers()["idempotency-key"];
        await route.abort("failed");
      }, { times: 1 });
      await authorize.click();
      await expect(retry).toBeEnabled();
      expect(originalKey).toBeTruthy();
    }
  }
  const posted = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
  await authorize.click();
  const response = await posted;
  expect(response.status()).toBe(201);
  expect(response.request().headers()["idempotency-key"]).toBe(originalKey);
  expect((await response.json()).data).toMatchObject({ cashierId: cashier.id, discountApprovedByUserId: manager.id, total: 2 });
  await expect(page.locator("[data-receipt]")).toContainText("2.00");
  expect(await journal(page)).toEqual([]);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 0 });
  const account = await request.get(base + "/customers/" + customer.id, { headers });
  expect((await account.json()).data.customer.totalDebt).toBe(2);
});

test("an unreadable login on receipt lock release withdraws the completed basket until verified", async ({ page, request }) => {
  const { headers, stats } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  let orders = 0;
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/v1/orders")) orders++; });
  // Keep native arbitration. Fail only the first login read after the receipt
  // callback has closed the ticket and before the till receives its result.
  await page.evaluate(() => {
    const lock = navigator.locks.request.bind(navigator.locks);
    Object.defineProperty(navigator.locks, "request", { value: async (...args: Parameters<LockManager["request"]>) => {
      const result = await lock(...args);
      if (args[0].endsWith(".receipt")) {
        const read = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          if (this === sessionStorage && key === "pos.remote.merchant-token") {
            Storage.prototype.getItem = read;
            throw new Error("Transient storage failure");
          }
          return read.call(this, key);
        };
      }
      return result;
    } });
  });
  await page.locator(".pos-action-primary").click();
  await expect(recheck(page)).toBeVisible();
  expect(await journal(page)).toEqual([]);
  await expect(page.locator("[data-receipt], .till-lines article")).toHaveCount(0);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: /^Still water/ })).toContainText("Out of stock");
  await expect(page.locator("[data-receipt], .till-lines article")).toHaveCount(0);
  expect(orders).toBe(1);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
  const lookup = await request.get(base + "/products/find-by-code?code=003300", { headers });
  expect((await lookup.json()).data.stockQty).toBe(0);
});

test("a paused sale stays with its cashier across reconnect and a late settlement reply", async ({ page, request }) => {
  const { session, login, stats, cashier, first, signIn } = await cashierTill(page, request);
  await page.locator("#cash-received").fill("10");
  const headers = await admin(request);
  const subscription = await request.get(base + "/admin/tenants/" + session.tenant.id + "/subscription", { headers });
  const { id, revision } = (await subscription.json()).data;
  expect((await request.post(base + "/admin/subscriptions/" + id + "/pause", {
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { revision, reason: "Interrupted sale" },
  })).ok()).toBeTruthy();
  const rejected = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
  await page.locator(".pos-action-primary").click();
  const original = await rejected;
  expect(original.status()).toBe(409);
  const key = original.request().headers()["idempotency-key"];
  const approve = page.getByTestId("approve-verified");
  const verify = async () => {
    await page.getByRole("button", { name: "Verify recorded payment" }).click();
    await page.locator("#settlement-reason").fill("Matched cash and change");
    await page.locator("#approval-pin").fill("٤٨٤٨");
    await page.getByRole("dialog").getByRole("checkbox").check();
  };
  const writes: string[] = [];
  page.on("request", r => {
    if (r.method() === "POST" && /\/(orders|staff\/settlements)$/.test(r.url())) writes.push(new URL(r.url()).pathname);
  });
  await verify();
  const saved = await journal(page);
  expect(saved).toHaveLength(2);
  await reconnect(page, approve, () => changeLogin(page, request, first.token, login));
  expect(writes).toEqual([]);
  expect(await journal(page)).toEqual(saved);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });

  const renewed = await signIn();
  await visit(page, renewed.token, "/pos");
  await verify();
  await page.route("**/staff/settlements", async route => {
    expect(route.request().postDataJSON().operation.idempotencyKey).toBe(key);
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    expect((await response.json()).data.cashierId).toBe(cashier.id);
    await changeLogin(page, request, renewed.token, login);
    await route.fulfill({ response });
  }, { times: 1 });
  await approve.click();
  await expect(recheck(page)).toBeVisible();
  await expect(page.locator("[data-receipt]")).toHaveCount(0);
  expect(await journal(page)).toEqual(saved);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("access-notice")).toContainText("paused");
  await expect(page.locator("[data-receipt]")).toHaveCount(0);
  expect(await journal(page)).toEqual(saved);
  await visit(page, (await signIn()).token, "/pos");
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await journal(page)).toEqual([]);
  expect(writes).toEqual(["/api/v1/staff/settlements"]);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
});
