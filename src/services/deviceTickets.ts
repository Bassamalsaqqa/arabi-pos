import { savedMovement } from "./drawerMovement";
import { branchTenders, finishTender, readTender, type TenderPart } from "./savedTender";
import type { TicketIdentity } from "@/types";
import {
  acceptedKey, acceptedSaleKey, assignmentKey, branchTickets, cashReturnKey, closeAcceptedTicket, completionKey, finishHold, holdKey, pendingCheckout, pendingHold,
  deviceStorageKeys, isTicketJournal, pendingKey, readDraft, reviewedCash, reviewKey, ticketScope, terminalKey,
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
  // A different return claim invalidates this review even for the same amount.
  if (draft) {
    const marker = cashReturnKey(ticketScope(storeId, cashierId), draft.commandId);
    keys.push(marker);
    original.push(localStorage.getItem(marker));
  }
  const hold = pendingHold(scope);
  const key = pending?.idempotencyKey ?? hold?.idempotencyKey ?? (draft && acceptedSaleKey(scope, draft));
  const sessionId = pending?.cashSessionId ?? draft?.cashSessionId;
  if (!key || (!hold && !sessionId) || (hold && (draft || pending))) throw new Error("Inconsistent device ticket");
  const identity: TicketIdentity = { key, kind: hold ? "hold" : "sale", registerId, cashierId, cashSessionId: sessionId ?? null };
  let locked = localStorage.getItem(reviewKey(scope)) !== null;
  const ensureCurrent = () => {
    if (keys.some((item, index) => localStorage.getItem(item) !== original[index])) throw new Error("Device ticket changed");
    const review = localStorage.getItem(reviewKey(scope));
    if ((locked || review !== null) && review !== key) throw new Error("Device review changed");
    // The device identity can change independently of the ticket during inspection.
    if (draft && acceptedSaleKey(scope, draft) !== key) throw new Error("Device ticket changed");
  };
  return {
    identity, ensureCurrent,
    // An accepted tender has no immutable pending checkout yet. Fence edits before
    // sending the decision so a lost response cannot turn returned money into a new sale.
    beginReview() {
      ensureCurrent();
      if (localStorage.getItem(terminalKey(scope))) throw new Error("Payment in progress");
      if (draft && !pending) {
        localStorage.setItem(reviewKey(scope), key);
        locked = true;
        window.dispatchEvent(new Event("pos:payment-access"));
        ensureCurrent();
      }
    },
    tenders(): TenderPart[] {
      ensureCurrent();
      if (pending) return pending.payments;
      if (!draft) return [];
      const amount = readMoney(draft.cashText);
      return amount ? [...draft.payments, { method: "cash", amount }] : draft.payments;
    },
    finish(resolutionId: string) {
      if (!resolutionId) throw new Error("Review missing");
      ensureCurrent();
      // Make an old tab's matching draft ineligible before clearing only the reviewed records.
      if (hold) finishHold(scope, key);
      else {
        localStorage.setItem(completionKey(scope), key);
        if (draft) closeAcceptedTicket(scope, draft);
      }
      keys.forEach((item, index) => {
        if (original[index] && localStorage.getItem(item) === original[index]) localStorage.removeItem(item);
      });
      if (localStorage.getItem(reviewKey(scope)) === key) localStorage.removeItem(reviewKey(scope));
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
