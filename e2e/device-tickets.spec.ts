import { expect, test, type Page } from "@playwright/test";
import { base, bearer, visit } from "./shop";
import { pause, prepare } from "./till";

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
  await page.getByRole("button", { name: "No cash taken" }).click();
  await expect(methods).toBeDisabled();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm no cash" }).click();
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

test("another tab cannot prompt a reversal and removal waits for durable storage", async ({ page, context, request }) => {
  const { session, stats } = await prepare(request, page);
  const methods = (tab: Page) => tab.getByRole("button", { name: "Other methods" });
  const remove = (tab: Page) => tab.getByRole("button", { name: /Remove.*Card/ });
  await methods(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Terminal reference/).fill("fixture-181");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await expect(dialog).toBeHidden();
  const other = await context.newPage();
  await visit(other, session.token, "/pos");
  await expect(other.locator(".till-lines article")).toHaveCount(1);
  await methods(page).click();
  await expect(remove(page)).toBeEnabled();
  await methods(other).click();
  await expect(other.getByRole("dialog")).toContainText("Finish payment in the other tab");
  await expect(remove(other)).toBeDisabled();
  await other.keyboard.press("Escape");
  await remove(page).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("fixture-181");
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
  await warning.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(warning.getByRole("alert")).toContainText("Do not reverse it again");
  await page.keyboard.press("Escape");
  await expect(warning).toBeVisible();
  await expect(other.locator(".pos-action-primary")).toBeDisabled();
  await warning.getByRole("button", { name: "Retry saving" }).click();
  await expect(warning).toBeHidden();
  await expect(remove(page)).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".till-lines article")).toHaveCount(1);
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

test("a live terminal blocks a shared drawer, including before saving and after reload", async ({ page, context, request }) => {
  const { login, stats } = await prepare(request, page);
  const manager = await context.newPage();
  const supervisor = await login();
  await visit(manager, supervisor.token, "/cash-sessions");
  const close = manager.getByRole("button", { name: "Close session", exact: true });
  await expect(close).toBeEnabled();
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Terminal reference/).fill("fixture-180");
  await dialog.getByRole("checkbox").check();
  await expect(close).toBeDisabled({ timeout: 2000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("fixture-180");
  await expect(close).toBeDisabled();
  await page.reload();
  await expect(close).toBeDisabled();
  await expect(page.locator(".till-lines article")).toHaveCount(1);
  await page.getByRole("button", { name: "Other methods" }).click();
  await expect(dialog).toContainText("fixture-180");
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toBeVisible();
  await expect(close).toBeEnabled();
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 0 });
});

test("an abandoned terminal signal releases only when the dialog really ended", async ({ page, request }) => {
  const { session } = await prepare(request, page);
  await page.evaluate(() => {
    const draft = Object.keys(sessionStorage).find(key => key.endsWith(".draft"))!;
    localStorage.setItem(draft.replace(/\.draft$/, ".taking"), "no-live-lock");
  });
  await visit(page, session.token, "/cash-sessions");
  await expect(page.getByRole("button", { name: "Close session", exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".taking"))), { timeout: 2000 }).toEqual([]);
});

test("another tab recovers the hold before first register selection without duplicating the basket", async ({ page, request, context }) => {
  const { post, session, stats } = await prepare(request, page);
  await page.route("**/held-orders", async route => {
    if (route.request().method() !== "POST") return route.continue();
    expect((await route.fetch()).status()).toBe(201);
    return route.abort("failed");
  });
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Confirm held ticket");
  await post("/registers", { name: "Front", code: "R1" });
  await page.goto("about:blank");
  const other = await context.newPage();
  const registers = other.waitForResponse(reply => reply.url().endsWith("/registers"));
  await visit(other, session.token, "/pos");
  expect((await registers).ok()).toBeTruthy();
  await expect(other.getByRole("dialog")).toContainText("Front");
  await page.goto("/pos");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Front");
  await expect(dialog).not.toContainText("Keep this ticket", { timeout: 1500 });
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(page.locator(".till-lines article")).toHaveCount(0);
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  await dialog.getByRole("button", { name: "Resume" }).click();
  await page.locator("#cash-received").fill("3");
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toBeVisible();
  expect(await stats()).toMatchObject({ orders: 1, totalSales: 3 });
});

test("a dropped selection and session refresh cannot freeze returned cash on an ended claim", async ({ page, request }) => {
  const { post, headers, stats, login } = await prepare(request, page);
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Resume" }).click();
  await page.locator("#cash-received").fill("10.00");
  const held = (await (await request.get(base + "/held-orders", { headers })).json()).data[0];
  const register = await post("/registers", { name: "Front", code: "R1" });
  await page.reload();
  await expect(dialog).toContainText("Keep this ticket");
  await page.route("**/registers/select", route => route.abort("failed"), { times: 1 });
  const missed = page.waitForEvent("requestfailed", req => req.url().endsWith("/auth/me"));
  await page.route("**/auth/me", route => route.abort("failed"), { times: 1 });
  await dialog.getByRole("button", { name: "Use register" }).click();
  await missed;
  const peer = { ...bearer((await login()).token), "Idempotency-Key": crypto.randomUUID() };
  expect((await request.post(base + "/registers/select", { headers: peer, data: { registerId: register.id } })).ok()).toBeTruthy();
  const released = await request.post(base + "/held-orders/" + held.id + "/release", { headers: peer, data: {
    claimId: held.claim.id, expectedRegisterId: register.id, reason: "Cash returned on original till", confirmedUnpaid: true,
  } });
  expect(released.ok(), await released.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByText(/no longer open here/)).toBeVisible();
  const returned = page.getByRole("button", { name: "Return cash and clear the amount" });
  await expect(returned).toBeEnabled({ timeout: 2500 });
  await returned.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cash returned" }).click();
  await expect(page.getByRole("button", { name: "Clear this copy" })).toBeEnabled({ timeout: 2000 });
  await page.getByRole("button", { name: "Clear this copy" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Clear this copy" }).click();
  await dialog.getByRole("button", { name: "Use register" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 0, totalSales: 0 });
});

test("an interrupted reversal stays blocked until the operator checks the original reference", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Other methods" }).click();
  await dialog.getByLabel(/Terminal reference/).fill("fixture-314");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await page.getByRole("button", { name: "Other methods" }).click();
  await page.getByRole("button", { name: /Remove.*Card/ }).click();
  await expect(page.getByRole("alertdialog")).toContainText("fixture-314");
  await page.reload();
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await page.keyboard.press("F8");
  await page.getByRole("button", { name: /Review this payment/ }).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("Do not repeat");
  await expect(warning).toContainText("fixture-314");
  await warning.getByRole("button", { name: "Payment still valid" }).click();
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(page.locator(".pos-action-primary")).toBeEnabled();
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});
