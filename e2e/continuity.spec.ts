import { expect, test, type APIRequestContext } from "@playwright/test";
import { admin, base, visit } from "./shop";
import { pause, prepare } from "./till";

async function billing(request: APIRequestContext, tenant: string) {
  const headers = await admin(request);
  const current = async () => {
    const response = await request.get(base + "/admin/tenants/" + tenant + "/subscription", { headers });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).data;
  };
  return async (operation: "pause" | "resume" | "due") => {
    const terms = await current();
    const edit = operation === "due";
    const res = await request.fetch(base + "/admin/subscriptions/" + terms.id + (edit ? "" : "/" + operation), {
      method: edit ? "PATCH" : "POST", headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { revision: terms.revision, reason: "Test access", ...(edit ? { billingStatus: "due" } : {}) },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  };
}

for (const locale of ["ar", "en"] as const) {
  test("a pause during on-account removal keeps a ticket for review without reporting cash · " + locale, async ({ page, request }) => {
    const { session, post, stats } = await prepare(request, page);
    await post("/customers", { name: "Aya", phone: "0590000111", creditLimit: 4, paymentTermsDays: 14 });
    const change = await billing(request, session.tenant.id);
    const other = page.getByRole("button", { name: "Other methods" });
    const dialog = page.getByRole("dialog");
    await other.click();
    await dialog.getByRole("button", { name: "On account", exact: true }).click();
    await dialog.getByRole("button", { name: /0590000111/ }).click();
    await dialog.getByRole("button", { name: "Add to account" }).click();
    await expect(dialog).toHaveCount(0);
    await other.click();
    await dialog.getByRole("button", { name: /^Remove / }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await change("pause");
    await visit(page, session.token, "/pos", locale);
    const review = page.getByRole("status").filter({ hasText: "3.00" });
    await expect(review).toContainText(locale === "ar" ? "مراجعة الفاتورة" : "Review ticket");
    await expect(review).not.toContainText(/received money|returned|مبلغ مستلم|لردّ المبلغ/);
    await change("resume");
    await page.reload();
    await expect(page.getByRole("button", { name: /Review removal|راجع إزالة المبلغ/ })).toBeEnabled();
    await expect(page.locator(".pos-action-primary")).toBeDisabled();
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  });

  test("subscription warning, pause and renewal retain receipt history and close actions · " + locale, async ({ page, request }) => {
    const { session, stats } = await prepare(request, page);
    const change = await billing(request, session.tenant.id);
    await page.locator("#cash-received").fill("10.00");
    await page.locator(".pos-action-primary").click();
    await expect(page.locator("[data-receipt]")).toBeVisible();
    await page.keyboard.press("Escape");
    await change("due");
    if (locale === "ar") await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, session.token, "/pos", locale);
    const notice = page.getByTestId("access-notice");
    await expect(notice).toContainText(locale === "ar" ? "دفعة الاشتراك" : "Subscription payment");
    await expect(page.locator(".till-products")).toBeVisible();
    await change("pause");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toContainText(locale === "ar" ? "متوقف" : "paused");
    await expect(page.locator("#cash-received")).toHaveCount(0);
    await expect(page.locator(".pos-action-primary")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/pause-" + locale + ".png" });
    await page.getByTestId("paused-receipts").click();
    await expect(page.getByText("R-000001").first()).toBeVisible();
    await page.goto("/cash-sessions");
    await expect(page.getByRole("button", { name: locale === "ar" ? "إغلاق الجلسة" : "Close session", exact: true })).toBeEnabled();
    await expect(page.getByTestId("cash-movement")).toHaveCount(0);
    await change("resume");
    await notice.getByRole("button").click();
    await expect(notice).toContainText(locale === "ar" ? "دفعة الاشتراك" : "Subscription payment");
    await expect(page.getByTestId("cash-movement")).toBeVisible();
    expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
  });
}

test("a pause between counted cash and receipt needs exact supervisor settlement after reload", async ({ page, request }) => {
  const { session, post, stats } = await prepare(request, page);
  await post("/users", { role: "manager", name: "Rana", username: "rana", password: "test-pass-123", pin: "0043" });
  const change = await billing(request, session.tenant.id);
  await page.locator("#cash-received").fill("10.00");
  await change("pause");
  const rejected = page.waitForResponse(response => response.url().endsWith("/api/v1/orders") && response.request().method() === "POST");
  await page.locator(".pos-action-primary").click();
  expect((await rejected).status()).toBe(409);
  const review = page.getByRole("button", { name: "Verify recorded payment" });
  await expect(review).toBeEnabled();
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
  await page.reload();
  await expect(review).toBeEnabled();
  await review.click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toContainText("10.00");
  await expect(dialog).toContainText("7.00");
  await dialog.locator("#approval-pin").fill("٠٠٤٣");
  const approve = dialog.getByTestId("approve-verified");
  await expect(approve).toBeDisabled();
  await dialog.locator("#settlement-reason").fill("I checked the counted tender and change");
  await expect(approve).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await approve.click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("access-notice")).toContainText("paused");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3, totalSales: 3 });
  const stock = await request.get(base + "/products?active=all", { headers: { Authorization: "Bearer " + session.token } });
  const water = (await stock.json()).data.find((row: { name: string }) => row.name === "Still water");
  expect(Number(water.stockQty)).toBe(0);
});

test("a signed-in owner without a PIN can verify money accepted before submission", async ({ page, request }) => {
  const { session, owner, stats } = await prepare(request, page);
  const change = await billing(request, session.tenant.id);
  await page.locator("#cash-received").fill("10.00");
  await change("pause");
  await page.reload();
  await page.getByRole("button", { name: "Review received money" }).click();
  await page.getByRole("button", { name: "Verify recorded payment" }).click();
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toContainText("your own password");
  await dialog.locator("#settlement-reason").fill("Counted 10, change 7");
  await dialog.locator("#approval-pin").fill(owner.password);
  await dialog.getByRole("checkbox").check();
  await dialog.getByTestId("approve-verified").click();
  await expect(page.locator("[data-receipt]")).toContainText("7.00");
  expect(await stats()).toMatchObject({ orders: 1, expectedCash: 3 });
});

for (const locale of ["ar", "en"] as const) test.describe("Interrupted cash · " + locale, () => {
  test.use({ hasTouch: locale === "ar" });
  test("a paused shift keeps erased cash separate until supervisor reconciliation", async ({ page, request }) => {
    const { session, stats } = await prepare(request, page);
    const change = await billing(request, session.tenant.id);
    await page.locator("#cash-received").fill("10.00");
    await page.locator("#cash-received").fill("");
    await change("pause");
    const ar = locale === "ar";
    if (ar) await page.setViewportSize({ width: 320, height: 640 });
    await visit(page, session.token, "/cash-sessions", locale);
    const close = page.getByRole("button", { name: ar ? "إغلاق الجلسة" : "Close session", exact: true });
    await expect(close).toBeDisabled();
    await page.getByRole("button", { name: ar ? "مراجعة فواتير الجهاز" : "Review tickets on this device" }).click();
    const dialog = page.getByRole("dialog");
    const cash = dialog.getByRole("group", { name: ar ? "نقد غير مؤكّد" : "Unconfirmed cash" });
    await expect(cash).toContainText("10.00");
    await expect(dialog).not.toContainText(ar ? "الدفعات المحفوظة على الجهاز" : "Recorded on this device");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.getByRole("textbox").fill("Checked with cashier and customer");
    await dialog.getByRole("checkbox").check();
    const save = dialog.getByRole("button", { name: ar ? "حفظ المراجعة" : "Save review" });
    await expect(save).toBeDisabled();
    const none = cash.getByRole("radio", { name: ar ? /ما استلمنا نقد/ : /No cash was taken/ });
    if (ar) await none.tap();
    else {
      await none.focus();
      await page.keyboard.press("Space");
      await page.route("**/cash-sessions/recoveries", async route => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort("failed");
      }, { times: 1 });
    }
    const review = page.waitForRequest(r => r.url().endsWith("/cash-sessions/recoveries"));
    await save.click();
    const original = await review;
    expect(original.postDataJSON()).toMatchObject({ observed: [], reason: expect.stringContaining("10.00") });
    if (!ar) {
      await expect(dialog.getByRole("alert")).toBeVisible();
      // The modal hides the drawer from the accessibility tree during the retry.
      await expect(page.getByRole("button", { name: "Close session", exact: true, includeHidden: true })).toBeDisabled();
      expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.endsWith(".accepted")))).toHaveLength(1);
      await expect(none).toBeChecked();
      const retry = page.waitForRequest(r => r.url().endsWith("/cash-sessions/recoveries"));
      await save.click();
      const resent = await retry;
      expect(resent.postDataJSON()).toEqual(original.postDataJSON());
      expect(original.headers()["idempotency-key"]).toBeTruthy();
      expect(resent.headers()["idempotency-key"]).toBe(original.headers()["idempotency-key"]);
    }
    await expect(close).toBeEnabled();
    await page.reload();
    await expect(close).toBeEnabled();
    expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0, totalSales: 0 });
  });
});

test("a partial card tender can be reconciled during pause without taking the balance", async ({ page, request }) => {
  const { session, stats } = await prepare(request, page);
  const change = await billing(request, session.tenant.id);
  await page.getByRole("button", { name: "Other methods" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#split-amount").fill("1.05");
  await dialog.getByLabel(/Terminal reference/).fill("fixture-150");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: /Record payment/ }).click();
  await change("pause");
  await page.reload();
  await expect(page.getByTestId("access-notice")).toContainText("paused");
  await expect(page.getByRole("button", { name: "Review received money" })).toHaveCount(0);
  await expect(page.locator("#cash-received")).toHaveCount(0);
  await page.goto("/cash-sessions");
  const close = page.getByRole("button", { name: "Close session", exact: true });
  await expect(close).toBeDisabled();
  await page.getByRole("button", { name: "Review tickets on this device" }).click();
  await expect(dialog).toContainText("1.05");
  await expect(dialog).toContainText("fixture-150");
  await dialog.getByRole("textbox").fill("I verified the return on the terminal");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Save review" }).click();
  await expect(close).toBeEnabled();
  await page.goto("/pos");
  await expect(page.getByTestId("paused-receipts")).toBeVisible();
  await expect(page.getByText(/Review received money/)).toHaveCount(0);
  expect(await stats()).toMatchObject({ orders: 0, expectedCash: 0 });
});

for (const flow of ["collection", "reverse", "refund", "void", "cash", "corrected"] as const) {
  test("recorded money survives losing the page and the subscription · " + flow, async ({ page, request }) => {
    const { headers, session, drawer, post, product, owner, stats } = await prepare(request, page);
    const change = await billing(request, session.tenant.id);
    const ref = "receipt-" + flow;
    const dialog = page.getByRole("dialog");
    const money = page.getByTestId("saved-tender");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const lost = flow === "collection" || flow === "void";
    const account = flow !== "void" && flow !== "refund";
    let path = "";
    let customerId = "";
    if (account) {
      const customer = await post("/customers", { name: "A. Test", paymentTermsDays: 7 });
      customerId = customer.id;
      await post("/customers/" + customer.id + "/opening-balance", { amount: 44.55, effectiveDate: "2025-01-01", note: "Starting amount" });
      path = "/customers/" + customer.id + "/payments";
      if (flow === "reverse") {
        const paid = await post(path, { amount: 11.55, method: "card", terminalConfirmed: true, terminalReference: "paid-1" });
        path += "/" + paid.id + "/reverse";
      }
      await page.goto("/customer-debts?customer=" + customer.id);
      if (flow === "reverse") {
        await button("Reverse payment").click();
        await dialog.locator("textarea").fill("Incorrect account");
        await dialog.getByRole("button", { name: "Check before returning funds" }).click();
      } else {
        await button("Record payment").click();
        if (flow !== "cash") await dialog.getByRole("button", { name: "Card", exact: true }).click();
        await dialog.locator("#account-amount").fill("11.55");
      }
    } else {
      const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 1 }],
        payments: [{ method: "card", amount: 3, terminalConfirmed: true, terminalReference: "paid-1" }] });
      path = flow === "void" ? "/orders/" + sale.id + "/void" : "/orders/refunds";
      await page.goto("/orders");
      await button(flow === "void" ? "Void" : "Return").click();
      if (flow === "refund") await dialog.getByRole("button", { name: /All remaining/ }).click();
      else await dialog.getByLabel("Void reason").fill("Incorrect ticket");
      await dialog.getByTestId("review-card-return").click();
    }
    if (flow !== "cash") {
      await dialog.getByLabel(/Terminal reference/).fill(ref);
      await dialog.getByRole("checkbox", { name: /confirmed|verified|returned/i }).check();
    }
    const submit = dialog.getByRole("button", { name: flow === "reverse" ? "Reverse payment" : flow === "refund" ? "Confirm refund" : flow === "void" ? "Confirm void" : "Confirm", exact: true });
    if (lost) {
      let written = false;
      await page.route("**" + path, async route => {
        const response = await route.fetch();
        expect(response.ok(),await response.text()).toBeTruthy();
        written = true;
        await route.abort("failed");
      }, { times: 1 });
      await submit.click();
      await expect.poll(() => written).toBe(true);
    }
    await change("pause");
    if (flow === "cash") {
      const rejected = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === "POST");
      await submit.click();
      expect((await rejected).status()).toBe(409);
    }
    const stored = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.endsWith(".tender")));
    expect(stored).toHaveLength(1);
    expect(stored[0][1]).not.toContain("A. Test");
    expect(stored[0][1]).not.toContain(owner.password);
    expect(stored[0][1]).not.toContain("approvalToken");
    await page.reload();
    await expect(page.getByTestId("access-notice")).toBeVisible();
    if (account) await expect(button("Record payment")).toHaveCount(0);
    await page.getByTestId("saved-tender-link").click();
    const close = button("Close session");
    await expect(close).toBeDisabled();
    await expect(money).toContainText(account ? "11.55" : "3.00");
    if (flow !== "cash") await expect(money).toContainText(ref);
    if (lost) {
      await expect(money).toContainText(account ? "CP-000002" : "R-000001");
      await expect(money.getByRole("button", { name: "Verify recorded payment" })).toHaveCount(0);
      await money.getByRole("button", { name: "Done" }).click();
    } else if (flow === "corrected") {
      await button("Review tickets on this device").click();
      await expect(dialog).toContainText(ref);
      await dialog.getByRole("textbox").fill("Already returned on the terminal");
      await dialog.getByRole("checkbox").check();
      await button("Save review").click();
    } else {
      await money.getByRole("button", { name: "Verify recorded payment" }).click();
      await dialog.locator("#settlement-reason").fill("Matched to the original document");
      await dialog.getByRole("checkbox").check();
      await dialog.locator("#approval-pin").fill(owner.password);
      await dialog.getByTestId("approve-verified").click();
    }
    await expect(money).toHaveCount(0);
    await expect(close).toBeEnabled();
    await page.reload();
    await expect(close).toBeEnabled();
    expect(await stats()).toMatchObject({ expectedCash: flow === "cash" ? 11.55 : 0 });
    if (account) {
      const result = await request.get(base + "/customers/" + customerId, { headers });
      const ledger = (await result.json()).data;
      expect(ledger.customer.totalDebt).toBe(flow === "reverse" || flow === "corrected" ? 44.55 : 33);
      expect(ledger.movements).toHaveLength(flow === "reverse" ? 3 : flow === "corrected" ? 1 : 2);
    } else {
      const stock = await request.get(base + "/products?active=all", { headers });
      expect((await stock.json()).data.find((row: { id: string }) => row.id === product.id).stockQty).toBe(1);
    }
  });
}

test("a bank transfer submitted during pause stays reviewable in Arabic on the original drawer", async ({ page, request }) => {
  const { post, session, stats, owner, headers } = await prepare(request, page);
  const change = await billing(request, session.tenant.id);
  const customer = await post("/customers", { name: "آية", paymentTermsDays: 14 });
  await post("/customers/" + customer.id + "/opening-balance", { amount: 15, effectiveDate: "2025-01-01", note: "Opening" });
  await page.goto("/customer-debts?customer=" + customer.id);
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Record payment", exact: true }).click();
  await dialog.getByRole("button", { name: "Transfer", exact: true }).click();
  await dialog.locator("#account-amount").fill("٥٫٤٥");
  await change("pause");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("saved-tender-link")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/cash-sessions", "ar");
  const payment = page.getByTestId("saved-tender");
  await expect(payment).toContainText("حوالة");
  await expect(payment).toContainText("آية");
  await expect(payment).toContainText("5.45");
  const verify = payment.getByRole("button", { name: "التحقّق من الدفعة المسجّلة" });
  await expect(verify).toBeEnabled();
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/drawer-tender-ar.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await verify.click();
  await expect(dialog).toContainText("الحوالة");
  await dialog.locator("#settlement-reason").fill("طابقت الحوالة");
  await dialog.getByRole("checkbox").check();
  await dialog.locator("#approval-pin").fill(owner.password);
  await dialog.getByTestId("approve-verified").click();
  await expect(payment).toHaveCount(0);
  await expect(page.getByRole("button", { name: "إغلاق الجلسة", exact: true })).toBeEnabled();
  const balance = await request.get(base + "/customers/" + customer.id, { headers });
  expect((await balance.json()).data.customer.totalDebt).toBe(9.55);
  expect(await stats()).toMatchObject({ expectedCash: 0 });
});

test("one employee cannot start a second terminal operation in another tab before saving", async ({ page, request, context }) => {
  const { post, session } = await prepare(request, page);
  const customers = [];
  for (const name of ["One", "Two"]) {
    const customer = await post("/customers", { name, paymentTermsDays: 0 });
    await post("/customers/" + customer.id + "/opening-balance", { amount: 20, effectiveDate: "2025-01-01", note: "Opening" });
    customers.push(customer.id);
  }
  const next = await context.newPage();
  await page.goto("/customer-debts?customer=" + customers[0]);
  await visit(next, session.token, "/customer-debts?customer=" + customers[1]);
  await page.getByRole("button", { name: "Record payment" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Card" }).click();
  await dialog.locator("#account-amount").fill("10");
  await expect(dialog.getByRole("checkbox")).toBeEnabled();
  await next.getByRole("button", { name: "Record payment" }).click();
  await expect(next.getByRole("dialog").getByRole("button", { name: "Card" })).toBeDisabled({ timeout: 1800 });
  await dialog.getByRole("checkbox").check();
  await expect(dialog.locator("#account-amount")).toBeDisabled();
  await expect(dialog.getByLabel(/Terminal reference/)).toBeDisabled();
  await page.keyboard.press("Escape");
  await next.reload();
  await expect(next.getByTestId("saved-tender-link")).toBeVisible();
  await next.getByRole("button", { name: "Record payment" }).click();
  await expect(next.getByRole("dialog").getByRole("button", { name: "Card" })).toBeDisabled();
});

for (const kind of ["refund", "void"] as const) for (const posted of [true, false]) {
  test(`cash ${kind} survives closing the tab ${posted ? "after" : "before"} commit`, async ({ page, context, request }) => {
    const { headers, session, drawer, post, product, owner, stats } = await prepare(request, page);
    const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 1 }],
      payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }] });
    const refund = kind === "refund";
    const path = refund ? "/orders/refunds" : "/orders/" + sale.id + "/void";
    await page.goto("/orders");
    await page.getByRole("button", { name: refund ? "Return" : "Void", exact: true }).click();
    const dialog = page.getByRole("dialog");
    if (refund) await dialog.getByRole("button", { name: /All remaining/ }).click();
    else await dialog.getByLabel("Void reason").fill("Incorrect ticket");
    let key: string | undefined;
    await page.route("**" + path, async route => {
      if (posted) {
        const response = await route.fetch();
        expect(response.ok(), await response.text()).toBeTruthy();
      }
      key = route.request().headers()["idempotency-key"];
      await route.abort("failed");
    }, { times: 1 });
    await dialog.getByRole("button", { name: refund ? "Confirm refund" : "Confirm void", exact: true }).click();
    await expect.poll(() => key).toBeTruthy();
    const stored = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.endsWith(".tender"))?.[1]);
    expect(stored).toBeTruthy();
    expect(stored).not.toContain("approvalToken");
    expect(JSON.parse(stored!).identity).toMatchObject({ subjectId: sale.id, key, kind, cashSessionId: drawer.id });
    await page.close();

    const next = await context.newPage();
    await next.setViewportSize({ width: 360, height: 740 });
    const arabic = !refund;
    await visit(next, session.token, "/cash-sessions", arabic ? "ar" : "en");
    const review = next.getByTestId("saved-tender");
    await expect(review).toContainText("R-000001");
    await expect(review).toContainText("3.00");
    const close = next.getByRole("button", { name: arabic ? "إغلاق الجلسة" : "Close session", exact: true });
    await expect(close).toBeDisabled();
    if (posted) {
      await expect(review).toContainText(arabic ? "لا تكررها" : "Do not repeat");
      await expect(review.getByRole("button")).toHaveCount(1);
      await review.getByRole("button", { name: arabic ? "تم" : "Done" }).click();
    } else {
      expect(await stats()).toMatchObject({ expectedCash: 3 });
      await expect(review).toContainText(arabic ? "لا تدفع" : "Do not pay");
      await review.getByRole("button", { name: arabic ? "تحقّق من المبلغ المُعاد" : "Verify payout" }).click();
      const verify = next.getByRole("dialog");
      await verify.locator("#settlement-reason").fill("Already returned at the counter");
      await verify.locator("#approval-pin").fill(owner.password);
      await expect(verify.getByTestId("approve-verified")).toBeDisabled();
      await verify.getByRole("checkbox", { name: arabic ? /مرة واحدة/ : /once/ }).check();
      const posting = next.waitForRequest(r => r.url().endsWith("/staff/settlements"));
      await verify.getByTestId("approve-verified").click();
      expect((await posting).postDataJSON()).toMatchObject({ returnedCashCents: 300, operation: { idempotencyKey: key } });
    }
    await expect(review).toHaveCount(0);
    await expect(close).toBeEnabled();
    await next.reload();
    await expect(close).toBeEnabled({ timeout: 12000 });
    expect(await stats()).toMatchObject({ expectedCash: 0 });
    const stock = await request.get(base + "/products?active=all", { headers });
    expect((await stock.json()).data.find((row: { id: string }) => row.id === product.id).stockQty).toBe(1);
    const original = (await (await request.get(base + "/orders/" + sale.id, { headers })).json()).data;
    expect(original.status).toBe(refund ? "refunded" : "voided");
  });
}

for (const locale of ["ar", "en"] as const) {
  test("a competing cash void needs one supervisor review before drawer close · " + locale, async ({ page, context, browser, baseURL, request }) => {
    const { headers, session, drawer, post, product, login, stats } = await prepare(request, page);
    const sale = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: 1 }],
      payments: [{ method: "cash", amount: 3, tenderedAmount: 10, changeAmount: 7 }] });
    const path = "/orders/" + sale.id + "/void";
    const startVoid = async (till: typeof page) => {
      await till.getByRole("button", { name: "Void", exact: true }).click();
      const dialog = till.getByRole("dialog");
      await dialog.getByLabel("Void reason").fill("Duplicate receipt");
      await dialog.getByRole("button", { name: "Confirm void", exact: true }).click();
    };
    await page.goto("/orders");
    const ar = locale === "ar";
    const blocked = pause();
    let key: string | undefined;
    await page.route("**" + path, async route => {
      key = route.request().headers()["idempotency-key"];
      if (ar) return route.abort("failed");
      await blocked.gate;
      await route.continue();
    }, { times: 1 });
    await startVoid(page);
    await expect.poll(() => key).toBeTruthy();
    const readSaved = () => Object.entries(localStorage).find(([name]) => name.endsWith(".tender"))?.[1];
    const original = await page.evaluate(readSaved);
    expect(JSON.parse(original!).identity).toMatchObject({ key, kind: "void", subjectId: sale.id, cashSessionId: drawer.id });
    if (ar) await page.close();

    // A separate browser has its own storage and can post the same void with a different key.
    const other = await browser.newPage({ baseURL });
    try {
      await visit(other, (await login()).token, "/orders");
      const posted = other.waitForResponse(r => r.url().endsWith(path));
      await startVoid(other);
      const winner = await posted;
      expect(winner.status()).toBe(200);
      expect(winner.request().headers()["idempotency-key"]).toBeTruthy();
      expect(winner.request().headers()["idempotency-key"]).not.toBe(key);
    } finally {
      blocked.release();
      await other.close();
    }
    if (!ar) {
      // A fresh keyed conflict must not be discarded as a correctable validation error.
      const notice = page.getByRole("dialog");
      await expect(notice).toContainText("Another request already voided this cash receipt");
      await expect(notice).toContainText("Never pay again");
      await expect(notice.getByRole("button", { name: /Confirm void|Retry/ })).toHaveCount(0);
      expect(await page.evaluate(readSaved)).toBe(original);
      await page.close();
    }

    const next = await context.newPage();
    const writes: string[] = [];
    next.on("request", r => {
      if (r.method() === "POST" && [path, "/staff/settlements", "/cash-sessions/recoveries"].some(end => r.url().endsWith(end))) {
        writes.push(new URL(r.url()).pathname);
      }
    });
    await next.setViewportSize({ width: 360, height: 740 });
    await visit(next, session.token, "/cash-sessions", locale);
    await expect(next.locator("html")).toHaveAttribute("dir", ar ? "rtl" : "ltr");
    const saved = next.getByTestId("saved-tender");
    const closeLabel = ar ? "إغلاق الجلسة" : "Close session";
    const close = next.getByRole("button", { name: closeLabel, exact: true });
    const warning = ar ? "سُجّل إلغاء هذه الفاتورة النقدية بطلب آخر في جلسة الصندوق نفسها" : "Another request already voided this cash receipt in the same drawer session";
    const noRepeat = ar ? "لا تدفع المبلغ مرة أخرى" : "Never pay again";
    await expect(saved).toContainText(warning);
    await expect(saved).toContainText(ar ? "النقد الفعلي" : "actual cash");
    await expect(saved).toContainText(noRepeat);
    await expect(saved).toContainText(sale.receiptNumber);
    await expect(saved).toContainText("3.00");
    await expect(saved.getByRole("button")).toHaveCount(1);
    await expect(close).toBeDisabled();
    await saved.getByRole("button", { name: ar ? "مراجعة فواتير الجهاز" : "Review tickets on this device" }).click();
    const dialog = next.getByRole("dialog");
    await expect(dialog).toContainText(warning);
    await expect(dialog).toContainText(noRepeat);
    await expect(dialog).toContainText(sale.receiptNumber);
    const save = dialog.getByRole("button", { name: ar ? "حفظ المراجعة" : "Save review" });
    await expect(save).toBeDisabled();
    await dialog.getByRole("textbox").fill(ar ? "طابقت النقد مع الفاتورة" : "Matched receipt to cash in drawer");
    await expect(save).toBeDisabled();
    await dialog.getByRole("checkbox", { name: ar ? /مرة واحدة فقط/ : /only once/ }).check();
    if (ar) {
      await next.route("**/cash-sessions/recoveries", async route => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort("failed");
      }, { times: 1 });
    }
    const resolving = next.waitForRequest(r => r.url().endsWith("/cash-sessions/recoveries"));
    await save.click();
    expect((await resolving).postDataJSON()).toMatchObject({ key, kind: "void", subjectId: sale.id, cashSessionId: drawer.id,
      status: "voided_elsewhere", verified: true, cashVerified: true, observed: [{ method: "cash", amount: 3 }] });
    if (ar) {
      await expect(dialog).toContainText("تعذّر تأكيد المراجعة");
      expect(await next.evaluate(readSaved)).toBe(original);
      await next.reload();
      await expect(saved).toContainText("حُفظت المراجعة سابقًا");
      await expect(saved).toContainText(noRepeat);
      await expect(close).toBeDisabled();
      await saved.getByRole("button", { name: "تم", exact: true }).click();
    }
    await expect(saved).toHaveCount(0);
    expect(await next.evaluate(readSaved)).toBeUndefined();
    expect(writes).toEqual(["/api/v1/cash-sessions/recoveries"]);
    await expect(close).toBeEnabled();
    await close.click();
    await dialog.locator("#closing-amount").fill(ar ? "٠٫٠٠" : "0.00");
    await dialog.getByRole("button", { name: closeLabel, exact: true }).click();
    await expect(dialog.locator("[data-receipt]")).toBeVisible();
    const get = async (url: string) => {
      const result = await request.get(base + url, { headers });
      expect(result.ok(), await result.text()).toBeTruthy();
      return (await result.json()).data;
    };
    expect(await get("/cash-sessions")).toMatchObject([{ id: drawer.id, status: "closed", closingAmount: 0, difference: 0 }]);
    expect(await stats()).toMatchObject({ expectedCash: 0 });
    const events = await get("/cash-sessions/" + drawer.id + "/events");
    expect(events.filter((event: { type: string }) => event.type === "void"))
      .toMatchObject([{ amount: -3, sourceType: "payment_void", sourceId: sale.payments[0].id }]);
    const movements = await get("/products/" + product.id + "/stock-movements");
    expect(movements.filter((row: { referenceType: string }) => row.referenceType === "order_void"))
      .toMatchObject([{ referenceId: sale.id, reason: "return", delta: 1, balanceAfter: 1 }]);
  });
}
