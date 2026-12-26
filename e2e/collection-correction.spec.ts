import { expect, test } from "@playwright/test";
import { base, bearer, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test("one unreceived ₪20 transfer on a ₪100 account, lost reply and separate real refund · " + locale, async ({ page, request }) => {
    const ar = locale === "ar";
    const { headers, owner } = await shop(request);
    const post = async (path: string, data: object, auth = headers, status?: number) => {
      const response = await request.post(base + path, { headers: { ...auth, "Idempotency-Key": crypto.randomUUID() }, data });
      if (status) expect(response.status()).toBe(status);
      else expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const get = async (path: string) => {
      const response = await request.get(base + path, { headers });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const staff = async (role: "cashier" | "manager") => {
      const login = { username: role + "test", password: "counter-test-7825" };
      await post("/users", { ...login, name: role, role });
      return (await post("/auth/login", { ...login, companyCode: owner.companyCode })).token as string;
    };
    const cashier = await staff("cashier");
    const manager = await staff("manager");
    const drawer = await post("/cash-sessions", { openingFloat: 100 });
    const buyer = await post("/customers", { name: "هديل", paymentTermsDays: 0 });
    const account = "/customers/" + buyer.id;
    const statement = "/customer-debts?customer=" + buyer.id;
    const stats = "/cash-sessions/" + drawer.id + "/stats";
    const pending = "/cash-sessions/collection-returns";
    const collect = () => post(account + "/payments", { amount: 20, method: "transfer" }, bearer(cashier));
    await post(account + "/opening-balance", { amount: 100, effectiveDate: "2026-01-01", note: "Opening" });
    const before = await get(stats);
    const paid = await collect();
    const original = account + "/payments/" + paid.id;
    const claimInput = { expectedRegisterId: null, reason: "Check with bank" };
    const attempted = { ...claimInput, confirmedUnreceived: true };
    const first = await post(original + "/reserve-return", claimInput);
    await post(original + "/reverse", attempted, bearer(manager), 422);
    await post(pending + "/" + first.id + "/resolve", {
      reason: "Till stopped and no payout", decision: "cancelled", verified: true, stopped: true,
    });
    expect((await get(account)).customer.totalDebt).toBe(80);
    expect((await get("/reports/daily")).summary.transferCollected).toBe(20);

    await page.setViewportSize({ width: 360, height: 740 });
    await visit(page, manager, statement, locale);
    const action = page.getByRole("button", { name: ar ? "تصحيح دفعة لم تصل" : "Correct unreceived payment", exact: true });
    await expect(action).toBeVisible();
    await action.click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: ar ? "حفظ التصحيح" : "Save correction", exact: true });
    const reason = dialog.getByRole("textbox", { name: ar ? "سبب التصحيح" : "Reason for correction" });
    await expect(dialog).toContainText(paid.referenceNumber);
    await expect(dialog).toContainText("20.00");
    await expect(dialog).toContainText("100.00");
    await expect(save).toBeDisabled();
    const note = ar ? "راجعت كشف البنك ولم يصل التحويل" : "Checked statement, no bank transfer";
    await reason.fill(note);
    await expect(save).toBeDisabled();
    await dialog.getByRole("checkbox", { name: ar ? /لم يصل/ : /no money was received/i }).check();
    await expect(save).toBeEnabled();
    expect(await dialog.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();

    const keys: string[] = [];
    await page.route("**" + original + "/reverse", async route => {
      const command = route.request();
      keys.push(command.headers()["idempotency-key"]);
      expect(command.postDataJSON()).toEqual({ reason: note, confirmedUnreceived: true, expectedRegisterId: null });
      const response = await route.fetch();
      if (keys.length === 1) {
        expect(response.status(), await response.text()).toBe(201);
        return route.fulfill({ status: 502, json: { message: "Reply lost" } });
      }
      expect(response.status()).toBe(200);
      return route.fulfill({ response });
    });
    await save.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(reason).toHaveValue(note);
    await expect(reason).toBeDisabled();
    await save.click();
    const receipt = dialog.locator("[data-receipt]");
    const notice = ar ? "لم نستلم المبلغ ولم نُعِد أي مبلغ للزبون." : "No money received or returned.";
    await expect(receipt).toContainText(notice);
    await expect(receipt).toContainText(paid.referenceNumber);
    await expect(receipt).toContainText(note);
    await expect(receipt).toContainText("100.00");
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
    const book = await get(account);
    expect(book.customer.totalDebt).toBe(100);
    expect(book.movements).toHaveLength(3);
    const [fix, preserved] = book.movements;
    expect(fix).toMatchObject({ source: "collection_correction", reversalOfId: paid.id, amount: 20, referenceNumber: expect.stringMatching(/^CC-/) });
    expect(preserved).toEqual(paid);
    expect(await get(stats)).toEqual(before);
    expect(await get(pending)).toHaveLength(0);
    expect((await get("/reports/daily")).summary).toMatchObject({ netSales: 0, transferCollected: 0, collections: 0, collectionCount: 2 });
    expect((await get("/reports/accountant.csv")).content).toContain(",collection_correction," + fix.id + "," + paid.id + ",");
    await post(original + "/reserve-return", claimInput, headers, 422);
    await post(original + "/reverse", attempted, headers, 422);
    await page.reload();
    await page.getByRole("button", { name: fix.referenceNumber, exact: true }).click();
    await expect(receipt).toContainText(notice);
    await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event("afterprint")); });
    const copy = page.waitForResponse(r => r.url().endsWith("/" + fix.id + "/reprints") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: ar ? "طباعة الإيصال" : "Print receipt" }).click();
    expect((await copy).ok()).toBeTruthy();
    await dialog.locator("[data-popup-close]").click();
    await expect(action).toHaveCount(0);

    const second = await collect();
    await page.reload();
    await page.getByRole("button", { name: ar ? "عكس الدفعة" : "Reverse payment", exact: true }).click();
    await dialog.getByRole("textbox").fill("Customer paid twice");
    await dialog.getByRole("button", { name: ar ? "تحقّق قبل الإرجاع" : "Check before returning funds" }).click();
    const returned = dialog.getByRole("checkbox", { name: ar ? /أؤكد إعادة المبلغ/ : /I returned the money/ });
    await expect(returned).toBeEnabled();
    expect(await get(pending)).toHaveLength(1);
    await returned.check();
    await dialog.getByRole("button", { name: ar ? "عكس الدفعة" : "Reverse payment", exact: true }).click();
    await expect(receipt).toContainText("CR-");
    await expect(receipt).not.toContainText(notice);
    expect((await get(account)).movements[0]).toMatchObject({ source: "collection_reversal", reversalOfId: second.id, balanceAfter: 100 });
    expect(await get(pending)).toHaveLength(0);
    expect(await get(stats)).toEqual(before);
  });
}
