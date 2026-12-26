import { expect, test, type Page } from "@playwright/test";
import { accessibilityFailures } from "./accessibility";
import { base, bearer, shop, visit } from "./shop";

for (const returning of [false, true]) for (const outcome of ["committed", "unseen", "changed", "exhausted"]) {
  const ar = outcome === "committed" || outcome === "changed";
  const locale = ar ? "ar" : "en";
  const committed = outcome === "committed" || outcome === "exhausted";
  const last = outcome === "exhausted";
  const stale = outcome === "changed";
  test(`reopen a lost purchase ${returning ? "return" : "delivery"} · ${outcome} · ${locale}`, async ({ request, page, context }) => {
    const { headers, session, login } = await shop(request, "blank");
    const peer = bearer((await login()).token);
    const post = async (path: string, data: object, auth = headers) => {
      const result = await request.post(base + path, { data, headers: { ...auth, "Idempotency-Key": crypto.randomUUID() } });
      expect(result.ok()).toBe(true);
      return (await result.json()).data;
    };
    const get = async (path: string) => {
      const result = await request.get(base + path, { headers });
      expect(result.ok()).toBe(true);
      return (await result.json()).data;
    };
    const supplier = await post("/suppliers", { name: "Nablus" });
    const product = await post("/products", { name: "Coffee", nameAr: "قهوة", price: 9, unit: "piece", trackStock: true, stockQty: 0 });
    const order = await post("/purchase-orders", { supplierId: supplier.id, items: [{ productId: product.id, quantity: last ? 2 : 8, unitCost: 4 }] });
    const path = "/purchase-orders/" + order.id;
    const url = "/purchase-orders?purchase=" + order.id;
    const endpoint = path + (returning ? "/returns" : "/receipts");
    const line = { itemId: order.items[0].id, unitCost: 4, damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0 };
    const sent = await post(path + "/send", { expectedRevision: order.revision });
    const before = returning ? await post(path + "/receipts", {
      expectedRevision: sent.revision, supplierInvoiceNumber: "NB-01", createBill: true, items: [{ ...line, acceptedQuantity: last ? 2 : 6 }],
    }) : sent;
    const open = async (tab: Page, fromList = false) => {
      await tab.setViewportSize(ar ? { width: 320, height: 568 } : { width: 1280, height: 720 });
      await visit(tab, session.token, fromList ? "/purchase-orders" : url, locale);
      const main = tab.getByRole("main");
      if (fromList) {
        const pending = main.getByRole("button", { name: /Nablus.*This entry may already be saved/ });
        await expect(pending).toBeVisible();
        await pending.click();
      }
      const button = (name: string) => main.getByRole("button", { name, exact: true });
      return {
        main, start: button(returning ? ar ? "إرجاع للمورد" : "Return to supplier" : ar ? "استلام شحنة" : "Receive delivery"),
        quantity: main.getByRole("textbox", { name: returning ? ar ? /كمية الإرجاع/ : /Return quantity/ : ar ? /المقبول/ : /Accepted/ }),
        note: main.getByLabel(returning ? ar ? "سبب الإرجاع" : "Reason for return" : ar ? "ملاحظة" : "Note"),
        confirm: button(returning ? ar ? "تأكيد الإرجاع" : "Confirm return" : ar ? "تأكيد الاستلام" : "Confirm delivery"),
        retry: button(ar ? "حاول مرة أخرى" : "Try again"),
      };
    };
    const initial = await open(page);
    await initial.start.click();
    await initial.quantity.fill(ar ? "٢" : "2");
    await initial.note.fill("Lot 31");
    if (!returning) {
      await initial.main.getByRole("checkbox").check();
      await initial.main.getByLabel(ar ? "رقم الفاتورة" : "Invoice number").fill("NB-01");
      await initial.main.getByLabel(ar ? "خصم الفاتورة" : "Bill discount").fill("1");
      await initial.main.getByLabel(ar ? "تاريخ الاستحقاق" : "Due date").fill("2027-03-01");
      if (!last) {
        await initial.main.locator("summary").click();
        await initial.main.getByRole("textbox", { name: ar ? /مؤجل/ : /Backordered/ }).fill("1");
      }
    }
    let key: string | null = null;
    let body: string | null = null;
    await page.route("**" + endpoint, async route => {
      const req = route.request();
      key = await req.headerValue("idempotency-key");
      body = req.postData();
      expect(!!key && !!body).toBe(true);
      expect(req.postDataJSON()).toMatchObject({ expectedRevision: before.revision, ...(returning
        ? { expectedRemainingAmount: last ? 8 : 24, expectedAmount: 8, items: [{ receiptItemId: before.receipts[0].items[0].id, quantity: 2 }] }
        : { createBill: true, billTotal: 7, discountAmount: 1, billDueDate: "2027-03-01" }) });
      if (committed) expect((await route.fetch()).status()).toBe(201);
      await route.abort("failed");
    });
    await initial.confirm.click();
    await expect(initial.main.getByRole("alert")).toBeVisible();
    await expect(initial.quantity).toBeDisabled();
    await page.close();

    const stock = async () => (await get("/products/" + product.id + "/stock-balance")).stockQty;
    const lost = await get(path);
    expect(lost.revision).toBe(before.revision + Number(committed));
    const paid = last || outcome === "unseen" || (stale && !returning) ? 0 : stale ? 19 : 4;
    if (paid) {
      const bill = lost.receipts[0].bill;
      await post("/supplier-bills/" + bill.id + "/payments", { amount: paid, method: "transfer", expectedRemainingAmount: bill.remainingAmount }, peer);
    }
    if (stale && !returning) {
      await post(path + "/receipts", { expectedRevision: sent.revision, items: [{ ...line, acceptedQuantity: 1 }] }, peer);
    }
    const fresh = await context.newPage();
    const reopened = await open(fresh, outcome === "unseen");
    await expect(reopened.main.getByRole("alert")).toContainText(ar ? "ربما حُفظت العملية" : "This entry may already be saved");
    await expect(reopened.quantity).toHaveValue("2");
    await expect(reopened.quantity).toBeDisabled();
    await expect(reopened.note).toHaveValue("Lot 31");
    await expect(reopened.note).toBeDisabled();
    if (returning) {
      await expect(reopened.main.getByText(ar ? "المتبقي بعد الإرجاع" : "Due after return").locator("bdi")).toContainText(last ? "0.00" : "16.00");
    } else {
      await expect(reopened.main.getByLabel(ar ? "رقم الفاتورة" : "Invoice number")).toHaveValue("NB-01");
      await expect(reopened.main.getByLabel(ar ? "تاريخ الاستحقاق" : "Due date")).toHaveValue("2027-03-01");
      await expect(reopened.main).toContainText("7.00");
    }
    await expect(reopened.start).toHaveCount(0);
    expect(await fresh.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await accessibilityFailures(fresh)).toEqual([]);
    const submit = async (action: typeof reopened.retry) => {
      const reply = fresh.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(endpoint));
      await action.click();
      return reply;
    };
    const other = outcome === "committed" ? await context.newPage() : undefined;
    const competing = other && await open(other);
    if (competing) await expect(competing.retry).toBeEnabled();
    const replay = await submit(reopened.retry);
    expect((await replay.request().headerValue("idempotency-key")) === key && replay.request().postData() === body).toBe(true);
    expect(replay.status()).toBe(committed ? 200 : stale ? returning ? 422 : 409 : 201);
    if (stale) {
      expect(await stock()).toBe(returning ? 6 : 1);
      expect((await get(path)).returns).toHaveLength(0);
      if (!returning) {
        await expect(reopened.main.getByRole("alert")).toContainText("تغيّر السجل");
        await fresh.reload();
        await expect(reopened.start).toBeVisible();
        expect((await get(path)).receipts).toHaveLength(1);
        expect(await get("/supplier-bills")).toHaveLength(0);
        return;
      }
      await expect(reopened.main.getByRole("alert")).toContainText("تغيّر الرصيد");
      await expect(reopened.main.getByText("رصيد للمشتريات القادمة").locator("..")).toContainText("3.00");
      await expect(reopened.confirm).toBeDisabled();
      await expect(reopened.quantity).toHaveValue("2");
      await expect(reopened.note).toHaveValue("Lot 31");
      await reopened.main.getByRole("checkbox").check();
      const revised = await submit(reopened.confirm);
      expect(revised.status()).toBe(201);
      expect((await revised.request().headerValue("idempotency-key")) !== key).toBe(true);
      expect(revised.request().postDataJSON().expectedRemainingAmount).toBe(5);
    }

    await expect(reopened.quantity).toHaveCount(0);
    await expect(reopened.retry).toHaveCount(0);
    if (other && competing) {
      let requests = 0;
      other.on("request", req => { if (req.method() === "POST" && req.url().endsWith(endpoint)) requests++; });
      await competing.retry.click();
      await expect(competing.main.getByRole("alert")).toContainText("تعذّر قراءة بيانات العملية");
      await expect(competing.retry).toBeDisabled();
      expect(requests).toBe(0);
      await other.close();
    }
    const saved = await get(path);
    expect(saved.revision).toBe(before.revision + 1);
    expect(saved.receipts).toHaveLength(1);
    expect(saved.returns).toHaveLength(Number(returning));
    expect(await stock()).toBe(returning ? last ? 0 : 4 : 2);
    const billState = async (creditedAmount: number) => {
      const totalAmount = returning ? last ? 8 : 24 : 7;
      expect(await get("/supplier-bills")).toMatchObject([{ totalAmount, paidAmount: paid, creditedAmount,
        remainingAmount: totalAmount - paid - creditedAmount, payments: paid ? [{ amount: paid }] : [] }]);
    };
    await billState(returning ? stale ? 5 : 8 : 0);
    if (last || stale) return;

    // A new action with the same quantity is intentional. It has a new key and a new revision.
    await reopened.start.click();
    await expect(reopened.quantity).toHaveValue("");
    await reopened.quantity.fill("2");
    await reopened.note.fill("Lot 31");
    const second = await submit(reopened.confirm);
    expect(second.status()).toBe(201);
    expect((await second.request().headerValue("idempotency-key")) !== key).toBe(true);
    expect(second.request().postDataJSON().expectedRevision).toBe(saved.revision);
    const final = await get(path);
    expect(final.receipts).toHaveLength(returning ? 1 : 2);
    expect(final.returns).toHaveLength(returning ? 2 : 0);
    expect(await stock()).toBe(returning ? 2 : 4);
    await billState(returning ? 16 : 0);
  });
}
