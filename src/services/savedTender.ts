import type { PendingPayment } from "@/features/pos/types";
import type { CustomerPaymentInput, SettlementOperation, TicketIdentity } from "@/types";
import { createClientId } from "@/utils/runtime";
import { branchTickets, savedTenderKey, ticketScope } from "./ticketStorage";

export type TenderPart = Omit<PendingPayment, "method"> & { method: PendingPayment["method"] | "transfer" };

export type TenderDraft = {
  kind: "collection" | "reversal" | "refund" | "void";
  subjectId: string;
  cashSessionId: string | null;
  number?: string;
  parts: TenderPart[];
  path: string;
  body: object;
};
export interface SavedTender {
  identity: TicketIdentity;
  operation: SettlementOperation;
  parts: TenderPart[];
  number?: string;
  submitted: boolean;
}

// The retry must send the submitted command verbatim. A partial tender or a mismatch
// between the drawer record and its command needs review, never a reconstructed payment.
export function savedCashCollection({ identity, operation, parts, submitted }: SavedTender): CustomerPaymentInput | undefined {
  const body = operation.body as CustomerPaymentInput;
  if (submitted !== true || identity.kind !== "collection" || !identity.subjectId || !identity.cashSessionId
    || !identity.key || operation.idempotencyKey !== identity.key || operation.path !== "customers/" + identity.subjectId + "/payments"
    || parts.length !== 1 || parts[0].method !== "cash" || body.method !== "cash"
    || !Number.isFinite(body.amount) || body.amount <= 0 || body.amount !== parts[0].amount
    || body.cashSessionId !== identity.cashSessionId || body.expectedRegisterId !== identity.registerId
    || (body.note !== undefined && typeof body.note !== "string")
    || Object.keys(body).some(key => !["amount", "method", "cashSessionId", "expectedRegisterId", "note"].includes(key))) return;
  return body;
}

export function readTender(scope: string, raw = tenderSnapshot(scope)): SavedTender | null {
  if (!raw) return null;
  const data: SavedTender = JSON.parse(raw);
  const { identity, operation, parts } = data;
  const suffix = "." + identity.cashierId + "." + (identity.registerId || "counter");
  if (!scope.endsWith(suffix) || !identity.subjectId || !identity.key || operation.idempotencyKey !== identity.key
    || !["refund", "void", "collection", "reversal"].includes(identity.kind)
    || !Array.isArray(parts) || !parts.length || parts.some(p => !Number.isFinite(p.amount) || p.amount < 0)
    || !operation.body || !operation.path) throw new Error("Invalid tender record");
  return data;
}

export function tenderSnapshot(scope: string) {
  const key = savedTenderKey(scope);
  return key ? localStorage.getItem(key) : null;
}

export function branchTenders(storeId: string) {
  const keys = Object.keys(localStorage).filter(k => k.startsWith(branchTickets(storeId)) && k.endsWith(".tender"));
  return keys.map(key => {
    const scope = key.split(".").slice(0, -2).join(".");
    const record = readTender(scope, localStorage.getItem(key));
    if (!record || scope + "." + record.identity.subjectId + ".tender" !== key) throw new Error("Tender changed");
    return { scope, record };
  });
}

export function finishTender(scope: string, key: string) {
  if (readTender(scope)?.identity.key !== key) return;
  localStorage.removeItem(savedTenderKey(scope)!);
  window.dispatchEvent(new Event("pos:payment-access"));
}

// The dialog owns the only copy it may update. A completed or reconciled record
// cannot be recreated by a stale tab. Never persist an approval token or PIN.
export function tenderWriter(storeId: string, cashierId: string, register?: string) {
  const scope = ticketScope(storeId, cashierId, register);
  let key = createClientId();
  let prior: string | null = null;
  const ensureCurrent = () => {
    if (tenderSnapshot(scope) !== prior) throw new Error("Check the original tender");
  };
  return {
    scope, get key() { return key; }, ensureCurrent,
    occupied(subjectId: string) {
      return Object.keys(localStorage).some(name => name.startsWith(branchTickets(storeId)) && name.endsWith(".tender")
        && (name.startsWith(scope + ".") || name.endsWith("." + subjectId + ".tender")));
    },
    save(draft: TenderDraft, submitted = false) {
      ensureCurrent();
      const { kind, subjectId, cashSessionId, number, parts, path, body } = draft;
      const operation = { path, body, idempotencyKey: key };
      const identity = { kind, key, cashierId, registerId: register ?? null, cashSessionId, subjectId };
      const record: SavedTender = { operation, identity, parts, number, submitted };
      const next = JSON.stringify(record);
      const previous = readTender(scope, prior);
      if (previous?.submitted && prior !== next) throw new Error("Payment already submitted");
      if (previous && (JSON.stringify(previous.identity) !== JSON.stringify(identity)
        || JSON.stringify(previous.parts.map(p => [p.method,p.amount])) !== JSON.stringify(parts.map(p => [p.method,p.amount])))) {
        throw new Error("Recorded money changed");
      }
      if (!prior && this.occupied(subjectId)) throw new Error("Tender already recorded");
      localStorage.setItem(scope + "." + subjectId + ".tender", next);
      prior = next;
      ensureCurrent();
      window.dispatchEvent(new Event("pos:payment-access"));
      return key;
    },
    rejectReversal() {
      if (!prior || tenderSnapshot(scope) !== prior) return;
      const record = readTender(scope, prior);
      if (!record?.submitted || !["refund", "void"].includes(record.identity.kind)
        || record.parts.some(p => p.terminalConfirmed)) return;
      finishTender(scope, key);
      prior = null;
      key = createClientId();
    },
    finish() { finishTender(scope, key); },
  };
}
