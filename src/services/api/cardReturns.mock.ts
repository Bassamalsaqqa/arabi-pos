import type { Order } from "@/types";
import type { CardReturnClaim, CardReturnDecision } from "@/types/cardReturns";
import { cents } from "@/features/pos/utils/cart";
import { cloneApiState } from "@/utils/runtime";
import { returnDestinations } from "@/utils/cardReturns";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";
import { authApi } from "./auth";
import { cashSessions, customers, orders } from "./mockData";
import { allocateCards, type MockQuote } from "./cardAllocation.mock";
import { pendingReservations, releaseReservation, saveReservation, type Reservation } from "./cardRecovery.mock";
import { returnPending } from "./collectionReturns.mock";
import { returnStock } from "./stock.mock";
import { receiptOrder } from "./costs.mock";
import { mockQuote, outstandingDebt } from "./refunds.mock";
import type { CreateRefundInput, VoidOrderInput } from "./orders";

type Command = Reservation["command"];
type Proof = Pick<Command, "terminalConfirmed" | "terminalReference" | "terminalReturns">;
const completed = new Map<string, { reservation: Reservation; proof?: string; result?: Order }>();
const receiptKey = (key: string) => JSON.stringify([getCurrentStoreId(), key]);
export const cardReturnPending = (session: string) => pendingReservations().some(r => r.claim.cashSessionId === session);

function conflict(): never {
  throw new Error("card-return/pending");
}

function operator(supervisor = false) {
  const user = getCurrentUser();
  const branch = getCurrentStoreId();
  const role = user?.rolesByStore?.[branch] ?? user?.role;
  if (!user?.active || !(user.storeIds ?? [user.storeId]).includes(branch) ||
    (supervisor && role !== "owner" && role !== "manager")) throw new Error("Access denied");
  return user;
}

export async function pendingCardReturns() {
  operator(true);
  return ok(pendingReservations().map(r => cloneApiState(r.claim)));
}

// Whitelist the command fields. Approval credentials and terminal evidence never enter the pending snapshot.
function command(orderId: string, kind: CardReturnClaim["kind"], body: object, cashierId: string): Command {
  const input = body as CreateRefundInput & VoidOrderInput;
  const { reason, expectedRegisterId = null } = input;
  if (kind === "void") {
    if (!reason?.trim() || (input.orderId && input.orderId !== orderId)) conflict();
    return { orderId, reason, expectedRegisterId };
  }
  const { originalOrderId, cashSessionId, lines, refundMethod, quoteId, customerId, note, reasonCode, mode, exchangeOrderId } = input;
  if (kind !== "refund" || originalOrderId !== orderId || !quoteId) conflict();
  return { originalOrderId, cashSessionId, cashierId, refundMethod, quoteId, customerId, note, reasonCode, mode,
    exchangeOrderId, reason, expectedRegisterId,
    lines: lines.map(({ orderItemId, quantity, disposition }) => ({ orderItemId, quantity, disposition })) };
}

function ensureClear(orderId: string, input: Command) {
  const ids = [orderId];
  if ("originalOrderId" in input && input.exchangeOrderId) ids.push(input.exchangeOrderId);
  const sale = orders.find(o => o.storeId === getCurrentStoreId() && o.id === orderId);
  const customerId = sale?.customerId ?? ("originalOrderId" in input ? input.customerId : undefined);
  for (const r of pendingReservations()) {
    if ((customerId && customerId === r.customerId) || ids.includes(r.claim.orderId) || ("originalOrderId" in r.command && r.command.exchangeOrderId &&
      ids.includes(r.command.exchangeOrderId))) conflict();
  }
}

function voidContext(sale: Order) {
  if (orders.some(x => x.storeId === sale.storeId && x.exchangeOrderId === sale.id)) throw new Error("Cannot void an exchange replacement");
  if (sale.refundOfOrderId) throw new Error("cannot void a refund order");
  if (sale.status !== "completed" || sale.refundedAmount ||
    orders.some(x => x.storeId === sale.storeId && x.refundOfOrderId === sale.id)) throw new Error("cannot void a refunded order");
  const customer = customers.find(row => row.id === sale.customerId && row.storeId === sale.storeId);
  const sum = (method: string) => sale.payments.reduce((n, p) => n + (p.method === method ? cents(p.amount) : 0), 0);
  const debt = sum("debt");
  const credit = sum("store_credit");
  if ((debt || credit) && !customer) throw new Error("Check customer balance");
  if (debt && customer && returnPending(customer.id)) throw new Error("return/pending");
  if (debt && outstandingDebt(sale, customer) < debt) throw new Error("Part of the debt was collected. Use a refund.");
  returnStock(sale);
  return { customer, debt, credit };
}

function prepare(input: Command) {
  const refund = "originalOrderId" in input;
  const orderId = refund ? input.originalOrderId : input.orderId;
  const sale = orders.find(o => o.id === orderId && o.storeId === getCurrentStoreId());
  if (!sale) throw new Error("order not found");
  const quote = refund ? mockQuote(input) : undefined;
  if (refund && input.quoteId && quote?.quoteId !== input.quoteId) throw new Error("Return changed");
  const payments = quote?.payments ?? sale.payments.map(p => ({ method: p.method, amountCents: cents(p.amount) }));
  const total = (method: string) => payments.reduce((n, p) => n + (p.method === method ? p.amountCents : 0), 0);
  const payout = { payments, cardCents: total("card"), cashCents: total("cash"),
    cardDestinations: quote ? quote.cardDestinations : allocateCards(sale) };
  return { sale, quote, payout, reversal: refund ? undefined : voidContext(sale) };
}

function checkCommand(r: Reservation, input: Command) {
  if (operator().id !== r.userId || JSON.stringify(r.command) !== JSON.stringify(input)) conflict();
}

export async function reserveCardReturn(orderId: string, kind: CardReturnClaim["kind"], body: object,
  key: string, _approvalToken?: string): Promise<CardReturnClaim> {
  const user = operator();
  if (!key.trim() || completed.has(receiptKey(key)) || "terminalConfirmed" in body ||
    "terminalReference" in body || "terminalReturns" in body) conflict();
  const input = command(orderId, kind, body, user.id);
  const prior = pendingReservations().find(r => r.key === key);
  if (prior) {
    checkCommand(prior, input);
    const sale = orders.find(row => row.storeId === prior.storeId && row.id === orderId);
    if (!sale) conflict();
    try { returnStock(sale, "lines" in input ? input.lines : undefined); }
    catch { conflict(); }
    return ok({ ...cloneApiState(prior.claim), replayed: true });
  }
  ensureClear(orderId, input);
  const { sale, payout, quote } = prepare(input);
  const cashSessionId = "originalOrderId" in input ? input.cashSessionId : sale.cashSessionId;
  if (!cashSessionId || !cashSessions.some(s => s.id === cashSessionId && s.storeId === sale.storeId && s.status === "open")) conflict();
  const claim: CardReturnClaim = {
    id: uid("return"), kind, orderId, number: sale.receiptNumber, cashSessionId,
    operator: user.name, registerId: input.expectedRegisterId ?? null, reservedAt: new Date().toISOString(),
    currency: sale.seller?.currency ?? getCurrentStore()!.currency, reason: input.reason,
    reasonCode: "originalOrderId" in input ? input.reasonCode : undefined, ...payout,
  };
  if (!returnDestinations(claim) || (kind === "void" &&
    payout.payments.reduce((sum, p) => sum + p.amountCents, 0) !== cents(sale.total))) conflict();
  saveReservation({ storeId: sale.storeId, userId: user.id, customerId: quote?.customerId ?? sale.customerId, key, command: input, claim });
  return ok(cloneApiState(claim));
}

export async function checkCardReturn(claim: CardReturnClaim, body: object, key: string, _approvalToken?: string, signal?: AbortSignal) {
  const session = await authApi.current();
  signal?.throwIfAborted();
  const current = pendingReservations().find(row => row.key === key && row.claim.id === claim.id);
  if (!current || current.claim.orderId !== claim.orderId || current.claim.kind !== claim.kind
    || (session?.register?.id ?? null) !== current.claim.registerId || "terminalConfirmed" in body ||
    "terminalReference" in body || "terminalReturns" in body) conflict();
  const input = command(claim.orderId, claim.kind, body, operator().id);
  checkCommand(current, input);
  const { sale, payout } = prepare(input);
  const { payments, cardCents, cashCents, cardDestinations, cashSessionId } = current.claim;
  const drawer = "originalOrderId" in input ? input.cashSessionId : sale.cashSessionId;
  if (drawer !== cashSessionId || !cashSessions.some(s => s.id === drawer && s.storeId === current.storeId && s.status === "open")
    || JSON.stringify(payout) !== JSON.stringify({ payments, cardCents, cashCents, cardDestinations })) conflict();
  return { ...cloneApiState(current.claim), replayed: true, operatorId: current.userId, storeId: current.storeId };
}

function proofKey(proof: Proof) {
  return JSON.stringify([proof.terminalConfirmed, proof.terminalReference, proof.terminalReturns?.map(p =>
    [p.paymentId, p.amountCents, p.terminalConfirmed, p.terminalReference])]);
}

function verify({ cardCents, cardDestinations: cards }: ReturnType<typeof prepare>["payout"], proof: Proof) {
  const valid = (ref?: string) => ref == null || (typeof ref === "string" && ref.length <= 80);
  if (cardCents && proof.terminalConfirmed !== true) throw new Error("Check card terminal");
  if ((proof.terminalReturns != null && !Array.isArray(proof.terminalReturns)) || !valid(proof.terminalReference) ||
    (!cardCents && (proof.terminalConfirmed || proof.terminalReference != null)) ||
    (cards && proof.terminalReference != null) || (proof.terminalReturns?.length ?? 0) !== (cards?.length ?? 0)) conflict();
  cards?.forEach(({ paymentId, amountCents }, i) => {
    const row = proof.terminalReturns?.[i];
    if (!row || row.paymentId !== paymentId || row.amountCents !== amountCents ||
      row.terminalConfirmed !== true || !valid(row.terminalReference)) conflict();
  });
}

export function cardReturnCommands(record: {
  refund(input: CreateRefundInput, quote: MockQuote, original: Order): Order;
  voidCompleted(input: VoidOrderInput, o: Order, context: ReturnType<typeof voidContext>): Order;
}) {
  function post(input: Command, recovery?: Reservation) {
    const refund = "originalOrderId" in input;
    const orderId = refund ? input.originalOrderId : input.orderId;
    const key = input.idempotencyKey;
    const prior = key ? completed.get(receiptKey(key)) : undefined;
    const r = prior?.reservation ?? pendingReservations().find(row => row.key === key);
    if (r) {
      if (recovery !== r) checkCommand(r, command(orderId, refund ? "refund" : "void", input, r.userId));
      if (prior) {
        if (!prior.result || prior.proof !== proofKey(input)) conflict();
        return cloneApiState(prior.result);
      }
    } else {
      ensureClear(orderId, input);
      if (!refund) {
        const priorVoid = orders.find(o => o.storeId === getCurrentStoreId() && o.id === orderId && o.status === "voided");
        if (priorVoid && !priorVoid.payments.some(p => p.method === "card")) return { ...priorVoid };
      }
    }

    const { sale, quote, payout, reversal } = prepare(input);
    if (r) {
      const { payments, cashCents, cardCents, cardDestinations, cashSessionId } = r.claim;
      if (!cashSessions.some(s => s.id === cashSessionId && s.storeId === r.storeId && s.status === "open") ||
        JSON.stringify(payout) !== JSON.stringify({ payments, cardCents, cashCents, cardDestinations })) conflict();
    } else if (payout.cardCents && (key || payout.cardDestinations)) conflict(); // Legacy keyless single-card demos.
    verify(payout, input);
    const result = refund
      ? record.refund(r ? { ...input, cashierId: getCurrentUser()!.id } : input, quote!, sale)
      : record.voidCompleted(input, sale, reversal!);
    if (r) {
      completed.set(receiptKey(r.key), { reservation: r, proof: proofKey(input), result: cloneApiState(result) });
      releaseReservation(r);
    }
    return result;
  }

  async function resolveCardReturn(claimId: string, input: CardReturnDecision) {
    operator(true);
    const r = pendingReservations().find(row => row.claim.id === claimId);
    if (!r || input.stopped !== true || input.verified !== true || !input.reason.trim() || input.reason.length > 500) conflict();
    if (input.decision === "cancelled") {
      if (input.cardCents !== 0 || input.cashCents !== 0 || "terminalConfirmed" in input ||
        "terminalReference" in input || "terminalReturns" in input) conflict();
      completed.set(receiptKey(r.key), { reservation: r });
      releaseReservation(r);
    } else {
      if (input.decision !== "returned" || input.cardCents !== r.claim.cardCents ||
        input.cashCents !== r.claim.cashCents || input.terminalConfirmed !== true) conflict();
      const { terminalConfirmed, terminalReturns, terminalReference } = input;
      post({ ...r.command, idempotencyKey: r.key, terminalConfirmed, terminalReturns, terminalReference }, r);
    }
    return ok({ resolutionId: uid("review") });
  }

  return {
    refund: (input: CreateRefundInput) => ok(receiptOrder(post(input))),
    voidCompleted: (input: VoidOrderInput) => ok(receiptOrder(post(input))),
    resolveCardReturn,
  };
}
