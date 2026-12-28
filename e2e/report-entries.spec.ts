import { expect, test, type APIRequestContext } from "@playwright/test";
import { addDays, storeDay } from "../src/utils/storeTime";
import { base, shop, visit } from "./shop";

async function openShop(request: APIRequestContext) {
  const { headers, session } = await shop(request, "blank");
  const post = async (path: string, data: object, key = crypto.randomUUID()) => {
    const reply = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": key }, data });
    expect(reply.status(), await reply.text()).toBe(201);
    return (await reply.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 100 });
  return { session, post, drawer };
}

for (const [locale, paged] of [["ar", false], ["en", false], ["ar", true]] as const) {
  test(`signed cash collections keep the selected period and customer · ${locale}${paged ? " · two pages" : ""}`, async ({ page, request }) => {
    test.setTimeout(90_000);
    const ar = locale === "ar";
    const { session, post, drawer } = await openShop(request);
    const buyer = await post("/customers", { name: "رنا", paymentTermsDays: 0 });
    const account = "/customers/" + buyer.id;
    await post(account + "/opening-balance", { amount: 50, effectiveDate: "2025-01-01", note: "Opening" });
    const payments = account + "/payments";
    const cash = (amount: number) => post(payments, { method: "cash", amount, cashSessionId: drawer.id });
    const original = await cash(5);
    const path = payments + "/" + original.id;
    const key = crypto.randomUUID();
    const check = { reason: "Wrong amount", expectedRegisterId: null };
    const claim = await post(path + "/reserve-return", check, key);
    const reversal = await post(path + "/reverse", { ...check, claimId: claim.id, fundsReturned: true }, key);
    // Put the reversal on page two when exercising the real 40-row cursor.
    const references: string[] = [original.referenceNumber, reversal.referenceNumber];
    for (let i = 0; i < (paged ? 40 : 1); i++) references.push((await cash(paged ? 0.50 : 20)).referenceNumber);
    const bank = await post(payments, { method: "transfer", amount: 7 });
    const to = storeDay(bank.branchTimezone, bank.createdAt);
    const from = addDays(to, -3);
    const range = new URLSearchParams({ from, to });
    const cashLabel = ar ? "المحصّل نقداً من الديون" : "Cash collected on account";
    const allLabel = ar ? "تحصيل ديون العملاء" : "Customer collections";
    await page.setViewportSize({ width: ar ? 320 : 1280, height: 760 });
    await visit(page, session.token, "/reports?" + range, locale);
    const all = page.getByRole("link", { name: new RegExp(allLabel) });
    const onlyCash = page.getByRole("link", { name: new RegExp(cashLabel) });
    await expect(all).toContainText("27.00");
    await expect(onlyCash).toContainText("20.00");

    const dialog = page.getByRole("dialog");
    const rows = dialog.getByRole("link");
    const total = dialog.getByRole("status");
    const more = dialog.getByRole("button", { name: ar ? "عرض المزيد" : "Show more" });
    for (const type of ["collection", "cash_collection"]) {
      const only = type === "cash_collection";
      const entries = () => page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith("/reports/entries"));
      const fetchPage = async (click: () => Promise<void>, cursor?: string) => {
        const pending = entries();
        await click();
        const response = await pending;
        expect(response.ok()).toBe(true);
        expect(Object.fromEntries(new URL(response.url()).searchParams)).toEqual({ from, to, type, ...(cursor ? { cursor } : {}) });
        return (await response.json()).data;
      };
      const first = await fetchPage(() => (only ? onlyCash : all).click());
      await expect(dialog).toHaveAccessibleName(only ? cashLabel : allLabel);
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ from, to, entries: type });
      if (paged) {
        await expect(rows).toHaveCount(40);
        await expect(total).toHaveCount(0);
        expect(first.nextCursor).toBeTruthy();
        const last = await fetchPage(() => more.click(), first.nextCursor);
        expect(last.nextCursor).toBeNull();
      }
      await expect(rows).toHaveCount(references.length + (only ? 0 : 1));
      await expect(more).toHaveCount(0);
      await expect(total).toContainText(only ? "20.00" : "27.00");
      const displayed = await rows.locator("bdi").filter({ hasText: /^C[PR]-\d+$/ }).allTextContents();
      expect(displayed.sort()).toEqual((only ? [...references] : [...references, bank.referenceNumber]).sort());
      const transfer = rows.filter({ hasText: ar ? "حوالة" : "Transfer" });
      await expect(transfer).toHaveCount(only ? 0 : 1);
      await expect(rows.filter({ hasText: ar ? "نقداً" : "Cash" })).toHaveCount(references.length);
      const returned = rows.filter({ hasText: reversal.referenceNumber });
      await expect(returned).toContainText(ar ? "إرجاع دفعة للزبون" : "Customer payment returned");
      await expect(returned.locator("bdi.num")).toHaveText(/-\D*5\.00/);
      await expect(rows.filter({ hasText: original.referenceNumber }).locator("bdi.num")).toHaveText(/^[^-]*5\.00/);
      await expect(returned).toHaveAttribute("href", "/customer-debts?customer=" + buyer.id);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (!only) {
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ from, to });
      } else {
        await page.setViewportSize({ width: 360, height: 760 });
        await returned.click();
        await expect(page.getByRole("heading", { name: buyer.name, exact: true })).toBeVisible();
        const back = page.getByRole("button", { name: ar ? "العودة للقائمة" : "Back to list" });
        await back.press("Enter");
        await expect(page.getByRole("main").getByRole("searchbox")).toBeFocused();
        const customer = page.getByRole("main").getByRole("button", { name: new RegExp(buyer.name) });
        await customer.press("Enter");
        await expect(back).toBeFocused();
        await back.press("Enter");
        await expect(customer).toBeFocused();
      }
    }
  });
}

test("supplier corrections remain visible when the period nets to zero and restore drawer cash", async ({ page, request }) => {
  const { session, post, drawer } = await openShop(request);
  const supplier = await post("/suppliers", { name: "مورد تجريبي" });
  const bill = await post("/supplier-bills", { supplierId: supplier.id, invoiceNumber: "TEST-40", totalAmount: 40 });
  const payments = "/supplier-bills/" + bill.id + "/payments";
  const paid = await post(payments, { method: "cash", amount: 10, cashSessionId: drawer.id });
  const reason = "سُجّلت الدفعة مرتين";
  await post(payments + "/" + paid.payments[0].id + "/reverse", { reason, confirmedUnpaid: true, expectedRemainingAmount: 30 });
  await page.setViewportSize({ width: 360, height: 740 });
  await visit(page, session.token, "/reports?period=week", "ar");
  const suppliers = page.getByRole("link", { name: /دفعات للمورّدين/ });
  await expect(suppliers).toContainText("(2)");
  await expect(suppliers).toContainText("0.00");
  await suppliers.click();
  const dialog = page.getByRole("dialog");
  const rows = dialog.getByRole("link");
  await expect(rows).toHaveCount(2);
  await expect(dialog.getByRole("status")).toContainText("0.00");
  const correction = "تصحيح دفعة مورّد";
  const corrected = rows.filter({ hasText: correction });
  await expect(corrected.locator("bdi.num")).toHaveText(/-\D*10\.00/);
  await expect(corrected).toHaveAttribute("href", "/supplier-bills?bill=" + bill.id);
  await page.goto("/cash-sessions");
  await page.getByRole("button", { name: "سجل الحركات", exact: true }).click();
  const journal = dialog.getByRole("listitem");
  const restored = journal.filter({ hasText: correction });
  await expect(restored).toContainText(reason);
  await expect(restored.locator("bdi.num")).toHaveText(/\+\D*10\.00/);
  await expect(journal.filter({ hasText: "TEST-40" }).locator("bdi.num")).toHaveText(/-\D*10\.00/);
});
