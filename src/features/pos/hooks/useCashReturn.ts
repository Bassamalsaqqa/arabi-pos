import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { canTakeTender, withCheckoutLock } from "@/services/tenderLock";
import { acceptedKey, cashReturnKey, matchesDevice, pendingKey, readDraft, ticketClosed, ticketIdentity } from "@/services/ticketStorage";
import { useCashOffer } from "./useCashOffer";
import type { PosCart } from "./usePosCart";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("pos:payment-access", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener("pos:payment-access", notify);
  };
}

// Read the accepted basket under the register lock. Its open key can disappear
// before cleanup removes the payment, and its ID can differ from the last edit.
function cashOfferDevice(scope: string, commandId: string, ticketId: string | undefined, cashText: string) {
  const accepted = readDraft(localStorage.getItem(acceptedKey(scope)));
  if (!accepted || accepted.commandId !== commandId || accepted.ticketId !== ticketId || accepted.cashText !== cashText
    || ticketClosed(scope, ticketIdentity(accepted)) || !canTakeTender(scope, commandId)) throw new Error("Ticket changed");
  // Legacy tickets have only the existing browser ID. Never create one here.
  const device = "acceptedDeviceId" in accepted ? accepted.acceptedDeviceId : localStorage.getItem("pos.v2.device");
  if (typeof device !== "string" || !device.trim()) throw new Error("Missing payment device");
  return device;
}

export function useCashReturn(cashierScope: string, cart: PosCart, unavailable: boolean, needsReturn: boolean) {
  const { commandId, ticketId, scope, cashText, priorCashText, paidCash, enabled } = cart;
  const waiting = unavailable || cart.storageFailed || cart.otherPayment || cart.stale;
  const disabledMethod = cart.payments.find(p => !enabled.includes(p.method))?.method ??
    ((cashText || priorCashText) && !enabled.includes("cash") ? "cash" : undefined);
  const needsCorrection = needsReturn || !!disabledMethod || cart.remainingDue === 0;
  const required = paidCash && !waiting && needsCorrection;
  const key = cashReturnKey(cashierScope, commandId);
  const read = () => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === null) return "clear";
      // Two-field journals predate claim IDs. They still require confirmation.
      let record: unknown;
      try { record = JSON.parse(saved); } catch { return "failed"; }
      if (!Array.isArray(record) || !matchesDevice(record[0]) || record[1] !== cashText) return "failed";
      if (record.length !== 2 && (record.length !== 3 || typeof record[2] !== "string" || !record[2].trim())) return "failed";
      // Subscribe to the whole claim. Two storage events can coalesce into one read.
      return saved;
    } catch { return "unreadable"; }
  };
  const status = useSyncExternalStore(subscribe, read);
  const retry = cart.failedCash;
  const deciding = useRef(false);
  const [saving, setSaving] = useState<{ key: string; claim: string }>();
  const inFlight = saving?.key === key ? saving.claim : undefined;
  // Keep the same dialog reachable across read errors. This remembered claim
  // identifies the decision only. save() checks the live marker under the lock.
  // An invalid marker (including a lost device) overrides remembered ownership
  // even if the same device error also prevents reading the accepted payment.
  const claim = status === "failed" ? undefined
    : cart.tenderReadFailed || status === "unreadable" ? retry?.claim ?? inFlight
    : status === "clear" ? undefined : status;
  const [failure, setFailure] = useState<string>();
  const { ownsOffer, awaitingOwner, withOffer, show, probeFailed, retryProbe } = useCashOffer(key, claim);
  const invalid = status === "failed" || failure === key || probeFailed || cart.tenderReadFailed;
  const failed = invalid || status === "unreadable";
  // Refresh both journals without replaying a decision. A failed initial
  // offer can only be published by passing register admission again below.
  const retryRead = !inFlight && (cart.tenderReadFailed || failure === key || status === "failed" || (status === "unreadable" && !retry))
    ? () => {
      setFailure(undefined);
      window.dispatchEvent(new Event("pos:payment-access"));
    } : undefined;

  // The amount panel itself instructs a handback, before the dialog opens.
  useLayoutEffect(() => {
    if (!required || status !== "clear" || failed || inFlight) return;
    let active = true;
    void withOffer(cashText, publish => withCheckoutLock(scope, () => {
      if (!active || localStorage.getItem(pendingKey(scope)) !== null) return;
      const device = cashOfferDevice(scope, commandId, ticketId, cashText);
      // Another tab may already have offered the handback while we waited.
      if (localStorage.getItem(key) !== null) {
        window.dispatchEvent(new Event("pos:payment-access"));
        return;
      }
      publish(device);
    })).catch(() => { if (active) setFailure(key); });
    return () => { active = false; };
  }, [cashText, commandId, failed, inFlight, key, required, scope, status, ticketId, withOffer]);

  const pending = claim !== undefined;
  const claimChanged = !!retry && status !== "failed" && retry.claim !== claim;
  const failedCorrection = !claimChanged && !paidCash && retry && retry.kind !== "entry" ? retry.cashText : undefined;
  // A customer or catalogue refresh cannot undo cash already handed back.
  // Only the matching local acknowledgement can proceed during verification.
  const returned = paidCash && retry?.kind === "return" && retry.cashText === "";
  const canRetry = !!retry && (!unavailable || returned) && !inFlight && !awaitingOwner && !invalid
    && !cart.stale && !cart.otherPayment && retry.claim === claim;
  const canCorrectEntry = cart.typingCashText === undefined && !paidCash && !pending && (failedCorrection !== undefined
    ? canRetry : !failed && !waiting && (cart.unconfirmedCash || !!priorCashText || (!!cashText && needsCorrection)));
  const action = claimChanged || (inFlight && inFlight !== claim) ? "wait"
    : !paidCash && !pending && !failed ? "normal"
    : cart.stale || cart.otherPayment ? "wait"
    : pending && !paidCash ? "check"
    : pending && (!ownsOffer || !!retry || !!inFlight) ? "confirm"
    : waiting || failed || (required && !pending) ? "wait"
    : required ? "return"
    : pending ? "confirm" : "normal";

  const canDecide = !inFlight && !retryRead && !awaitingOwner && (action === "check" || action === "confirm") && (!retry || canRetry);
  const canKeep = canDecide && paidCash && !unavailable && (!retry || retry.kind === "held");
  const canReturn = canDecide && (!retry || retry.kind === "return");
  const decide = async (choice: "held" | "clear", correctedAmount = "") => {
    if (!claim || deciding.current || !(choice === "held" ? canKeep : canReturn)) return;
    const decision = cart.prepareCashReturn(claim, choice, correctedAmount);
    if (!decision) return;
    deciding.current = true;
    setSaving({ key, claim });
    try {
      const admit = (publish?: (device: string) => void) => withCheckoutLock(scope, () => {
        if (!decision.save()) return;
        if (publish) {
          // Transfer the offer without opening a gap for a checkout or another offer.
          publish(cashOfferDevice(scope, commandId, ticketId, cashText));
        } else {
          localStorage.removeItem(key);
          show();
        }
        setFailure(undefined);
        window.dispatchEvent(new Event("pos:payment-access"));
      });
      if (choice === "held" && needsCorrection) await withOffer(cashText, admit);
      else await admit();
    } catch { decision.fail(); }
    finally {
      deciding.current = false;
      setSaving(undefined);
    }
  };
  const blocked = required || pending || failed || !!retry || !!inFlight;
  // The correction dialog and inline entry already have a single retry control.
  const recheckEdit = retryRead && (retry?.kind === "entry" || failedCorrection !== undefined);
  return {
    action, claim, claimChanged, canCorrectEntry, failedCorrection, disabledMethod, failed, blocked,
    retryRead: recheckEdit ? undefined : retryRead,
    canRetry: canRetry || !!recheckEdit,
    retryEntry: () => {
      if (retryRead) return retryRead();
      if (canRetry) cart.retryCashEdit();
    },
    correctEntry: (amount: string) => {
      if (retryRead) return retryRead();
      if (retry && !canRetry) return;
      if (action === "check") void decide("clear", amount);
      else if (canCorrectEntry) cart.resolveCash(amount);
    },
    show, awaitingOwner, probeFailed, retryProbe, canEnter: !blocked,
    decide, canKeep, canReturn,
    // Recheck before an edit or submit, even before a peer's storage event arrives.
    canProceed: () => !blocked && read() === "clear",
  };
}
