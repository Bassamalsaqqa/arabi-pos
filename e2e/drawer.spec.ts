import { expect, test, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function capture(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + name + ".png" });
}

test("Arabic shared drawer accepts an explicit zero and prints the settled count", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/cash-sessions", "ar");
  await page.getByRole("button", { name: "فتح جلسة صندوق" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#opening-float").fill("٠");
  await dialog.getByRole("button", { name: "فتح جلسة صندوق" }).click();
  const close = page.getByRole("button", { name: "إغلاق الجلسة", exact: true });
  await expect(close).toBeEnabled();
  await capture(page, "drawer-open-ar");
  await close.click();
  const finish = dialog.getByRole("button", { name: "إغلاق الجلسة", exact: true });
  await expect(finish).toBeDisabled();
  await dialog.locator("#closing-amount").fill("٠٫٠٠");
  await expect(dialog).toContainText("الدرج مطابق");
  await capture(page, "drawer-count-ar");
  await finish.click();
  await expect(dialog.locator("[data-receipt]")).toContainText("Shop Owner");
  await expect(dialog).toContainText("0.00");
  const history = await request.get(base + "/cash-sessions", { headers });
  expect((await history.json()).data).toMatchObject([{ status: "closed", closingAmount: 0, difference: 0 }]);
  const printReport = dialog.getByRole("button", { name: "طباعة التقرير", exact: true });
  await expect(printReport).toBeEnabled();
  await expect(dialog.locator("[data-receipt]")).toContainText("الدرج مطابق");
  await page.emulateMedia({ media: "print" });
  await expect(dialog.locator("[data-receipt]")).toBeVisible();
  await expect(printReport).toBeHidden();
  if (process.env.POS_EVIDENCE_DIR) await page.pdf({ path: process.env.POS_EVIDENCE_DIR + "/drawer-ar.pdf", format: "A4" });
});

test("blind count hides amounts, preserves a rejected count and requests an actual reason", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const settings = (await (await request.get(base + "/store/settings", { headers })).json()).data;
  settings.cashControl.blindClose = true;
  const update = await request.patch(base + "/store/settings", { headers, data: { settings } });
  expect(update.ok(), await update.text()).toBeTruthy();
  const opened = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": "blind" }, data: { openingFloat: 153.75 } });
  expect(opened.ok(), await opened.text()).toBeTruthy();
  expect((await opened.json()).data.openingFloat).toBeNull();
  await visit(page, session.token, "/cash-sessions", "en");
  const main = page.getByRole("main");
  await expect(main).toContainText("expected balance appears after closing");
  await expect(main).not.toContainText("153.75");
  await main.getByRole("button", { name: "Close session" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).not.toContainText("153.75");
  await dialog.locator("#closing-amount").fill("140");
  await dialog.getByRole("button", { name: "Close session" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a reason");
  await expect(dialog.locator("#closing-amount")).toHaveValue("140");
  await dialog.locator("#variance-reason").fill("Counted twice and notified manager");
  await dialog.getByRole("button", { name: "Close session" }).click();
  await expect(dialog.locator("[data-receipt]")).toContainText("153.75");
  await expect(dialog.locator("[data-receipt]")).toContainText("13.75");
  await capture(page, "drawer-blind-en");
});

test("Arabic cashier reviews a changed drawer before closing and a manager sees the exact shortage", async ({ page, request }) => {
  const { headers, owner } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const password = "cashier-test-13842";
  await post("/users", { name: "سماح", username: "till", role: "cashier", password });
  await post("/users", { name: "وسام", username: "lead", role: "manager", password, pin: "4848" });
  const login = await post("/auth/login", { companyCode: owner.companyCode, username: "till", password });
  const { id } = await post("/cash-sessions", { openingFloat: 100 });
  const buyer = await post("/customers", { name: "آية", paymentTermsDays: 0 });
  await post("/customers/" + buyer.id + "/opening-balance", { amount: 12, effectiveDate: "2025-01-01", note: "Opening" });
  const collect = (amount: number) => post("/customers/" + buyer.id + "/payments", { method: "cash", amount, cashSessionId: id });
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, login.token, "/cash-sessions", "ar");
  await page.getByRole("button", { name: "إغلاق الجلسة", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "إغلاق الجلسة" });
  await dialog.getByRole("button", { name: "حسب الفئات" }).click();
  await dialog.locator("#denomination-50").fill("٢");
  await expect(dialog).toContainText("الدرج مطابق");
  const submit = dialog.getByRole("button", { name: "إغلاق الجلسة", exact: true });
  await collect(3);
  const closing = page.waitForResponse(r => r.url().endsWith("/close"));
  await submit.click();
  expect((await closing).status()).toBe(422);
  await expect(dialog.getByRole("alert")).toContainText("تغيّرت حركة الصندوق");
  await expect(dialog.locator("#denomination-50")).toHaveValue("2");
  await expect(dialog).toContainText("103.00");
  await expect(dialog.getByRole("status")).toContainText("3.00");
  await capture(page, "drawer-changed-ar");
  await collect(5);
  await submit.click();
  await expect(dialog.getByRole("status")).toContainText("8.00");
  await expect(submit).toBeDisabled();
  await dialog.locator("#variance-reason").fill("أعدنا العد مرتين");
  await submit.click();
  const approval = page.getByRole("dialog", { name: "موافقة المدير" });
  await expect(approval).toContainText("المتوقع في الدرج");
  await expect(approval).toContainText("108.00");
  await expect(approval).toContainText("100.00");
  await expect(approval).toContainText("عجز في الدرج");
  await expect(approval).toContainText("8.00");
  await approval.locator("#approval-pin").fill("٤٨٤٨");
  await capture(page, "drawer-approval-ar");
  await collect(4);
  const authorize = approval.getByRole("button", { name: "موافقة لهذا الإجراء", exact: true });
  await authorize.click();
  await expect(approval).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toContainText("تغيّرت حركة الصندوق");
  await expect(dialog.getByRole("status")).toContainText("12.00");
  await expect(dialog.locator("#variance-reason")).toHaveValue("أعدنا العد مرتين");
  await submit.click();
  await expect(approval).toContainText("112.00");
  await approval.locator("#approval-pin").fill("٤٨٤٨");
  await authorize.click();
  const receipt = page.locator("[data-receipt]");
  await expect(receipt).toContainText("وسام");
  const history = await request.get(base + "/cash-sessions", { headers });
  expect((await history.json()).data).toMatchObject([{ status: "closed", closingAmount: 100, difference: -12 }]);
});

for (const posted of [true, false]) {
  test(`Interrupted Arabic drawer movement · ${posted ? "approved safe drop" : "unposted pay-out"}`, async ({ page, request }) => {
    const { headers, owner, session } = await shop(request);
    const post = async (url: string, data: object) => {
      const response = await request.post(base + url, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const password = "staff-test-772212";
    const { id } = await post("/cash-sessions", { openingFloat: 100 });
    await post("/users", { name: "سماح", username: "till", role: "cashier", password });
    await post("/users", { name: "وسام", username: "lead", role: "manager", password, pin: "4848" });
    const login = await post("/auth/login", { companyCode: owner.companyCode, username: "till", password });
    await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, posted ? login.token : session.token, "/cash-sessions", "ar");
    const movement = page.getByTestId("cash-movement");
    await movement.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: posted ? "إيداع في الخزنة" : "سحب نقدي" }).click();
    await dialog.locator("#drawer-event-amount").fill("٨");
    await dialog.locator("#drawer-event-reason").fill("غلاف ١٢");
    await dialog.locator("#drawer-event-note").fill("تسليم للمشرف");
    let sends = 0;
    await page.route("**/cash-sessions/*/events", async route => {
      if (route.request().method() !== "POST") return route.continue();
      sends++;
      if (posted) expect((await route.fetch()).status()).toBe(201);
      return route.abort();
    });
    await dialog.getByRole("button", { name: "تسجيل الحركة" }).click();
    if (posted) {
      const approval = page.getByRole("dialog", { name: "موافقة المدير" });
      await expect(approval).toContainText("-8.00");
      await approval.locator("#approval-pin").fill("٤٨٤٨");
      await approval.getByRole("button", { name: "موافقة لهذا الإجراء" }).click();
    }
    await expect(page.getByText("لا تكرّر الحركة", { exact: false }).first()).toBeVisible();
    await expect(movement).toBeDisabled();
    await expect(page.locator("#drawer-event-amount")).toHaveCount(0);
    await page.reload();
    const close = page.getByRole("button", { name: "إغلاق الجلسة", exact: true });
    await expect(close).toBeDisabled();
    await expect(movement).toBeDisabled();
    await expect(page.getByText("لا تكرّر الحركة", { exact: false }).first()).toBeVisible();
    const leftOnDisk = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.endsWith(".movement")));
    expect(leftOnDisk).toHaveLength(1);
    expect(JSON.stringify(leftOnDisk)).not.toMatch(/غلاف|للمشرف|4848|approvalToken/);
    await capture(page, posted ? "drawer-safe-drop-ar" : "drawer-pay-out-ar");
    await page.getByRole("button", { name: "تحقّق من الحركة" }).click();
    if (posted) {
      await expect(page.getByText("سُجّلت الحركة", { exact: false }).first()).toBeVisible();
      await page.getByRole("button", { name: "سجل الحركات اليدوية" }).click();
      await expect(dialog.getByRole("listitem")).toHaveCount(1);
      for (const value of ["غلاف ١٢", "وسام", "سماح", "-8.00", "تسليم للمشرف"]) await expect(dialog).toContainText(value);
      await capture(page, "drawer-manual-ar");
      await dialog.locator("[data-popup-close]").click();
    } else {
      await expect(page.getByText("لم تُسجّل الحركة", { exact: false }).first()).toBeVisible();
      await expect(movement).toBeDisabled();
      await page.getByRole("button", { name: "مراجعة الحركة" }).click();
      await expect(dialog).toContainText("لم تُسجّل الحركة");
      await expect(dialog).toContainText("-8.00");
      await dialog.getByRole("textbox").fill("لم نُخرج أي مبلغ من الصندوق");
      await dialog.getByRole("checkbox").check();
      await dialog.getByRole("button", { name: "حفظ المراجعة" }).click();
      await expect(dialog).toHaveCount(0);
    }
    await expect(close).toBeEnabled();
    await expect(movement).toBeEnabled();
    expect(sends).toBe(1);
    const stats = await request.get(base + "/cash-sessions/" + id + "/stats", { headers });
    expect((await stats.json()).data).toMatchObject({ movementCount: posted ? 2 : 1, expectedCash: posted ? 92 : 100 });
  });
}

test("verifying a posted drop in another tab closes the original draft even if its reply is lost", async ({ page, context, request }) => {
  const { headers, session } = await shop(request);
  const opened = await request.post(base + "/cash-sessions", { headers: { ...headers, "Idempotency-Key": "shift" }, data: { openingFloat: 100 } });
  const { id } = (await opened.json()).data;
  await visit(page, session.token, "/cash-sessions", "en");
  const peer = await context.newPage();
  await visit(peer, session.token, "/cash-sessions", "en");
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  let committed = false;
  await page.route("**/cash-sessions/*/events", async route => {
    const result = await route.fetch();
    expect(result.status()).toBe(201);
    committed = true;
    await wait;
    await route.abort();
  });
  await page.getByTestId("cash-movement").click();
  await page.getByRole("button", { name: "Safe drop" }).click();
  await page.locator("#drawer-event-amount").fill("8");
  await page.locator("#drawer-event-reason").fill("Bag 1");
  await page.getByRole("button", { name: "Record movement" }).click();
  try {
    await expect.poll(() => committed).toBeTruthy();
    await peer.getByRole("button", { name: "Check movement" }).click();
    await expect(peer.getByText("Movement recorded. Do not repeat it.").first()).toBeVisible();
  } finally { release(); }
  await expect(page.locator("#drawer-event-amount")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record movement" })).toHaveCount(0);
  const stats = await request.get(base + "/cash-sessions/" + id + "/stats", { headers });
  expect((await stats.json()).data).toMatchObject({ expectedCash: 92, movementCount: 2 });
  await peer.close();
});

test("a payout begun in the previous shift cannot migrate to a new drawer", async ({ page, request }) => {
  const { headers, session } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const { id } = await post("/cash-sessions", { openingFloat: 100 });
  await visit(page, session.token, "/cash-sessions", "en");
  await page.getByTestId("cash-movement").click();
  await page.getByRole("button", { name: "Pay out", exact: true }).click();
  await page.locator("#drawer-event-amount").fill("12");
  await page.locator("#drawer-event-reason").fill("Till A");
  const path = "/cash-sessions/" + id;
  const { review } = (await (await request.get(base + path + "/stats", { headers })).json()).data;
  await post(path + "/close", { review, closingAmount: 100 });
  const next = await post("/cash-sessions", { openingFloat: 200 });
  await page.getByRole("button", { name: "Record movement" }).click();
  await expect(page.getByRole("main")).toContainText("200.00");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("cash-movement").click();
  await expect(page.locator("#drawer-event-amount")).toHaveValue("");
  const stats = await request.get(base + "/cash-sessions/" + next.id + "/stats", { headers });
  expect((await stats.json()).data).toMatchObject({ expectedCash: 200, movementCount: 1 });
});
