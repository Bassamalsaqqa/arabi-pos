import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { base, shop, visit } from "./shop";

async function collection(request: APIRequestContext, method: "cash" | "card" | "transfer" = "cash") {
  const { headers, session, owner } = await shop(request);
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const get = async (path: string) => {
    const response = await request.get(base + path, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const { id } = await post("/cash-sessions", { openingFloat: 100 });
  const buyer = await post("/customers", { name: "هديل", paymentTermsDays: 0 });
  const path = "/customers/" + buyer.id;
  await post(path + "/opening-balance", { amount: 25, effectiveDate: "2026-01-02", note: "Opening" });
  const paid = await post(path + "/payments", { amount: 8.25, method, cashSessionId: id, terminalConfirmed: method === "card" || undefined });
  const password = "review-test-39550";
  await post("/users", { name: "رنا", username: "lead", role: "manager", password });
  const manager = await post("/auth/login", { companyCode: owner.companyCode, username: "lead", password });
  return {
    pagePath: "/customer-debts?customer=" + buyer.id, session, manager, paid,
    stats: () => get("/cash-sessions/" + id + "/stats"), account: () => get(path),
    pending: () => get("/cash-sessions/collection-returns"),
  };
}

const small = { width: 360, height: 740 };

async function startReturn(page: Page, token: string, path: string) {
  await page.setViewportSize(small);
  await visit(page, token, path, "ar");
  await page.getByRole("button", { name: "عكس الدفعة", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("سبب العكس").fill("دفعة مكرّرة");
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  return dialog;
}

async function capture(page: Page, file: string) {
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll<HTMLElement>("[role=dialog]")]
    .every(e => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
  if (process.env.POS_EVIDENCE_DIR) await page.screenshot({ path: process.env.POS_EVIDENCE_DIR + "/" + file + ".png", animations: "disabled" });
}

test("two Arabic tills can open a payment but only one can prompt the cash return", async ({ page, browser, request }) => {
  const sale = await collection(request);
  const second = await browser.newPage({ viewport: small });
  try {
    const a = await startReturn(page, sale.session.token, sale.pagePath);
    const b = await startReturn(second, sale.manager.token, sale.pagePath);
    const prepare = { name: "تحقّق قبل الإرجاع" };
    await a.getByRole("button", prepare).click();
    const receipt = a.getByRole("checkbox", { name: /أؤكد إعادة المبلغ/ });
    await expect(receipt).toBeEnabled();
    await expect(receipt).toHaveAccessibleName(/8.25/);
    await capture(page, "collection-ready-ar");
    await b.getByRole("button", prepare).click();
    await expect(b.getByRole("alert")).toContainText("قيد المراجعة");
    await expect(b.getByRole("checkbox")).toHaveCount(0);
    await expect(b.getByRole("button", prepare)).toHaveCount(0);
    await expect(b.getByRole("link", { name: /الصندوق/ })).toBeVisible();
    await capture(second, "collection-blocked-ar");
    expect((await sale.stats()).expectedCash).toBe(108.25);
    expect(await sale.pending()).toHaveLength(1);
    await receipt.check();
    await a.getByRole("button", { name: "عكس الدفعة", exact: true }).click();
    await expect(a.locator("[data-receipt]")).toContainText("CR-");
    expect(await sale.pending()).toHaveLength(0);
    expect(await sale.stats()).toMatchObject({ expectedCash: 100, collections: 0, movementCount: 3 });
    const ledger = await sale.account();
    expect(ledger.customer.totalDebt).toBe(25);
    expect(ledger.movements.filter((m: { reversalOfId?: string }) => m.reversalOfId === sale.paid.id)).toHaveLength(1);
    await second.reload();
    await expect(second.getByRole("main")).toContainText("25.00");
    await expect(second.getByRole("button", { name: "عكس الدفعة", exact: true })).toHaveCount(0);
  } finally { await second.close(); }
});

for (const cancelled of [true, false]) {
  test(`a supervisor reviews an interrupted return from another device · ${cancelled ? "no payout" : "card paid"}`, async ({ page, browser, request }) => {
    const sale = await collection(request, cancelled ? "cash" : "card");
    const original = await browser.newPage({ viewport: small });
    try {
      const form = await startReturn(original, sale.session.token, sale.pagePath);
      await form.getByRole("button", { name: "تحقّق قبل الإرجاع" }).click();
      await expect(form.getByRole("checkbox")).toBeEnabled();
      if (!cancelled) {
        await form.getByLabel(/رقم العملية على الجهاز/).fill("K-200");
        await form.getByRole("checkbox").check();
      }
      await original.goto("/cash-sessions");
      await page.setViewportSize(small);
      await visit(page, sale.manager.token, "/cash-sessions", "ar");
      const review = page.getByRole("button", { name: "مراجعة الإرجاع" });
      await expect(review).toBeVisible();
      const close = page.getByRole("button", { name: "إغلاق الجلسة", exact: true });
      if (cancelled) await expect(close).toBeDisabled();
      await review.click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(sale.paid.referenceNumber);
      await expect(dialog).toContainText("8.25");
      await dialog.getByRole("radio", { name: cancelled ? "لم يُعَد المبلغ" : "أُعيد المبلغ بالفعل" }).check();
      const save = dialog.getByRole("button", { name: "حفظ المراجعة" });
      await expect(save).toBeDisabled();
      await dialog.getByRole("textbox", { name: "ماذا تحقّقت منه؟" }).fill("تأكدت من السجل مع الموظف");
      if (!cancelled) await dialog.getByLabel(/رقم العملية على الجهاز/).fill("K-200");
      await dialog.getByRole("checkbox").first().check();
      await expect(save).toBeDisabled();
      await dialog.getByRole("checkbox").last().check();
      await capture(page, cancelled ? "collection-cancel-ar" : "collection-resolve-ar");
      await save.click();
      await expect(dialog).toHaveCount(0);
      await expect(review).toHaveCount(0);
      await expect(close).toBeEnabled();
      expect(await sale.pending()).toHaveLength(0);
      const summary = await sale.account();
      expect(summary.customer.totalDebt).toBe(cancelled ? 16.75 : 25);
      expect(summary.movements).toHaveLength(cancelled ? 2 : 3);
      expect((await sale.stats()).expectedCash).toBe(cancelled ? 108.25 : 100);
      if (!cancelled) {
        await original.reload();
        await expect(original.getByTestId("saved-tender")).toContainText("CR-");
      }
    } finally { await original.close(); }
  });
}

test("a stopped screen cannot prompt or submit a payout after the supervisor releases it", async ({ page, browser, request }) => {
  const sale = await collection(request);
  const original = await startReturn(page, sale.session.token, sale.pagePath);
  await original.getByRole("button", { name: "تحقّق قبل الإرجاع" }).click();
  await expect(original.getByRole("checkbox")).toBeEnabled();
  const manager = await browser.newPage({ viewport: small });
  try {
    await visit(manager, sale.manager.token, "/cash-sessions", "en");
    await manager.getByRole("button", { name: "Review return" }).click();
    const dialog = manager.getByRole("dialog");
    await dialog.getByRole("radio", { name: "Money was not returned" }).check();
    await dialog.getByRole("textbox", { name: "What did you check?" }).fill("Stopped at original till");
    await dialog.getByRole("checkbox").first().check();
    await dialog.getByRole("checkbox").last().check();
    await dialog.getByRole("button", { name: "Save review" }).click();
    await expect(dialog).toHaveCount(0);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(original.getByRole("alert")).toContainText("انتهت المراجعة");
    await expect(original.getByRole("checkbox")).toHaveCount(0);
    await expect(original.getByRole("button", { name: "عكس الدفعة" })).toBeDisabled();
    expect((await sale.account()).customer.totalDebt).toBe(16.75);
    expect((await sale.stats()).expectedCash).toBe(108.25);
  } finally { await manager.close(); }
});
