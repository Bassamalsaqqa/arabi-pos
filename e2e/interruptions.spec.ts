import { expect, test } from "@playwright/test";
import { base, bearer, visit } from "./shop";
import { pause, prepare } from "./till";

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
  await expect(dialog).toContainText("Card approval is saved on this device");
  await expect(dialog.getByRole("button", { name: "Review ticket" })).toBeEnabled();
  await context.setOffline(false);
  await expect(dialog.getByRole("button", { name: /Record payment/ })).toBeEnabled();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await context.setOffline(true);
  await methods.click();
  await expect(dialog.getByRole("button", { name: /Remove.*Card/ })).toBeEnabled();
  await expect(dialog.getByRole("button", { name: /Record payment/ })).toBeDisabled();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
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
    await confirm.getByRole("button", { name: "I still have the cash" }).click();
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

test("a held ticket created before item units were saved uses the current sellable unit", async ({ page, request }) => {
  const { stats } = await prepare(request, page);
  await page.getByRole("button", { name: "Hold", exact: true }).click();
  await page.getByRole("button", { name: /Resume.*1/ }).click();
  await page.route("**/held-orders/*/claim", async route => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const json = await response.json();
    for (const item of json.data.items) Object.assign(item, { unit: null, nameAr: null, sku: null, barcode: null });
    await route.fulfill({ response, json });
  });
  await page.getByRole("dialog").getByRole("button", { name: "Resume" }).click();
  await expect(page.locator(".till-lines article")).toContainText("Still water");
  await page.locator("#cash-received").fill("3");
  const posted = page.waitForRequest(r => r.url().endsWith("/orders") && r.method() === "POST");
  await page.locator(".pos-action-primary").click();
  expect((await posted).postDataJSON().items[0].expectedUnit).toBe("piece");
  await expect(page.locator("[data-receipt]")).toContainText("3.00");
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});

for (const locale of ["ar", "en"] as const) {
  test(`two tills compete for the last unit and the other cashier can return the cash · ${locale}`,
    async ({ page, browser, baseURL, request }) => {
      const { product, owner, post, stats, headers } = await prepare(request, page);
      const other = await browser.newContext({ baseURL });
      try {
        const second = await other.newPage();
        const stations = [page, second];
        const next = pause();
        let ready = 0;
        for (const [i, station] of stations.entries()) {
          const username = "seller" + i;
          const employee = { username, password: "cashier-example-975" };
          await post("/users", { ...employee, name: "بائع " + i, role: "cashier" });
          const register = await post("/registers", { name: "Till " + i, code: "T" + i });
          const session = await post("/auth/login", { ...employee, companyCode: owner.companyCode });
          const selected = await request.post(base + "/registers/select", { headers: bearer(session.token), data: { registerId: register.id } });
          expect(selected.ok(), await selected.text()).toBeTruthy();
          await visit(station, session.token, "/pos", locale);
          await station.getByRole("button", { name: /^Still water/ }).click();
          await station.locator("#cash-received").fill("10.00");
          await station.route("**/api/v1/orders", async route => {
            if (++ready === 2) next.release();
            await next.gate;
            await route.continue();
          }, { times: 1 });
        }
        const responses = await Promise.all(stations.map(async station => {
          const reply = station.waitForResponse(r => r.url().endsWith("/api/v1/orders") && r.request().method() === "POST");
          await station.locator(".pos-action-primary").click();
          return (await reply).status();
        }));
        expect([...responses].sort()).toEqual([201, 422]);
        await expect(stations[responses.indexOf(201)].locator("[data-receipt]")).toBeVisible();
        const loser = stations[responses.indexOf(422)];
        const message = loser.getByRole("main").getByRole("alert").filter({ hasText: "Still water" });
        await expect(message).toContainText(locale === "ar" ? "نفد المخزون" : "Out of stock");
        await expect(message).toContainText(locale === "ar" ? "أعد النقد" : "Return the cash");
        await expect(loser.locator("#cash-received")).toHaveValue("10.00");
        const amounts = loser.locator(".till-amounts");
        await expect(amounts).toContainText(locale === "ar" ? "أعد المبلغ كاملًا للزبون" : "Return the full amount");
        await expect(amounts).toContainText("10.00");
        await expect(amounts).not.toContainText("7.00");
        await expect(loser.getByTestId("change-due")).toHaveCount(0);
        await expect(loser.locator(".pos-action-primary")).toBeDisabled();
        if (process.env.POS_EVIDENCE_DIR) await loser.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/last-unit-" + locale + ".png", animations: "disabled" });
        await loser.getByRole("button", { name: locale === "ar" ? "أعد النقد للزبون وامسح المبلغ" : "Return cash and clear the amount" }).click();
        const confirm = loser.getByRole("alertdialog");
        await expect(confirm).toContainText("10.00");
        await confirm.getByRole("button", { name: locale === "ar" ? "أعدتُ النقد" : "Cash returned" }).click();
        await loser.getByRole("button", { name: locale === "ar" ? /حذف Still water/ : /Delete Still water/ }).click();
        await expect(loser.locator(".till-lines article")).toHaveCount(0);
        await expect(loser.getByRole("main")).not.toContainText(locale === "ar" ? "اعتماد الأسعار الحالية" : "Accept current prices");
        expect(await stats()).toMatchObject({ orders: 1, totalSales: 3, expectedCash: 3 });
        const lookup = await request.get(base + "/products/find-by-code?code=003300", { headers });
        expect((await lookup.json()).data).toMatchObject({ id: product.id, stockQty: 0 });
      } finally {
        await other.close();
      }
    });
}

test("an approved card can return to the ticket offline without a second terminal action or a sale", async ({ page, context, request }) => {
  const { stats } = await prepare(request, page);
  const methods = page.getByRole("button", { name: "Other methods" });
  await methods.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Terminal reference/).fill("OFF-31");
  await dialog.getByRole("checkbox").check();
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Review ticket" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".pos-action-primary")).toBeDisabled();
  await methods.click();
  await expect(dialog).toContainText("OFF-31");
  await expect(dialog.getByRole("button", { name: /^Remove Card/ })).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(await stats()).toMatchObject({ orders: 0 });
  await context.setOffline(false);
  await expect(page.locator(".pos-action-primary")).toBeEnabled();
  await page.reload();
  await page.locator(".pos-action-primary").click();
  await expect(page.locator("[data-receipt]")).toContainText("OFF-31");
  expect(await stats()).toMatchObject({ orders: 1, cardSales: 3, expectedCash: 0 });
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale} an approved card survives blocked journal reads without a second approval`, async ({ page, request }) => {
    const { stats } = await prepare(request, page);
    const ar = locale === "ar";
    if (ar) await page.getByRole("button", { name: "العربية", exact: true }).click();
    await page.getByRole("button", { name: ar ? "طرق أخرى" : "Other methods" }).click();
    const dialog = page.getByRole("dialog");
    const reference = dialog.getByLabel(ar ? /رقم مرجع العملية/ : /Terminal reference/);
    await reference.fill("CARD-027");
    const approved = dialog.getByRole("checkbox");
    await approved.check();
    const record = dialog.getByRole("button", { name: ar ? /تسجيل الدفعة/ : /Record payment/ });
    await expect(record).toBeEnabled();
    const restore = await page.evaluateHandle(() => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key.endsWith(".accepted")) throw new DOMException("Storage unavailable", "SecurityError");
        return read.call(this, key);
      };
      window.dispatchEvent(new Event("pos:payment-access"));
      return () => { Storage.prototype.getItem = read; };
    });
    const retry = dialog.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" });
    await retry.click();
    await page.keyboard.press("Escape");
    await expect(dialog).toContainText(ar ? "لا تمرّر البطاقة" : "Do not run the card again");
    await expect(record).toBeDisabled();
    await expect(approved).toBeChecked();
    await expect(approved).toBeDisabled();
    await restore.evaluate(unblock => unblock());
    await retry.click();
    await expect(retry).toBeHidden();
    await expect(record).toBeEnabled();
    await expect(reference).toHaveValue("CARD-027");
    await expect(approved).toBeChecked();
    expect(await stats()).toMatchObject({ orders: 0 });
    await record.click();
    await expect(dialog).toBeHidden();
    await page.locator(".pos-action-primary").click();
    await expect(page.locator("[data-receipt]")).toContainText("CARD-027");
    expect(await stats()).toMatchObject({ orders: 1, cardSales: 3, expectedCash: 0 });
  });
}
