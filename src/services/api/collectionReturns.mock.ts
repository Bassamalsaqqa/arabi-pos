import type { CollectionCorrectionInput, CollectionReturn, CollectionReturnDecision, CollectionReversalInput, CustomerDebt } from "@/types";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";
import { defaultTimeZone, storeDay } from "@/utils/storeTime";
import { pendingReservations } from "./cardRecovery.mock";
import { statementPage } from "./customerStatement.mock";
import { matchesMockRegister } from "./staffAccess";
import { cashSessions, customers, orders } from "./mockData";

interface Claim {
  storeId: string;
  userId?: string;
  registerId: string | null;
  key: string;
  data: CollectionReturn;
  result?: CustomerDebt | "cancelled";
}

const attempts: Claim[] = [];
const active = () => attempts.filter(c => c.storeId === getCurrentStoreId() && !c.result);
export const returnPending = (customerId: string) => active().some(c => c.data.customerId === customerId);
export const drawerPending = (session: string) => active().some(c => c.data.cashSessionId === session);

export function collectionStatement(customerId: string) {
  const storeId = getCurrentStoreId();
  const customer = customers.find(c => c.id === customerId && c.storeId === storeId);
  if (!customer) return;
  const movements = statementPage(customer, "movements");
  const last = movements.rows[0];
  if (!customer.active || !last?.method || last.source !== "collection" || last.balanceAfter !== customer.totalDebt
    || (last.method === "cash" && !cashSessions.some(s => s.storeId === storeId && s.id === last.cashSessionId && s.status === "open"))
    || orders.some(o => o.storeId === storeId && o.customerId === customerId && o.refundOfOrderId && o.createdAt >= last.createdAt)) {
    return { customer, movements, latest: undefined };
  }
  return { customer, movements, latest: last };
}

// Re-read the head on every new posting, including completion of a previously reserved return.
export function returnable(customerId: string) {
  return collectionStatement(customerId)?.latest;
}

function supervisor() {
  const user = getCurrentUser();
  const store = getCurrentStore();
  if (store && user?.active && user.tenantId === store.tenantId && (user.storeIds ?? [user.storeId]).includes(store.id)
    && (user.role === "manager" || user.role === "owner")) return user;
}

// The demo derives drawer events from the original payment rows.
export function correctable(original: CustomerDebt, asOf = new Date()) {
  const store = getCurrentStore();
  const at = Date.parse(original.createdAt);
  if (!store || !supervisor() || original.storeId !== store.id || original.type !== "payment" || original.reversalOfId ||
    !original.referenceNumber || original.orderId || !original.createdByUserId || original.currency !== store.currency || original.terminalReference ||
    !Number.isFinite(at) || at > asOf.getTime() || !Number.isFinite(original.amount) || original.amount <= 0 ||
    pendingReservations().some(r => r.customerId === original.customerId)) return false;
  const sessions = cashSessions.filter(s => s.storeId === store.id);
  const open = sessions.filter(s => s.status === "open");
  if (open.length > 1 || sessions.some(s => (s.status === "closed") !== !!s.closedAt)) return false;
  if (original.method === "cash") return open.length === 1 && open[0].id === original.cashSessionId && Date.parse(open[0].openedAt) <= at;
  const zone = store.settings?.localization.timezone ?? defaultTimeZone;
  return original.method === "transfer" && !original.cashSessionId && original.branchTimezone === zone &&
    original.effectiveDate === storeDay(zone, asOf) && storeDay(zone, original.createdAt) === original.effectiveDate &&
    sessions.every(s => !s.closedAt || Math.floor(Date.parse(s.closedAt) / 1000) < Math.floor(at / 1000));
}

export function collectionReturns(entry: (id: string, data: CustomerDebtEntry) => CustomerDebt) {
  const corrections = new Map<string, { fingerprint: string; movement: CustomerDebt }>();
  const command = (key: string) => JSON.stringify([getCurrentStoreId(), key]);

  function record(claim: Claim, input: { terminalConfirmed?: boolean; terminalReference?: string }) {
    const { data } = claim;
    const original = returnable(data.customerId);
    if (!original || original.id !== data.movementId || (data.method === "card" && !input.terminalConfirmed)) throw new Error("return/pending");
    const result = entry(data.customerId, { type: "charge", amount: data.amount, source: "collection_reversal",
      method: data.method, reversalOfId: original.id, originalReference: original.referenceNumber, note: data.reason,
      cashSessionId: original.cashSessionId, terminalReference: input.terminalReference });
    claim.result = result;
    return ok({ ...result });
  }

  return {
    correct(id: string, movement: string, input: CollectionCorrectionInput, key: string) {
      key = key.trim();
      const actor = supervisor();
      if (!actor) throw new Error("Access denied");
      const reason = input.reason.trim();
      if (!key || key.length > 100 || !reason || reason.length > 500 || input.confirmedUnreceived !== true ||
        Object.keys(input).some(field => !["confirmedUnreceived", "expectedRegisterId", "reason"].includes(field)) ||
        !matchesMockRegister(input.expectedRegisterId)) throw new Error("collection/ineligible");
      const fingerprint = JSON.stringify([actor.id, input.expectedRegisterId, id, movement, reason]);
      const prior = corrections.get(command(key));
      if (prior) {
        if (prior.fingerprint !== fingerprint) throw new Error("collection/ineligible");
        return ok({ ...prior.movement });
      }
      if (returnPending(id) || attempts.some(c => c.storeId === getCurrentStoreId() && c.key === key)) throw new Error("return/pending");
      if (pendingReservations().some(r => r.customerId === id)) throw new Error("card-return/pending");
      const original = returnable(id);
      if (!original || original.id !== movement || !correctable(original)) throw new Error("collection/ineligible");
      const result = entry(id, { type: "charge", source: "collection_correction", reversalOfId: original.id,
        method: original.method, amount: original.amount, cashSessionId: original.cashSessionId, currency: original.currency,
        originalReference: original.referenceNumber, note: reason });
      corrections.set(command(key), { fingerprint, movement: { ...result } });
      return ok({ ...result });
    },
    reserveReturn(id: string, movement: string, input: { reason: string; expectedRegisterId: string | null }, key: string) {
      const storeId = getCurrentStoreId();
      const user = getCurrentUser();
      if (corrections.has(command(key))) throw new Error("return/pending");
      const prior = attempts.find(c => c.storeId === storeId && c.key === key);
      if (prior) {
        if (prior.result || prior.data.movementId !== movement || prior.data.customerId !== id || prior.userId !== user?.id
          || prior.registerId !== input.expectedRegisterId || prior.data.reason !== input.reason) throw new Error("return/pending");
        return ok({ ...prior.data });
      }
      const original = returnable(id);
      if (!original?.method || original.id !== movement || !input.reason.trim() || returnPending(id)) throw new Error("return/pending");
      const data: CollectionReturn = {
        id: uid("return"), customerId: id, customer: original.customerName, number: original.referenceNumber ?? original.id, movementId: movement,
        reason: input.reason, method: original.method, amount: original.amount, operator: user?.name ?? "", reservedAt: new Date().toISOString(),
        balanceBefore: original.balanceAfter!, cashSessionId: original.cashSessionId, currency: getCurrentStore()?.currency,
      };
      attempts.push({ storeId, userId: user?.id, registerId: input.expectedRegisterId, key, data });
      return ok({ ...data });
    },
    pendingReturns: () => ok(active().map(c => ({ ...c.data }))),
    async resolveReturn(claimId: string, input: CollectionReturnDecision) {
      const claim = active().find(c => c.data.id === claimId);
      if (!claim || !input.verified || !input.stopped || !input.reason.trim()) throw new Error("return/pending");
      if (input.decision === "returned") await record(claim, input);
      else claim.result = "cancelled";
      return { resolutionId: claimId };
    },
    reverse(id: string, movement: string, input: CollectionReversalInput, key?: string) {
      const claim = attempts.find(c => c.storeId === getCurrentStoreId() && c.data.id === input.claimId);
      if (!claim || claim.userId !== getCurrentUser()?.id || claim.registerId !== input.expectedRegisterId || key !== claim.key
        || !input.fundsReturned || claim.data.movementId !== movement || claim.data.customerId !== id || claim.data.reason !== input.reason
        || claim.result === "cancelled") throw new Error("return/pending");
      return claim.result ? ok({ ...claim.result }) : record(claim, input);
    },
  };
}

type CustomerDebtEntry = Pick<CustomerDebt, "amount" | "type"> & Partial<CustomerDebt>;
