import { expect, test } from "@playwright/test";
import { base, bearer, shop, visit } from "./shop";

for (const locale of ["ar", "en"] as const) {
  test(`correct one unpaid supplier entry after a lost reply · ${locale}`, async ({ page, request }, testInfo) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: 320, height: 568 });
    const { headers, session } = await shop(request, "blank");
    const post = async (path: string, data: object, status = 201) => {
      const result = await request.post(base + path, { data, headers: { ...headers, "Idempotency-Key": crypto.randomUUID() } });
      expect(result.status()).toBe(status);
      return (await result.json()).data;
    };
    const get = async (path: string) => {
      const result = await request.get(base + path, { headers });
      expect(result.ok()).toBe(true);
      return (await result.json()).data;
    };
    const drawer = await post("/cash-sessions", { openingFloat: 100 });
    const stats = "/cash-sessions/" + drawer.id + "/stats";
    const supplier = await post("/suppliers", { name: ar ? "مورد تجريبي" : "Test supplier" });
    const bill = await post("/supplier-bills", { supplierId: supplier.id, totalAmount: 40, invoiceNumber: "TEST-40" });
    const payments = "/supplier-bills/" + bill.id + "/payments";
    const paid = await post(payments, { amount: 10, expectedRemainingAmount: 40, method: "cash", cashSessionId: drawer.id, note: "TEST-CASH" });
    const [original] = paid.payments;
    expect(paid.remainingAmount).toBe(30);
    expect(await get(stats)).toMatchObject({ expectedCash: 90, supplierPayments: 10 });
    const path = payments + "/" + original.id + "/reverse";
    const reason = ar ? "سجلت الدفعة مرتين" : "Entered twice";
    await post(path, { reason }, 422);
    await post(path, { confirmedUnpaid: true }, 422);

    let posts = 0;
    await page.route("**" + path, async route => {
      const req = route.request();
      if (req.method() !== "POST") return route.continue();
      posts++;
      expect(!!(await req.headerValue("idempotency-key"))).toBe(true);
      expect(req.postDataJSON()).toEqual({ reason, confirmedUnpaid: true, expectedRemainingAmount: 30 });
      const result = await route.fetch();
      expect(result.status()).toBe(201);
      await route.abort("failed");
    });
    await visit(page, session.token, "/supplier-bills?bill=" + bill.id, locale);
    const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "TEST-40" });
    const due = row.getByText(ar ? "المتبقي" : "Remaining", { exact: true }).locator("..").locator("bdi");
    await expect(due).toContainText("30.00");
    await row.locator("summary").click();
    const open = row.getByRole("button", { name: ar ? "تصحيح الدفعة" : "Correct payment", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog");
    const note = dialog.getByRole("textbox", { name: ar ? "سبب التصحيح" : "Reason for correction" });
    const unpaid = dialog.getByRole("checkbox", { name: ar ? /النقد ما زال في الصندوق/ : /cash is still in the drawer/ });
    const save = dialog.getByRole("button", { name: ar ? "حفظ التصحيح" : "Save correction" });
    await note.fill("  " + reason + "  ");
    await expect(save).toBeDisabled();
    await note.fill("   ");
    await unpaid.check();
    await expect(save).toBeDisabled();
    expect(posts).toBe(0);
    await note.fill("  " + reason + "  ");
    await expect(save).toBeEnabled();
    await expect(dialog).toContainText("40.00");
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const file = "supplier-reversal-" + locale + "-320.png";
    await page.screenshot({ path: process.env.POS_EVIDENCE_DIR ? process.env.POS_EVIDENCE_DIR + "/" + file : testInfo.outputPath(file), animations: "disabled" });
    await save.evaluate(el => {
      const button = el as HTMLButtonElement;
      button.click();
      button.click();
    });
    await expect(dialog).toBeHidden();
    await expect(due).toContainText("40.00");
    await expect(open).toHaveCount(0);
    const pair = row.getByRole("group", { name: ar ? "دفعة مصححة" : "Corrected payment" });
    await expect(pair).toContainText("TEST-CASH");
    await expect(pair).toContainText(reason);
    await expect(pair.locator("time")).toHaveCount(2);
    const amounts = pair.locator("bdi.num");
    await expect(amounts).toHaveCount(2);
    await expect(amounts.first()).toContainText("10.00");
    await expect(amounts.last()).toHaveText(/[-−].*10\.00/);
    await page.reload();
    await expect(due).toContainText("40.00");
    expect(posts).toBe(1);
    const [updated] = await get("/supplier-bills");
    expect(updated).toMatchObject({ id: bill.id, remainingAmount: 40, paidAmount: 0, status: "unpaid" });
    expect(updated.payments).toHaveLength(2);
    expect(updated.payments).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: original.id, amount: 10, note: "TEST-CASH", paidAt: original.paidAt, canReverse: false }),
      expect.objectContaining({ reversalOfId: original.id, amount: -10, method: "cash", note: reason, canReverse: false }),
    ]));
    expect(await get(stats)).toMatchObject({ expectedCash: 100, supplierPayments: 0 });
  });

  for (const change of ["reversal", "drawer close", "payment"] as const) {
    test(`stale supplier history blocks correction after another till's ${change} · ${locale}`, async ({ page, request }) => {
      const ar = locale === "ar";
      const { headers, session, login } = await shop(request, "blank");
      const peer = bearer((await login()).token);
      const post = async (path: string, data: object, auth = headers) => {
        const response = await request.post(base + path, { data, headers: { ...auth, "Idempotency-Key": crypto.randomUUID() } });
        expect(response.ok()).toBe(true);
        return (await response.json()).data;
      };
      const first = await post("/registers", { name: "First", code: "T1" });
      const second = await post("/registers", { name: "Second", code: "T2" });
      await post("/registers/select", { registerId: first.id });
      await post("/registers/select", { registerId: second.id }, peer);
      const drawer = await post("/cash-sessions", { openingFloat: 100 });
      const supplier = await post("/suppliers", { name: ar ? "مورد تجريبي" : "Test supplier" });
      const bill = await post("/supplier-bills", { supplierId: supplier.id, totalAmount: 40, invoiceNumber: "STALE-40" });
      const path = "/supplier-bills/" + bill.id;
      const paid = await post(path + "/payments", { amount: 10, expectedRemainingAmount: 40, method: "cash", cashSessionId: drawer.id });
      const [payment] = paid.payments;
      await visit(page, session.token, "/supplier-bills?bill=" + bill.id, locale);
      const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "STALE-40" });
      await row.locator("summary").click();
      const open = row.getByRole("button", { name: ar ? "تصحيح الدفعة" : "Correct payment", exact: true });
      await expect(open).toBeVisible();

      if (change === "payment") {
        await open.click();
        const dialog = page.getByRole("dialog");
        const note = dialog.getByRole("textbox");
        const unpaid = dialog.getByRole("checkbox");
        const save = dialog.getByRole("button", { name: ar ? "حفظ التصحيح" : "Save correction" });
        await note.fill("Entered twice");
        await unpaid.check();
        await expect(dialog).toContainText("40.00");
        await post(path + "/payments", { amount: 5, method: "transfer", expectedRemainingAmount: 30 }, peer);
        const submit = async () => {
          const result = page.waitForResponse(r => r.url().endsWith(path + "/payments/" + payment.id + "/reverse"));
          await save.click();
          return result;
        };
        const stale = await submit();
        expect(stale.status()).toBe(422);
        expect(stale.request().postDataJSON().expectedRemainingAmount).toBe(30);
        await expect(dialog).toContainText("35.00");
        await expect(dialog.getByRole("alert")).toContainText(ar ? "تغيّر الرصيد" : "The balance changed");
        await expect(note).toHaveValue("Entered twice");
        await expect(unpaid).not.toBeChecked();
        await expect(save).toBeDisabled();
        await unpaid.check();
        const reviewed = await submit();
        expect(reviewed.status()).toBe(201);
        expect(reviewed.request().postDataJSON().expectedRemainingAmount).toBe(25);
        expect((await reviewed.json()).data).toMatchObject({ paidAmount: 5, remainingAmount: 35 });
        await expect(dialog).toBeHidden();
        return;
      }
      if (change === "reversal") {
        await post(path + "/payments/" + payment.id + "/reverse", { reason: "Entered twice", confirmedUnpaid: true, expectedRemainingAmount: 30 }, peer);
      } else {
        const shift = "/cash-sessions/" + drawer.id;
        const stats = await request.get(base + shift + "/stats", { headers: peer });
        expect(stats.ok()).toBe(true);
        await post(shift + "/close", { review: (await stats.json()).data.review, closingAmount: 90 }, peer);
      }

      const balance = page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname.endsWith(path + "/balance"));
      await open.click();
      const response = await balance;
      expect(new URL(response.url()).searchParams.get("paymentId")).toBe(payment.id);
      expect((await response.json()).data).toMatchObject({ canReverse: false, remainingAmount: change === "reversal" ? 40 : 30 });
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("alert")).toContainText(ar ? "لا يمكن تصحيح هذه الدفعة" : "This payment can’t be corrected");
      await expect(dialog).not.toContainText(ar ? "المتبقي بعد التصحيح" : "Balance after correction");
      await expect(dialog.getByRole("checkbox", { disabled: false })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: ar ? "حفظ التصحيح" : "Save correction", disabled: false })).toHaveCount(0);
    });
  }
}
