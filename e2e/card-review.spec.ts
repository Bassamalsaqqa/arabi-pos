import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { dictionaries, type Locale } from "../src/i18n/dictionaries";
import type { Order } from "../src/types";
import type { CardReturnClaim } from "../src/types/cardReturns";
import { base, bearer, shop, visit } from "./shop";

const pending = "/cash-sessions/card-returns";
const phone = { width: 360, height: 740 };
const desktop = { width: 1280, height: 800 };

async function stoppedRefund(request: APIRequestContext, till: Page, locale: Locale, portion: "all" | "half" = "all") {
  const partial = portion === "half";
  const price = partial ? 5 : 10;
  const { headers, session, login } = await shop(request, "blank");
  const post = async (path: string, data: object) => {
    const response = await request.post(base + path, { headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  const drawer = await post("/cash-sessions", { openingFloat: 100 });
  const product = await post("/products", { name: "Milk", nameAr: "حليب", price, cost: 4, unit: "piece",
    productType: "retail_item", modifierGroupIds: [], active: true, trackStock: true, stockQty: 2, lowStockThreshold: 1 });
  const payments = (partial ? [5, 5] : [3.25, 6.75]).map((amount, i) => ({
    method: "card", amount, terminalConfirmed: true, terminalReference: "ORIG-" + (i + 1),
  }));
  const sale: Order = await post("/orders", { cashSessionId: drawer.id, items: [{ productId: product.id, quantity: partial ? 2 : 1 }], payments });
  expect(sale.cashSessionId).toBe(drawer.id);
  expect(sale.payments).toHaveLength(2);
  for (const { amount, terminalReference } of payments) {
    expect(sale.payments).toContainEqual(expect.objectContaining({ method: "card", amount, terminalReference }));
  }

  const t = dictionaries[locale];
  await visit(till, session.token, "/orders", locale);
  const row = till.locator("main li").filter({ hasText: sale.receiptNumber });
  await row.getByRole("button", { name: t["history.return"], exact: true }).click();
  const dialog = till.getByRole("dialog");
  if (partial) await dialog.getByRole("textbox", { name: t["common.quantity"] }).fill("١");
  else await dialog.getByRole("button", { name: t["orders.maxReturn"] }).click();
  const reserved = till.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/orders/" + sale.id + "/card-return"));
  await dialog.getByTestId("review-card-return").click();
  const response = await reserved;
  expect(response.status(), await response.text()).toBe(201);
  const claim: CardReturnClaim = (await response.json()).data;
  expect(claim).toMatchObject({ kind: "refund", orderId: sale.id, number: sale.receiptNumber,
    cashSessionId: drawer.id, cardCents: price * 100, cashCents: 0, replayed: false });
  await expect(dialog.getByRole("checkbox")).toHaveCount(partial ? 1 : 2);
  await expect(dialog.getByRole("button", { name: t["orders.refundDialog.confirm"], exact: true })).toBeDisabled();
  // Stop at the terminal prompt. Only the supervisor will record the simulated outcome.
  return { sale, claim, login };
}

for (const { locale, decision } of [
  { locale: "ar", decision: "returned" },
  { locale: "en", decision: "returned" },
  { locale: "ar", decision: "cancelled" },
] as const) {
  test("supervisor reviews a stopped two-card refund · " + locale + " · " + decision, async ({ page, browser, baseURL, request }) => {
    const t = dictionaries[locale];
    const returned = decision === "returned";
    const till = await browser.newPage({ baseURL, viewport: phone });
    const { sale, claim, login } = await stoppedRefund(request, till, locale).finally(() => till.close());
    const supervisor = await login();
    const headers = bearer(supervisor.token);
    const get = async (path: string) => {
      const response = await request.get(base + path, { headers });
      expect(response.ok(), await response.text()).toBeTruthy();
      return (await response.json()).data;
    };
    const shift = "/cash-sessions/" + claim.cashSessionId;
    const cards = [...sale.payments].sort((a, b) => a.id.localeCompare(b.id));
    const proof = cards.map((card, i) => ({ paymentId: card.id, amountCents: Math.round(card.amount * 100),
      terminalConfirmed: true, terminalReference: "REV-" + (i + 1) }));
    expect(await get(pending)).toMatchObject([{ id: claim.id, cashSessionId: sale.cashSessionId, orderId: sale.id,
      cardDestinations: cards.map((card, i) => ({ paymentId: card.id, terminalReference: card.terminalReference,
        amountCents: proof[i].amountCents })) }]);
    expect(await get("/orders?kind=return")).toEqual([]);

    const writes: Request[] = [];
    page.on("request", req => {
      if (req.method() === "POST" && /\/(card-returns\/[^/]+\/resolve|orders\/refunds|orders\/[^/]+\/(card-return|void))$/.test(new URL(req.url()).pathname)) {
        writes.push(req);
      }
    });
    await page.setViewportSize(locale === "ar" ? phone : desktop);
    await visit(page, supervisor.token, "/cash-sessions", locale);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const heading = page.getByRole("heading", { name: t["cardReturn.title"] + " · 1", exact: true });
    const list = page.locator("section").filter({ has: heading });
    await expect(heading).toBeVisible();
    await expect(list.locator("bdi").filter({ hasText: sale.receiptNumber })).toBeVisible();
    const review = list.getByRole("button", { name: t["collection.review"] + " " + sale.receiptNumber, exact: true });
    const close = page.getByRole("button", { name: t["session.close"], exact: true });
    // Wait for the shift to be actionable so a loading state cannot explain the disabled button.
    await expect(page.getByTestId("cash-movement")).toBeEnabled();
    await expect(close).toBeDisabled();
    const { review: snapshot } = await get(shift + "/stats");
    const blocked = await request.post(base + shift + "/close", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() }, data: { review: snapshot, closingAmount: 100 },
    });
    expect(blocked.status(), await blocked.text()).toBe(422);
    expect((await blocked.json()).error.fields.cardReturn).toBeTruthy();

    await review.click();
    const dialog = page.getByRole("dialog", { name: t["collection.review"] });
    await expect(dialog).toContainText(sale.receiptNumber);
    await dialog.getByRole("radio", { name: t[returned ? "collection.returned" : "collection.cancelled"] }).check();
    const save = dialog.getByRole("button", { name: t[returned ? "cardReturn.refund" : "cardReturn.release"], exact: true });
    const stopped = dialog.getByRole("checkbox", { name: t["collection.stopped"] });
    const verified = dialog.getByRole("checkbox", { name: t[returned ? "cardReturn.verified" : "cardReturn.unpaid"] });
    const reason = returned ? "Matched both terminal reversals and drawer" : "Checked terminal and drawer, no payout";
    await expect(save).toBeDisabled();
    await dialog.getByRole("textbox", { name: t["drawer.reviewNote"] }).fill(reason);
    await expect(stopped).not.toBeChecked();
    await expect(verified).not.toBeChecked();
    await expect(save).toBeDisabled();

    if (returned) {
      await stopped.check();
      const groups = dialog.getByRole("group", { name: t["collection.outcome"], exact: true }).getByRole("group");
      await expect(groups).toHaveCount(2);
      const fields = cards.map(card => {
        const group = groups.filter({ hasText: card.id });
        return {
          group, amount: group.getByLabel(t["cardReturn.card"]), reference: group.getByLabel(t["cardReturn.reference"]),
          confirmed: group.getByRole("checkbox", { name: t["pos.terminalRefunded"] }),
        };
      });
      const money = (amount: number) => locale === "ar"
        ? amount.toFixed(2).replace(/\d/g, digit => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]).replace(".", "٫")
        : amount.toFixed(2);
      // Swapping both amounts keeps the total correct. Each destination must still match.
      for (const [i, field] of fields.entries()) {
        await expect(field.group).toContainText(cards[i].terminalReference!);
        await expect(field.group).toContainText(cards[i].amount.toFixed(2));
        await expect(field.confirmed).not.toBeChecked();
        await field.amount.fill(money(cards[1 - i].amount));
        await expect(field.amount).toHaveAttribute("aria-invalid", "true");
        await expect(field.amount).toHaveAccessibleDescription(t["cardReturn.mismatch"]);
        await field.reference.fill(proof[i].terminalReference);
        await field.confirmed.check();
      }
      await verified.check();
      await expect(save).toBeDisabled();
      for (const [i, field] of fields.entries()) {
        await field.amount.fill(money(cards[i].amount));
        await expect(field.amount).toHaveAttribute("aria-invalid", "false");
        await expect(field.confirmed).not.toBeChecked();
        await expect(verified).not.toBeChecked();
      }
      await fields[0].confirmed.check();
      await verified.check();
      await expect(save).toBeDisabled();
      await fields[1].confirmed.check();
      await expect(verified).not.toBeChecked();
      await expect(save).toBeDisabled();
      await verified.check();
    } else {
      await expect(dialog.getByLabel(t["cardReturn.card"])).toHaveCount(0);
      await expect(dialog.getByLabel(t["cardReturn.reference"])).toHaveCount(0);
      await expect(dialog.getByRole("checkbox", { name: t["pos.terminalRefunded"] })).toHaveCount(0);
      await verified.check();
      await expect(save).toBeDisabled();
      await stopped.check();
    }
    await expect(save).toBeEnabled();
    expect(writes).toHaveLength(0);
    const path = pending + "/" + claim.id + "/resolve";
    const resolved = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(path));
    await save.click();
    const response = await resolved;
    expect(response.status(), await response.text()).toBe(200);
    expect((await response.json()).data.resolutionId).toBeTruthy();
    expect(response.request().headers()["idempotency-key"]).toMatch(/\S/);
    expect(response.request().postDataJSON()).toEqual({
      decision, reason, stopped: true, verified: true, cashCents: 0, cardCents: returned ? 1000 : 0,
      ...(returned ? { terminalConfirmed: true, terminalReturns: proof } : {}),
    });
    await expect(dialog).toHaveCount(0);
    await expect(heading).toHaveCount(0);
    await expect(close).toBeEnabled();
    expect(writes).toHaveLength(1);
    expect(await get(pending)).toEqual([]);
    expect(await get("/cash-sessions/current")).toMatchObject({ id: sale.cashSessionId, status: "open" });
    const refunds: Order[] = await get("/orders?kind=return");
    const original: Order = await get("/orders/" + sale.id);
    expect(original).toMatchObject({ status: returned ? "refunded" : "completed", total: 10, cashSessionId: sale.cashSessionId });
    expect(original.payments).toEqual(expect.arrayContaining(sale.payments));
    if (returned) {
      expect(original.refundedAmount).toBe(10);
      expect(refunds).toMatchObject([{ refundOfOrderId: sale.id, originalReceiptNumber: sale.receiptNumber,
        cashSessionId: sale.cashSessionId, total: -10 }]);
      expect(refunds[0].payments).toHaveLength(2);
      for (const [i, card] of cards.entries()) {
        expect(refunds[0].payments).toContainEqual(expect.objectContaining({
          method: "card", amount: -card.amount, terminalReference: proof[i].terminalReference,
        }));
      }
    } else expect(refunds).toEqual([]);
    await close.click();
    await expect(page.getByRole("dialog", { name: t["session.close"] })).toBeVisible();
  });
}

test("supervisor records one exact card destination for a stopped partial two-card refund · ar", async ({ page, browser, baseURL, request }) => {
  const t = dictionaries.ar;
  const till = await browser.newPage({ baseURL, viewport: phone });
  const { sale, claim, login } = await stoppedRefund(request, till, "ar", "half").finally(() => till.close());
  const supervisor = await login();
  const headers = bearer(supervisor.token);
  const get = async (path: string) => {
    const response = await request.get(base + path, { headers });
    expect(response.ok(), await response.text()).toBeTruthy();
    return (await response.json()).data;
  };
  // Equal amounts make the payment ID the distinguishing evidence. The API consumes the lowest ID first.
  const [first, second] = [...sale.payments].sort((a, b) => a.id.localeCompare(b.id));
  const destination = { paymentId: first.id, amountCents: 500, terminalReference: first.terminalReference };
  expect(sale.items).toMatchObject([{ quantity: 2, unitPrice: 5 }]);
  expect(claim.cardDestinations).toEqual([destination]);
  expect(await get(pending)).toMatchObject([{ id: claim.id, orderId: sale.id, cardDestinations: [destination] }]);
  expect(await get("/orders?kind=return")).toEqual([]);

  await page.setViewportSize(phone);
  await visit(page, supervisor.token, "/cash-sessions", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const review = page.getByRole("button", { name: t["collection.review"] + " " + sale.receiptNumber, exact: true });
  await review.click();
  const dialog = page.getByRole("dialog", { name: t["collection.review"] });
  await dialog.getByRole("radio", { name: t["collection.returned"] }).check();
  const card = dialog.getByRole("group", { name: t["collection.outcome"], exact: true }).getByRole("group");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(first.terminalReference!);
  await expect(card).toContainText("5.00");
  const terminalReference = "REV-HALF";
  const reason = "تحققت من إيصال رد المبلغ للبطاقة الأولى";
  await card.getByLabel(t["cardReturn.card"]).fill("٥٫٠٠");
  await card.getByLabel(t["cardReturn.reference"]).fill(terminalReference);
  await card.getByRole("checkbox", { name: t["pos.terminalRefunded"] }).check();
  await dialog.getByRole("textbox", { name: t["drawer.reviewNote"] }).fill(reason);
  await dialog.getByRole("checkbox", { name: t["collection.stopped"] }).check();
  const save = dialog.getByRole("button", { name: t["cardReturn.refund"], exact: true });
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox", { name: t["cardReturn.verified"] }).check();
  await expect(save).toBeEnabled();
  const path = pending + "/" + claim.id + "/resolve";
  const resolved = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(path));
  await save.click();
  const response = await resolved;
  expect(response.request().postDataJSON()).toEqual({
    decision: "returned", reason, stopped: true, verified: true, cashCents: 0, cardCents: 500, terminalConfirmed: true,
    terminalReturns: [{ paymentId: first.id, amountCents: 500, terminalConfirmed: true, terminalReference }],
  });
  expect(response.request().headers()["idempotency-key"]).toMatch(/\S/);
  expect(response.status(), await response.text()).toBe(200);
  expect((await response.json()).data.resolutionId).toMatch(/\S/);
  await expect(dialog).toHaveCount(0);
  await expect(review).toHaveCount(0);
  expect(await get(pending)).toEqual([]);
  expect(await get("/orders/" + sale.id)).toMatchObject({ status: "partially_refunded", total: 10, refundedAmount: 5 });
  expect(await get("/orders?kind=return")).toMatchObject([{
    refundOfOrderId: sale.id, originalReceiptNumber: sale.receiptNumber, cashSessionId: sale.cashSessionId,
    status: "completed", total: -5, items: [{ refundOfOrderItemId: sale.items[0].id, quantity: -1, lineTotal: -5 }],
    payments: [{ method: "card", amount: -5, terminalReference }],
  }]);

  const remaining = await request.post(base + "/orders/refunds/quote", { headers, data: {
    originalOrderId: sale.id, cashSessionId: sale.cashSessionId, mode: "refund", reasonCode: "changed_mind",
    refundMethod: "original", lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }],
  } });
  expect(remaining.status(), await remaining.text()).toBe(200);
  expect((await remaining.json()).data).toMatchObject({
    fullyReturned: true, amountCents: 500,
    cardDestinations: [{ paymentId: second.id, amountCents: 500, terminalReference: second.terminalReference }],
  });
});
