import { afterEach, expect, it, vi } from "vitest";
import type { CreateRefundInput } from "@/services/api/orders";
import { SESSION_KEYS } from "@/services/session";

async function demo() {
  const { ordersApi } = await import("@/services/api/orders");
  const { cashSessionsApi } = await import("@/services/api/cashSessions");
  return { ordersApi, cashSessionsApi };
}

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

it("keeps split proofs tied to the reserved refund and restores the remaining card after reload", async () => {
  const cashierId = "u_ak_owner";
  localStorage.setItem(SESSION_KEYS.user, cashierId);
  const { ordersApi, cashSessionsApi } = await demo();
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: cashierId });
  const { orders } = await import("@/services/api/mockData");
  const sale = { ...orders[0], id: "split", cashSessionId: session.id, total: 3, subtotal: 3,
    items: [{ ...orders[0].items[0], unitPrice: 1, quantity: 3, lineTotal: 3 }],
    payments: ["b", "a"].map(id => ({ id, method: "card" as const, amount: id === "a" ? 1 : 2 })) };
  orders.unshift(sale);
  const input: CreateRefundInput = { cashierId, cashSessionId: session.id, originalOrderId: sale.id,
    lines: [{ orderItemId: sale.items[0].id, quantity: 2, disposition: "restock" }],
    mode: "refund", reasonCode: "changed_mind", refundMethod: "original", expectedRegisterId: null };
  const quote = await ordersApi.quoteRefund(input);
  const body = { ...input, quoteId: quote.quoteId };
  const claim = await ordersApi.reserveCardReturn(sale.id, "refund", body, "first", "approval-secret");
  expect(claim.cardDestinations).toMatchObject([{ paymentId: "a", amountCents: 100 }, { paymentId: "b", amountCents: 100 }]);
  expect(await ordersApi.reserveCardReturn(sale.id, "refund", body, "first")).toMatchObject({ id: claim.id, replayed: true });
  const terminalReturns = claim.cardDestinations!.map(({ paymentId, amountCents }) => ({ paymentId, amountCents, terminalConfirmed: true as const }));
  const post = { ...body, terminalConfirmed: true, terminalReturns, idempotencyKey: "first" };
  expect(() => ordersApi.refund({ ...post, idempotencyKey: "other" })).toThrow();
  expect(() => ordersApi.refund({ ...post, terminalReturns: terminalReturns.slice().reverse() })).toThrow();
  const result = await ordersApi.refund(post);
  expect(result.payments.map(p => p.amount)).toEqual([-1, -1]);
  expect((await ordersApi.refund(post)).id).toBe(result.id);
  expect(await cashSessionsApi.pendingCardReturns()).toEqual([]);

  const last = { ...input, lines: [{ ...input.lines[0], quantity: 1 }] };
  const finalQuote = await ordersApi.quoteRefund(last);
  const reservation = await ordersApi.reserveCardReturn(sale.id, "refund",
    { ...last, quoteId: finalQuote.quoteId, approvalToken: "approval-secret" }, "last");
  expect(reservation.cardDestinations).toMatchObject([{ paymentId: "b", amountCents: 100 }]);
  expect(JSON.stringify(localStorage)).not.toContain("approval-secret");

  vi.resetModules();
  const next = await demo();
  expect((await next.cashSessionsApi.current())?.id).toBe(session.id);
  localStorage.setItem(SESSION_KEYS.store, "s_ak_market");
  expect(await next.cashSessionsApi.pendingCardReturns()).toEqual([]);
  localStorage.setItem(SESSION_KEYS.store, "store_1");
  localStorage.setItem(SESSION_KEYS.user, "u_ak_csh");
  await expect(next.cashSessionsApi.pendingCardReturns()).rejects.toThrow("Access denied");
  localStorage.setItem(SESSION_KEYS.user, "u_ak_mgr");
  expect(await next.cashSessionsApi.pendingCardReturns()).toEqual([reservation]);
  expect(() => next.cashSessionsApi.close(session.id, { closingAmount: 0, review: "pending" })).toThrow("card-return/pending");
  const review = { decision: "returned", verified: true, stopped: true, reason: "Terminal checked",
    cardCents: 100, cashCents: 0, terminalConfirmed: true } as const;
  await expect(next.cashSessionsApi.resolveCardReturn(reservation.id, review)).rejects.toThrow();
  await next.cashSessionsApi.resolveCardReturn(reservation.id, { ...review,
    terminalReturns: [{ paymentId: "b", amountCents: 100, terminalConfirmed: true as const }] });
  expect((await next.ordersApi.getById(sale.id))?.status).toBe("refunded");
  expect(await next.cashSessionsApi.pendingCardReturns()).toEqual([]);
});

it("retires a cancelled void key and keeps the receipt eligible for a new reservation", async () => {
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  const { ordersApi, cashSessionsApi } = await demo();
  const { orders } = await import("@/services/api/mockData");
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: "u_ak_owner" });
  const sale = orders.find(o => o.id === "o_ak_2")!;
  sale.cashSessionId = session.id;
  const body = { reason: "Correction", expectedRegisterId: null };
  const claim = await ordersApi.reserveCardReturn(sale.id, "void", body, "one");
  const check = () => ordersApi.checkCardReturn(claim, body, "one");
  expect(await check()).toMatchObject({ id: claim.id, operatorId: "u_ak_owner", storeId: sale.storeId });
  await expect(ordersApi.checkCardReturn(claim, body, "other")).rejects.toThrow();
  await expect(ordersApi.checkCardReturn({ ...claim, id: "another" }, body, "one")).rejects.toThrow();
  localStorage.setItem(SESSION_KEYS.user, "u_ak_mgr");
  await expect(check()).rejects.toThrow();
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  await cashSessionsApi.resolveCardReturn(claim.id, { decision: "cancelled", verified: true, stopped: true,
    reason: "Nothing returned", cardCents: 0, cashCents: 0 });
  await expect(check()).rejects.toThrow();
  expect(await cashSessionsApi.pendingCardReturns()).toEqual([]);
  const post = { ...body, orderId: sale.id, terminalConfirmed: true, idempotencyKey: "one" };
  expect(() => ordersApi.voidCompleted(post)).toThrow();
  await ordersApi.reserveCardReturn(sale.id, "void", body, "two");
  expect((await ordersApi.voidCompleted({ ...post, idempotencyKey: "two" })).status).toBe("voided");
  expect(await cashSessionsApi.pendingCardReturns()).toEqual([]);
});

it("requires each original card and the exact cash amount to recover a mixed void", async () => {
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  const { ordersApi, cashSessionsApi } = await demo();
  const { orders } = await import("@/services/api/mockData");
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: "u_ak_owner" });
  const sale = orders[0];
  sale.cashSessionId = session.id;
  sale.payments = [
    { id: "b", method: "card", amount: 1 }, { id: "cash", method: "cash", amount: sale.total - 3 },
    { id: "a", method: "card", amount: 2 },
  ];
  const preview = await ordersApi.getById(sale.id, true);
  const claim = await ordersApi.reserveCardReturn(sale.id, "void", { reason: "Correction" }, "mixed");
  expect(claim.cardDestinations).toEqual(preview?.cardDestinations);
  const decision = { decision: "returned", verified: true, stopped: true, reason: "Checked", cardCents: 300,
    cashCents: claim.cashCents, terminalConfirmed: true } as const;
  await expect(cashSessionsApi.resolveCardReturn(claim.id, decision)).rejects.toThrow();
  const terminalReturns = claim.cardDestinations!.map(({ paymentId, amountCents }) => ({ paymentId, amountCents, terminalConfirmed: true as const }));
  await expect(cashSessionsApi.resolveCardReturn(claim.id, { ...decision, terminalReturns, cashCents: 0 })).rejects.toThrow();
  await cashSessionsApi.resolveCardReturn(claim.id, { ...decision, terminalReturns });
  expect(sale.status).toBe("voided");
});

it("checks legacy sale movements before offering a card payout and honors explicit no restock", async () => {
  const cashierId = "u_ak_owner";
  localStorage.setItem(SESSION_KEYS.user, cashierId);
  const { ordersApi, cashSessionsApi } = await demo();
  const { orders, products, stockMovements } = await import("@/services/api/mockData");
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: cashierId });
  products.push({ id: "weighed", storeId: "store_1", categoryId: "food", name: "Coffee", nameAr: "قهوة",
    active: true, price: 8, unit: "kg", trackStock: true, stockQty: 4, modifierGroupIds: [] });
  const product = products.find(p => p.id === "weighed")!;
  const sale = await ordersApi.create({
    cashierId, cashSessionId: session.id, items: [{ productId: product.id, name: product.name, unitPrice: 8, quantity: .375, modifiers: [] }],
    payments: [{ method: "card", amount: 3, terminalConfirmed: true }],
  });
  const [item] = orders.find(o => o.id === sale.id)!.items;
  delete item.unit;
  delete item.stockTracked;
  const input: CreateRefundInput = {
    cashierId, cashSessionId: session.id, originalOrderId: sale.id, expectedRegisterId: null,
    lines: [{ orderItemId: item.id, quantity: .125, disposition: "restock" }],
    mode: "refund", reasonCode: "changed_mind", refundMethod: "original",
  };
  const quote = await ordersApi.quoteRefund(input);
  product.unit = "piece";
  expect(() => ordersApi.quoteRefund(input)).toThrow("restock");
  expect(() => ordersApi.getById(sale.id, true)).toThrow("restock");
  await expect(ordersApi.reserveCardReturn(sale.id, "refund", { ...input, quoteId: quote.quoteId }, "first")).rejects.toThrow("restock");
  await expect(ordersApi.reserveCardReturn(sale.id, "void", { reason: "Duplicate" }, "void")).rejects.toThrow("restock");
  expect(await cashSessionsApi.pendingCardReturns()).toEqual([]);
  item.stockTracked = false;
  expect((await ordersApi.quoteRefund(input)).amountCents).toBe(100);
  delete item.stockTracked;
  input.lines[0].disposition = "no_restock";
  const body = { ...input, quoteId: (await ordersApi.quoteRefund(input)).quoteId };
  const claim = await ordersApi.reserveCardReturn(sale.id, "refund", body, "corrected");
  expect(claim.cardCents).toBe(100);
  const post = { ...body, terminalConfirmed: true, idempotencyKey: "corrected" };
  const result = await ordersApi.refund(post);
  expect(result.total).toBe(-1);
  expect((await ordersApi.refund(post)).id).toBe(result.id);
  expect(product.stockQty).toBe(3.625);
  expect(stockMovements.filter(row => row.productId === product.id).map(row => row.reason)).toEqual(["sale"]);
});

it("keeps space for each pending card restock until posting, including repeated product lines", async () => {
  const cashierId = "u_ak_owner";
  localStorage.setItem(SESSION_KEYS.user, cashierId);
  const { ordersApi, cashSessionsApi } = await demo();
  localStorage.setItem(SESSION_KEYS.store, "store_1");
  const { productsApi } = await import("@/services/api/products");
  const { products } = await import("@/services/api/mockData");
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: cashierId });
  products.push({ id: "piece", storeId: "store_1", categoryId: "food", name: "Coffee",
    active: true, price: 5, unit: "piece", trackStock: true, stockQty: 4, modifierGroupIds: [] });
  const product = products.find(p => p.id === "piece")!;
  const line = { productId: product.id, name: product.name, unitPrice: 5, quantity: 1, modifiers: [] };
  const sale = await ordersApi.create({ cashierId, cashSessionId: session.id, items: [line, line],
    payments: [{ method: "card", amount: 10, terminalConfirmed: true }] });
  product.stockQty = 999999998;
  const input: CreateRefundInput = {
    cashierId, cashSessionId: session.id, originalOrderId: sale.id, expectedRegisterId: null,
    lines: sale.items.map(item => ({ orderItemId: item.id, quantity: 1, disposition: "restock" })),
    mode: "refund", reasonCode: "changed_mind", refundMethod: "original",
  };
  expect(() => ordersApi.quoteRefund(input)).toThrow("restock");
  expect(() => ordersApi.getById(sale.id, true)).toThrow("restock");
  input.lines[1].disposition = "damaged";
  const body = { ...input, quoteId: (await ordersApi.quoteRefund(input)).quoteId };
  await ordersApi.reserveCardReturn(sale.id, "refund", body, "reserved");
  expect(() => productsApi.adjustStock(product.id, { delta: 1, reason: "restock" })).toThrow("card-return/pending");
  expect(product.stockQty).toBe(999999998);
  const post = { ...body, idempotencyKey: "reserved", terminalConfirmed: true };
  const result = await ordersApi.refund(post);
  expect((await ordersApi.refund(post)).id).toBe(result.id);
  expect(product.stockQty).toBe(999999999);
});
