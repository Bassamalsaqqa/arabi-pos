import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, bearer, shop, visit } from "./shop";

async function prepare(request: APIRequestContext, page: Page, autoPrint = false) {
  const { headers, session, login, owner } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 0 });
  const category = await post("/categories", { name: "Beverages" });
  const product = await post("/products", { name: "Still water", price: 3, cost: 1, unit: "piece", barcode: "003300",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 1,
    lowStockThreshold: 1, categoryId: category.id });
  if (autoPrint) {
    const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
    settings.receipt.autoPrint = true;
    const saved = await request.patch(base + "/store/settings", { data: { settings }, headers });
    expect(saved.ok()).toBeTruthy();
  }
  await visit(page, session.token, "/pos");
  await expect(page.locator(".pos-canvas > [role=status]")).toHaveCount(0);
  await page.getByRole("button", { name: /^Still water/ }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(1);
  const stats = async () => (await (await request.get(base + "/cash-sessions/" + drawer.id + "/stats", { headers })).json()).data;
  return { session, headers, product, stats, post, login, owner };
}

function pause() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  return { gate, release };
}

test("cash entry is immutable while the post is in flight, including the on-screen keypad", async ({ request, page }) => {
  const { stats } = await prepare(request, page);
  const sale = pause();
  const posted = pause();
  await page.route("**/api/v1/orders", async route => {
    const response = await route.fetch();
    posted.release();
    await sale.gate;
    await route.fulfill({ response });
  });
  await page.locator("#cash-received").fill("10.00");
  await page.locator(".pos-action-primary").click();
  await posted.gate;
  try {
    await expect(page.getByRole("button", { name: "Open numeric keypad" })).toBeDisabled({ timeout: 1000 });
    await expect(page.locator("#cash-received")).toBeDisabled();
    await page.keyboard.press("F8");
  } finally {
    sale.release();
  }
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  await page.keyboard.press("Escape");
  await expect(page.locator(".till-lines article")).toHaveCount(0);
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3 });
});

for (const lost of [true, false]) {
  test(`a second tab recovers a posted cash ticket once, original response ${lost ? "dropped" : "delivered"}`, async ({ page, request, context }) => {
    await context.addInitScript(() => {
      window.print = () => {
        localStorage.setItem("test.prints", String(Number(localStorage.getItem("test.prints")) + 1));
        window.dispatchEvent(new Event("afterprint"));
      };
    });
    const { stats, session } = await prepare(request, page, true);
    const sale = pause();
    const posted = pause();
    await page.route("**/api/v1/orders", async route => {
      const response = await route.fetch();
      posted.release();
      await sale.gate;
      if (lost) return route.abort("failed");
      await route.fulfill({ response });
    });
    await page.locator("#cash-received").fill("10.00");
    await page.locator(".pos-action-primary").click();
    await posted.gate;
    const other = await context.newPage();
    const settings = pause();
    if (lost) await other.route("**/api/v1/store", async route => {
      await settings.gate;
      await route.continue();
    });
    try {
      await visit(other, session.token, "/pos");
      await expect.poll(() => other.evaluate(() => Object.keys(localStorage).some(key => key.endsWith(".pending")))).toBe(false);
      settings.release();
      await expect(other.locator("[data-receipt]")).toContainText("7.00");
    } finally {
      settings.release();
      sale.release();
    }
    await expect.poll(() => other.evaluate(() => localStorage.getItem("test.prints"))).toBe("1");
    await expect(page.locator(".till-lines article")).toHaveCount(0);
    await expect(page.locator(".pos-action-primary")).toBeDisabled();
    await page.keyboard.press("F8");
    await page.reload();
    await expect(page.locator(".till-products")).toBeVisible();
    await expect(page.locator(".till-lines article")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("test.prints"))).toBe("1");
    expect(await stats()).toMatchObject({ orders: 1, totalSales: 3 });
    await other.close();
  });
}

test("a fresh tab keeps counted cash if the first post never arrived and the saved retry is rejected", async ({ page, request, context }) => {
  const { session, headers, product, stats } = await prepare(request, page);
  await page.route("**/api/v1/orders", route => route.abort("failed"));
  await page.locator("#cash-received").fill("10.00");
  await page.locator(".pos-action-primary").click();
  await expect(page.getByRole("dialog")).toContainText("Sale awaiting confirmation");
  await page.close();
  const changed = await request.patch(base + "/products/" + product.id, { headers, data: { price: 3.2 } });
  expect(changed.ok(), await changed.text()).toBeTruthy();
  const fresh = await context.newPage();
  await visit(fresh, session.token, "/pos");
  await fresh.getByRole("button", { name: "Retry the same sale" }).click();
  await expect(fresh.getByRole("dialog")).toBeHidden();
  await expect(fresh.locator(".till-lines")).toContainText("Still water");
  await expect(fresh.locator("#cash-received")).toHaveValue("10.00");
  await expect(fresh.locator(".pos-action-primary")).toBeDisabled();
  await expect(fresh.getByRole("main")).toContainText("3.20");
  expect(await stats()).toMatchObject({ orders: 0 });
});

test("stock or connection problems block new tenders and allow corrections to existing ones", async ({ page, request, context }) => {
  await prepare(request, page);
  const methods = page.getByRole("button", { name: "Other methods" });
  await page.getByRole("button", { name: /Increase quantity Still water/ }).click();
  await expect(page.getByRole("main")).toContainText("availability changed");
  await expect(methods).toBeDisabled();
  await expect(page.locator("#cash-received")).toBeDisabled();
  await page.getByRole("button", { name: /Decrease quantity Still water/ }).click();
  await methods.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#split-amount").fill("1.00");
  await dialog.getByRole("checkbox").check();
  await context.setOffline(true);
  await expect(dialog.getByRole("button", { name: /Record payment/ })).toBeDisabled();
  await context.setOffline(false);
  await expect(dialog.getByRole("button", { name: /Record payment/ })).toBeEnabled();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await context.setOffline(true);
  await methods.click();
  await expect(dialog.getByRole("button", { name: /Remove.*Card/ })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /Record payment/ })).toBeDisabled();
  await context.setOffline(false);
});

test("short and punctuated keyboard scans do not activate the focused sale button", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  await page.getByRole("button", { name: "Exact amount" }).click();
  for (const code of ["123", "AB.12", "A/B1"]) {
    await page.locator(".pos-action-primary").focus();
    await page.keyboard.type(code, { delay: 10 });
    await page.keyboard.press("Enter");
    await expect(page.locator(".pos-action-primary")).toBeEnabled();
    await expect(page.locator(".till-products input").first()).toHaveValue(code);
  }
  expect(await stats()).toMatchObject({ orders: 0 });
});

test("a scanner burst pauses at the required option and adds the next product in order", async ({ page, request }) => {
  const { product, post } = await prepare(request, page);
  const group = await post("/modifier-groups", { name: "Milk", selectionType: "single", required: true,
    minSelect: 1, maxSelect: 1, options: [{ name: "Oat milk", priceDelta: 0.25 }] });
  await post("/products", { name: "Fresh coffee", price: 8, cost: 4, unit: "piece", barcode: "005507",
    productType: "retail_item", modifierGroupIds: [group.id], active: true, trackStock: true, stockQty: 4,
    lowStockThreshold: 1, categoryId: product.categoryId });
  await page.reload();
  await expect(page.getByRole("button", { name: /^Fresh coffee/ })).toBeVisible();
  const input = page.locator(".till-products input").first();
  await input.fill("005507");
  await input.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Oat milk");
  await page.keyboard.press("F9");
  await page.keyboard.type("005507");
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByText("Oat milk")).toBeVisible({ timeout: 1500 });
  await dialog.getByRole("button", { name: /Oat milk/ }).click();
  await dialog.getByRole("button", { name: /Add to ticket/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".till-lines article")).toHaveCount(2);
  await expect(page.locator(".till-lines article").last()).toContainText("Fresh coffee");
  await expect(page.locator(".till-amounts")).toContainText("11.25");
  await expect(input).toBeFocused();
});

test("sign-out invalidates a matching tab even when the network is disconnected", async ({ page, request, context }) => {
  const { session } = await prepare(request, page);
  const peer = await context.newPage();
  await visit(peer, session.token, "/pos");
  await expect(peer.locator(".till-products")).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("button", { name: /Sign out|Log out/ }).click();
  await expect(page).toHaveURL(/login/);
  await expect(peer).toHaveURL(/login/);
  expect(await peer.evaluate(() => sessionStorage.getItem("pos.remote.merchant-token"))).toBeNull();
  expect(await peer.evaluate(() => JSON.stringify(localStorage))).not.toContain(session.token);
  await context.setOffline(false);
});

test("register selection lost after commit refreshes the displayed device and every matching tab", async ({ page, request, context }) => {
  const { session, headers, post } = await prepare(request, page);
  const first = await post("/registers", { name: "Counter A", code: "A" });
  await post("/registers", { name: "Counter B", code: "B" });
  const selection = await request.post(base + "/registers/select", { headers, data: { registerId: first.id } });
  expect(selection.ok()).toBeTruthy();
  await page.reload();
  const peer = await context.newPage();
  await visit(peer, session.token, "/pos");
  for (const tab of [page, peer]) await expect(tab.getByRole("banner")).toContainText("Counter A");
  await page.route("**/registers/select", async route => {
    expect((await route.fetch()).ok()).toBeTruthy();
    return route.abort("failed");
  });
  await page.getByTitle("Switch register").click();
  await expect(page.locator("#staff-choice")).toHaveCount(0);
  await page.locator("#register-choice").selectOption({ label: "Counter B · B" });
  await page.getByRole("button", { name: "Use register" }).click();
  await expect(page.getByRole("banner")).toContainText("Counter B");
  await peer.bringToFront();
  await expect(peer.getByRole("banner")).toContainText("Counter B");
});

test("held sale survives a lost claim, bars a second register and can be returned unpaid", async ({ page, context, request }) => {
  const { login, post, headers, stats } = await prepare(request, page);
  const a = await post("/registers", { name: "Counter A", code: "A" });
  const b = await post("/registers", { name: "Counter B", code: "B" });
  const other = await login();
  for (const [registerId, auth] of [[a.id, headers], [b.id, bearer(other.token)]]) {
    const response = await request.post(base + "/registers/select", { headers: auth, data: { registerId } });
    expect(response.ok()).toBeTruthy();
  }
  await page.reload();
  await expect(page.getByRole("banner")).toContainText("Counter A");
  await page.getByRole("button", { name: /^Still water/ }).click();
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  const resume = page.getByRole("dialog").getByRole("button", { name: "Resume" });
  const keys = new Set<string>();
  await page.route("**/held-orders/*/claim", async route => {
    keys.add(route.request().headers()["idempotency-key"]);
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    return route.abort("failed");
  }, { times: 1 });
  page.on("request", req => {
    if (req.url().endsWith("/claim")) keys.add(req.headers()["idempotency-key"]);
  });
  await resume.click();
  await expect(page.getByRole("dialog")).toContainText("Counter A", { timeout: 8000 });
  await resume.click();
  await expect(page.locator("#cash-received")).toBeEnabled();
  expect(keys.size).toBe(1);
  await page.reload();
  await expect(page.locator("#cash-received")).toBeEnabled();
  const peer = await context.newPage();
  await visit(peer, other.token, "/pos");
  const open = peer.getByRole("button", { name: /Resume.*1/ });
  await open.click();
  const dialog = peer.getByRole("dialog");
  await expect(dialog).toContainText("Counter A");
  await expect(dialog.getByRole("button", { name: "Resume" })).toHaveCount(0);
  await expect(peer.locator(".till-lines article")).toHaveCount(0);
  await expect(peer.locator("#cash-received")).toHaveCount(0);
  await expect(peer.locator(".pos-action-primary")).toBeDisabled();
  await peer.keyboard.press("Escape");
  await page.bringToFront();
  await page.getByRole("button", { name: "Delete Still water" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /unpaid/i }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(0);
  await peer.bringToFront();
  await open.click();
  await dialog.getByRole("button", { name: "Resume" }).click();
  await peer.locator("#cash-received").fill("10");
  await peer.locator(".pos-action-primary").click();
  await expect(peer.locator("[data-receipt]")).toContainText("7.00");
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3 });
});

test("a supervisor can recover a lost device only after checking payment and the original till stops taking money", async ({ page, context, request }) => {
  const { login, stats } = await prepare(request, page);
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Resume" }).click();
  await expect(page.locator("#cash-received")).toBeEnabled();
  const peer = await context.newPage();
  await visit(peer, (await login()).token, "/pos");
  await peer.getByRole("button", { name: /Resume.*1/ }).click();
  await peer.getByRole("button", { name: /Release ticket H-/ }).click();
  const confirm = peer.getByRole("alertdialog");
  const release = confirm.getByRole("button", { name: "Release ticket" });
  await expect(release).toBeDisabled();
  await confirm.getByRole("textbox").fill("Register unplugged, checked with cashier");
  await expect(release).toBeDisabled();
  await confirm.getByRole("checkbox").check();
  await release.click();
  await expect(peer.getByRole("dialog").getByRole("button", { name: "Resume" })).toBeEnabled();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/no longer open here/)).toBeVisible();
  await expect(page.locator("#cash-received")).toBeDisabled();
  await page.getByRole("button", { name: "Clear this copy" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear this copy" }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 0, totalSales: 0 });
});

for (const scenario of ["cash", "part", "reload"] as const) {
  test("disabled tender stays visible until physically reconciled · " + scenario, async ({ page, request }) => {
    const { headers, stats } = await prepare(request, page);
    const methods = page.getByRole("button", { name: "Other methods" });
    const cash = page.locator("#cash-received");
    const dialog = page.getByRole("dialog");
    const confirm = page.getByRole("alertdialog");
    const complete = page.locator(".pos-action-primary");
    const split = scenario !== "cash";
    if (split) {
      await methods.click();
      await dialog.locator("#split-amount").fill("1.00");
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: /Record payment/ }).click();
    }
    await cash.fill("10.00");
    const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
    if (scenario === "part") settings.payments.cardEnabled = false;
    else settings.payments.cashEnabled = false;
    expect((await request.patch(base + "/store/settings", { data: { settings }, headers })).ok()).toBeTruthy();
    if (scenario === "reload") await page.reload({ waitUntil: "domcontentloaded" });
    else {
      const rejected = page.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
      await complete.click();
      expect((await rejected).status()).toBe(422);
    }
    await expect(page.getByRole("main")).toContainText("Payment method disabled", { timeout: 6500 });
    await expect(cash).toHaveValue("10.00");
    await expect(cash).toBeDisabled();
    await expect(complete).toBeDisabled();
    const correct = page.getByRole("button", { name: "Return cash and clear the amount" });
    await correct.click();
    await expect(confirm).toContainText("10.00");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(cash).toHaveValue("10.00");
    await correct.click();
    await confirm.getByRole("button", { name: "Cash returned" }).click();
    await expect(confirm).toBeHidden();
    await expect(methods).toBeEnabled();
    if (split) {
      await methods.click();
      await expect(dialog).toContainText("1.00");
      await dialog.getByRole("button", { name: /Remove.*Card/ }).click();
      await confirm.getByRole("button", { name: /Remove/ }).click();
      await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    }
    await expect(page.getByRole("button", { name: /Increase quantity Still water/ })).toBeEnabled();
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });
}

test("a counted ticket on a disabled register blocks another employee from closing the shared drawer", async ({ page, request, context }) => {
  const { post, owner, headers, session } = await prepare(request, page);
  const one = await post("/registers", { name: "Window", code: "WIN" });
  const two = await post("/registers", { name: "Door", code: "DR" });
  const user = { username: "till", password: "sample-987654" };
  await post("/users", { ...user, role: "cashier", name: "Other staff" });
  const other = await post("/auth/login", { ...user, companyCode: owner.companyCode });
  await post("/registers/select", { registerId: one.id });
  expect((await request.post(base + "/registers/select", { headers: bearer(other.token), data: { registerId: two.id } })).ok()).toBeTruthy();
  await visit(page, session.token, "/pos");
  await page.getByRole("button", { name: /^Still water/ }).click();
  await page.locator("#cash-received").fill("10.00");
  await page.close();
  const toggle = async (active: boolean) => {
    const response = await request.patch(base + "/registers/" + one.id, { headers, data: { active } });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  await toggle(false);
  const peer = await context.newPage();
  await visit(peer, other.token, "/cash-sessions");
  const close = peer.getByRole("button", { name: "Close session", exact: true });
  await expect(peer.getByRole("main")).toContainText("Tickets to resolve on this device · 1");
  await expect(close).toBeDisabled();
  await expect(peer.getByRole("main")).not.toContainText("Still water");
  await expect(peer.getByRole("main")).not.toContainText("10.00");
  const original = await context.newPage();
  await visit(original, session.token, "/pos");
  await expect(original.getByRole("dialog")).toContainText("WIN");
  await expect(original.getByRole("dialog")).toContainText("Reactivate");
  await toggle(true);
  await original.reload({ waitUntil: "domcontentloaded" });
  await expect(original.locator("#cash-received")).toHaveValue("10.00");
  await original.locator(".pos-action-primary").click();
  await expect(original.getByRole("dialog")).toBeVisible();
  await expect(close).toBeEnabled();
});

for (const mode of ["cash", "part"] as const) {
  test("a first register can take over an unassigned ticket with its original tender · " + mode, async ({ page, request }) => {
    const { stats, post } = await prepare(request, page);
    const dialog = page.getByRole("dialog");
    if (mode === "part") {
      await page.getByRole("button", { name: "Other methods" }).click();
      await dialog.locator("#split-amount").fill("1.00");
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: /Record payment/ }).click();
    }
    await page.locator("#cash-received").fill("10.00");
    const device = await post("/registers", { name: "Front", code: "R1" });
    await page.reload();
    await expect(dialog).toContainText("Front");
    await expect(dialog).toContainText("Keep this ticket");
    await expect(dialog).toContainText("10.00");
    await page.route("**/registers/select", async route => {
      expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort("failed");
    });
    await dialog.getByRole("button", { name: "Use register" }).click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.locator("#cash-received")).toHaveValue("10.00");
    const sale = page.waitForRequest(r => r.url().endsWith("/orders") && r.method() === "POST");
    await page.locator(".pos-action-primary").click();
    const data = (await sale).postDataJSON();
    expect(data.expectedRegisterId).toBe(device.id);
    expect(data.payments).toHaveLength(mode === "cash" ? 1 : 2);
    await expect.poll(stats).toMatchObject({ orders: 1, totalSales: 3 });
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".accepted") || key.endsWith(".pending")))).toEqual([]);
  });
}

for (const failure of ["drop", "offline", "throttle"] as const) {
  test("PIN switch checks the active login after a " + failure, async ({ page, request }) => {
    const { post } = await prepare(request, page);
    await post("/users", { username: "rana", name: "Rana", password: "new-login-test", pin: "0123", role: "cashier" });
    await page.route("**/staff/switch", async route => {
      if (failure === "throttle") return route.fulfill({ status: 429, json: { error: { code: "too_many_attempts" } } });
      if (failure === "drop") expect((await route.fetch()).ok()).toBeTruthy();
      await route.abort("failed");
    });
    await page.getByTitle("Switch employee").click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#staff-choice").selectOption({ label: "Rana · rana" });
    await dialog.locator("#staff-pin").fill("۰۱۲۳");
    await dialog.getByRole("button", { name: "Confirm" }).click();
    if (failure === "drop") {
      await expect(page).toHaveURL(/login/);
      expect(await page.evaluate(() => sessionStorage.getItem("pos.remote.merchant-token"))).toBeNull();
    } else {
      await expect(dialog.getByRole("alert")).toContainText(failure === "offline" ? "Could not connect" : "Too many attempts");
      await expect(dialog.locator("#staff-pin")).toHaveValue("");
      await expect(page.locator("header:visible").first()).toContainText("Shop Owner");
    }
  });
}

test("a different unpaid basket cannot accept a second tender on the same counter", async ({ page, context, request }) => {
  const { session, stats } = await prepare(request, page);
  const other = await context.newPage();
  await visit(other, session.token, "/pos");
  await other.getByRole("button", { name: /^Still water/ }).click();
  await expect(other.locator("#cash-received")).toBeEnabled();
  await page.locator("#cash-received").fill("10.00");
  await expect(other.locator("#cash-received")).toBeDisabled();
  const methods = other.getByRole("button", { name: "Other methods" });
  await expect(methods).toBeDisabled();
  await expect(other.getByRole("main")).toContainText("Finish payment in the other tab");
  await other.reload();
  await expect(methods).toBeDisabled();
  await page.locator("#cash-received").clear();
  await expect(methods).toBeEnabled();
  await methods.click();
  const dialog = other.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).toBeEnabled();
  await expect(page.locator("#cash-received")).toBeDisabled();
  await dialog.getByLabel(/Terminal reference/).fill("card-107");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await expect(dialog).toHaveCount(0);
  await other.reload();
  await methods.click();
  await expect(dialog).toContainText("card-107");
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await other.locator(".pos-action-primary").click();
  await expect(other.locator("[data-receipt]")).toBeVisible();
  await expect(page.locator(".till-lines article")).toHaveCount(1);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 0 });
});

test("no missing card reference when browser persistence runs out of space", async ({ page, request }) => {
  await prepare(request, page);
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Terminal reference/).fill("reference-128");
  await dialog.getByRole("checkbox").check();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.endsWith(".accepted")) throw new DOMException("Storage full", "QuotaExceededError");
      return write.call(this, key, value);
    };
  });
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await expect(dialog.getByLabel(/Terminal reference/)).toHaveValue("reference-128");
  await expect(dialog.getByRole("alert")).toContainText("Check browser storage");
  await expect(dialog.getByRole("checkbox")).toBeChecked();
});

test("a hold posted before the first register is added leaves one recoverable copy", async ({ page, request }) => {
  const { post, stats } = await prepare(request, page);
  await page.route("**/held-orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    expect((await route.fetch()).status()).toBe(201);
    return route.abort("failed");
  });
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await page.unroute("**/held-orders");
  await post("/registers", { name: "Front", code: "R1" });
  await page.reload();
  await expect(dialog).toContainText("Front");
  await expect(dialog).not.toContainText("Keep this ticket");
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(0);
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  await dialog.getByRole("button", { name: "Resume" }).click();
  await page.locator("#cash-received").fill("3");
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toBeVisible();
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3 });
});

test("assigning the first register locks edits in another tab until the transfer is confirmed", async ({ page, context, request }) => {
  const { session, post } = await prepare(request, page);
  await page.locator("#cash-received").fill("10.00");
  const other = await context.newPage();
  await visit(other, session.token, "/pos");
  await expect(other.locator("#cash-received")).toHaveValue("10.00");
  await post("/registers", { name: "Front", code: "R1" });
  const pending = pause();
  const selecting = pause();
  await page.route("**/registers/select", async route => {
    selecting.release();
    await pending.gate;
    return route.continue();
  });
  await page.reload();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Use register" }).click();
  await selecting.gate;
  try {
    await expect(other.locator("#cash-received")).toBeDisabled({ timeout: 2000 });
  } finally {
    pending.release();
  }
  await expect(dialog).toBeHidden();
  await Promise.all([page.reload(), other.reload()]);
  for (const tab of [page, other]) await expect(tab.locator("#cash-received")).toHaveValue("10.00");
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".counter.accepted") || key.endsWith(".assign")))).toEqual([]);
});

test("a released claim can be reconciled before selecting the first register", async ({ page, request }) => {
  const { post, headers, stats } = await prepare(request, page);
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Resume" }).click();
  await page.locator("#cash-received").fill("10.00");
  const held = (await (await request.get(base + "/held-orders", { headers })).json()).data[0];
  await post("/held-orders/" + held.id + "/release", { claimId: held.claim.id, expectedRegisterId: null,
    reason: "Cash physically returned, no sale recorded", confirmedUnpaid: true });
  await post("/registers", { name: "Front", code: "R1" });
  await page.reload();
  await expect(page.getByText(/no longer open here/)).toBeVisible();
  await page.getByRole("button", { name: "Return cash and clear the amount" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cash returned" }).click();
  await page.getByRole("button", { name: "Clear this copy" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear this copy" }).click();
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 0, totalSales: 0 });
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".accepted") || key.endsWith(".pending")))).toEqual([]);
});

for (const state of ["posted", "unposted", "part"] as const) {
  test("supervisor reconciles a disabled cashier on this browser without a new sale · " + state, async ({ page, context, request }) => {
    const { owner, headers, session, post, stats } = await prepare(request, page);
    const employee = { username: "till", password: "staff-test-87654" };
    const cashier = await post("/users", { ...employee, role: "cashier", name: "Nour" });
    const login = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
    const till = await context.newPage();
    await visit(till, login.token, "/pos");
    await till.getByRole("button", { name: /^Still water/ }).click();
    if (state === "part") {
      await till.getByRole("button", { name: "Other methods" }).click();
      const dialog = till.getByRole("dialog");
      await dialog.locator("#split-amount").fill("1.05");
      await dialog.getByLabel(/Terminal reference/).fill("fixture-150");
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: /Record payment/ }).click();
    } else {
      await till.locator("#cash-received").fill("10.00");
      if (state === "posted") {
        await till.route("**/orders/checkout-result?*", route => route.abort("failed"));
        await till.route("**/api/v1/orders", async route => {
          expect((await route.fetch()).status()).toBe(201);
          await route.abort("failed");
        });
        await till.locator(".pos-action-primary").click();
        await expect(till.getByRole("dialog")).toContainText("Sale awaiting confirmation");
      }
    }
    await till.close();
    const disabled = await request.patch(base + "/users/" + cashier.id, { headers, data: { active: false } });
    expect(disabled.ok(), await disabled.text()).toBeTruthy();
    const ar = state === "part";
    if (ar) await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, session.token, "/cash-sessions", ar ? "ar" : "en");
    const close = page.getByRole("button", { name: ar ? "إغلاق الجلسة" : "Close session", exact: true });
    await expect(close).toBeDisabled();
    const review = page.getByRole("button", { name: ar ? "مراجعة فواتير الجهاز" : "Review tickets on this device" });
    await expect(review).toBeVisible();
    await review.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Nour");
    await expect(dialog).not.toContainText("Still water");
    if (state === "posted") {
      await expect(dialog).toContainText("R-000001");
      await expect(dialog).toContainText("3.00");
      await expect(dialog).toContainText("7.00");
    } else if (state === "unposted") {
      await expect(dialog).toContainText("No sale recorded");
      await expect(dialog).toContainText("10.00");
    } else {
      await expect(dialog).toContainText("1.05");
      await expect(dialog).toContainText("fixture-150");
    }
    const submit = dialog.getByRole("button", { name: ar ? "حفظ المراجعة" : "Save review" });
    await expect(submit).toBeDisabled();
    await dialog.getByRole("textbox").fill("Checked ledger and terminal and returned any unposted tender");
    await expect(submit).toBeDisabled();
    await dialog.getByRole("checkbox").check();
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/supervisor-" + state + ".png" });
    if (state === "unposted") {
      await page.route("**/cash-sessions/recoveries", async route => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort("failed");
      }, { times: 1 });
      await submit.click();
      await expect(dialog.getByRole("alert")).toBeVisible();
      expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".accepted")))).toHaveLength(1);
      await page.keyboard.press("Escape");
      await expect(close).toBeDisabled();
      await page.reload();
      await review.click();
      await expect(dialog).toContainText("Review already recorded");
    }
    await submit.click();
    await expect(dialog).toHaveCount(0);
    await expect(close).toBeEnabled();
    await page.reload();
    await expect(close).toBeEnabled();
    expect(await stats()).toMatchObject({ orders: state === "posted" ? 1 : 0, expectedCash: state === "posted" ? 3 : 0 });
    expect((await request.get(base + "/auth/me", { headers: bearer(login.token) })).status()).toBe(401);
  });
}
