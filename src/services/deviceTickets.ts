import { savedMovement } from "./drawerMovement";
import { branchTenders, finishTender, readTender, type TenderPart } from "./savedTender";
import type { TicketIdentity } from "@/types";
import {
  acceptedKey, acceptedSaleKey, assignmentKey, branchTickets, cashReturnKey, closeAcceptedTicket, completionKey, finishHold, holdKey, pendingCheckout, pendingHold,
  CashReviewConflict, deviceStorageKeys, finishReviewedCash, isTicketJournal, pendingKey, readDraft, reviewedCash, reviewKey, ticketScope, terminalKey, uncertainCash,
} from "./ticketStorage";
import { readMoney } from "@/utils/numbers";

export const reviewEvent = "pos:ticket-reviewed";

export function watchDevice(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener(reviewEvent, notify);
  window.addEventListener("pos:payment-access", notify);
  window.addEventListener("focus", notify);
  window.addEventListener("pageshow", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener(reviewEvent, notify);
    window.removeEventListener("pos:payment-access", notify);
    window.removeEventListener("focus", notify);
    window.removeEventListener("pageshow", notify);
  };
}

function candidate(storeId: string, cashierId: string, registerId: string | null) {
  const scope = ticketScope(storeId, cashierId, registerId ?? undefined);
  const keys = [pendingKey(scope), acceptedKey(scope), holdKey(scope), assignmentKey(scope)];
  const original = keys.map(key => localStorage.getItem(key));
  const pending = pendingCheckout(scope, cashierId, registerId);
  const draft = readDraft(original[1]);
  const marker = draft && cashReturnKey(ticketScope(storeId, cashierId), draft.commandId);
  const claim = marker ? localStorage.getItem(marker) : null;
  const cash = draft ? uncertainCash(draft, claim) : undefined;
  const hold = pendingHold(scope);
  const key = pending?.idempotencyKey ?? hold?.idempotencyKey ?? (draft && acceptedSaleKey(scope, draft));
  const sessionId = pending?.cashSessionId ?? draft?.cashSessionId;
  if (!key || (!hold && !sessionId) || (hold && (draft || pending))) throw new Error("Inconsistent device ticket");
  const identity: TicketIdentity = { key, kind: hold ? "hold" : "sale", registerId, cashierId, cashSessionId: sessionId ?? null };
  let lock = localStorage.getItem(reviewKey(scope));
  const ensureCurrent = () => {
    if (keys.some((item, index) => localStorage.getItem(item) !== original[index])) throw new Error("Device ticket changed");
    if (localStorage.getItem(reviewKey(scope)) !== lock || (marker && localStorage.getItem(marker) !== claim)) {
      throw new CashReviewConflict();
    }
    // The device identity can change independently of the ticket during inspection.
    if (draft && acceptedSaleKey(scope, draft) !== key) throw new Error("Device ticket changed");
    if (lock !== null && reviewedCash(scope)?.lock !== lock) throw new CashReviewConflict();
  };
  const beginReview = (cashChecked = false) => {
    ensureCurrent();
    if (cash && !cashChecked) throw new CashReviewConflict();
    if (localStorage.getItem(terminalKey(scope))) throw new Error("Payment in progress");
    if (draft && !pending && (lock === null || (cash && reviewedCash(scope)?.needsCashBinding))) {
      // One write binds the lock to the reviewed edit and exact claim, including absence.
      const snapshot = JSON.stringify({ key, commandId: draft.commandId, claim, cash });
      localStorage.setItem(reviewKey(scope), snapshot);
      lock = snapshot;
      window.dispatchEvent(new Event("pos:payment-access"));
      ensureCurrent();
    }
  };
  return {
    identity, ensureCurrent, beginReview,
    ...(cash && { uncertainCash: cash }),
    // Incomplete edits and legacy approvals need verification, never an inferred observed amount.
    ...(!pending && draft && { saleNotes: {
      pendingRemoval: draft.pendingRemoval,
      uncertainCash: claim !== null || !!cash
        || (!!draft.cashText && readMoney(draft.cashText) === null),
      uncertainCard: !!draft.terminal?.terminalConfirmed,
    } }),
    tenders(): TenderPart[] {
      ensureCurrent();
      if (pending) return pending.payments;
      if (!draft) return [];
      const amount = readMoney(draft.cashText);
      return amount ? [...draft.payments, { method: "cash", amount }] : draft.payments;
    },
    finish(resolutionId: string, cashChecked = false) {
      if (!resolutionId) throw new Error("Review missing");
      ensureCurrent();
      // Make an old tab's matching draft ineligible before clearing only the reviewed records.
      if (hold) finishHold(scope, key);
      else if (draft && !pending) {
        if (lock === null || cash) beginReview(cashChecked);
        if (!lock || !finishReviewedCash(scope, key, lock, cashChecked)) throw new CashReviewConflict();
      } else {
        localStorage.setItem(completionKey(scope), key);
        if (draft) closeAcceptedTicket(scope, draft);
      }
      keys.forEach((item, index) => {
        if (item !== acceptedKey(scope) && original[index] && localStorage.getItem(item) === original[index]) localStorage.removeItem(item);
      });
      window.dispatchEvent(new Event(reviewEvent));
    },
  };
}

export type DeviceTicket = ReturnType<typeof candidate>;

/** Read only when a supervisor explicitly opens this store's device review. */
export function deviceTickets(storeId: string) {
  const prefix = branchTickets(storeId);
  const scopes = new Set<string>();
  for (const name of deviceStorageKeys()) {
    if (name.startsWith(prefix) && isTicketJournal(name)) scopes.add(name.slice(prefix.length, name.lastIndexOf(".")));
  }
  const payments: DeviceTicket[] = branchTenders(storeId).map(({ scope, record }) => {
    const ensureCurrent = () => {
      if (JSON.stringify(readTender(scope)) !== JSON.stringify(record)) throw new Error("Payment changed");
    };
    return {
      identity: record.identity, ensureCurrent, beginReview: ensureCurrent,
      tenders() { ensureCurrent(); return record.parts; },
      finish(id: string) {
        if (!id) throw new Error("Review missing");
        ensureCurrent();
        finishTender(scope, record.identity.key);
      },
    };
  });
  const movement = savedMovement(storeId);
  if (movement) payments.unshift(movement);
  return payments.concat(Array.from(scopes).filter(scope => {
    const full = prefix + scope;
    return localStorage.getItem(reviewKey(full)) === null || reviewedCash(full) !== null;
  }).map(scope => {
    const [cashier, counter] = scope.split(".");
    return candidate(storeId, cashier, counter === "counter" ? null : counter);
  }));
}
