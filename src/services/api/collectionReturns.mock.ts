import type { CollectionReturn, CollectionReturnDecision, CollectionReversalInput, CustomerDebt } from "@/types";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";
import { cashSessions, customerDebts, customers, orders } from "./mockData";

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

export function returnable(customerId: string) {
  const storeId = getCurrentStoreId();
  const customer = customers.find(c => c.id === customerId && c.storeId === storeId && c.active);
  const last = customerDebts.find(d => d.customerId === customerId && d.storeId === storeId);
  if (!customer || !last?.method || last.source !== "collection" || last.balanceAfter !== customer.totalDebt
    || (last.method === "cash" && !cashSessions.some(s => s.storeId === storeId && s.id === last.cashSessionId && s.status === "open"))
    || orders.some(o => o.storeId === storeId && o.customerId === customerId && o.refundOfOrderId && o.createdAt >= last.createdAt)) return;
  return last;
}

export function collectionReturns(entry: (id: string, data: CustomerDebtEntry) => CustomerDebt) {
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
    reserveReturn(id: string, movement: string, input: { reason: string; expectedRegisterId: string | null }, key: string) {
      const storeId = getCurrentStoreId();
      const user = getCurrentUser();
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
