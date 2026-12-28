import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { canTakeTender, withCheckoutLock } from "@/services/tenderLock";
import { acceptedCommand, cashReturnKey, deviceId, pendingKey } from "@/services/ticketStorage";
import type { PosCart } from "./usePosCart";

function subscribe(notify: () => void) {
  window.addEventListener("storage", notify);
  window.addEventListener("pos:payment-access", notify);
  return () => {
    window.removeEventListener("storage", notify);
    window.removeEventListener("pos:payment-access", notify);
  };
}

function requireCurrentTicket(scope: string, commandId: string) {
  if (acceptedCommand(scope) !== commandId || !canTakeTender(scope, commandId)) throw new Error("Ticket changed");
}

const record = (cashText: string) => JSON.stringify([deviceId(), cashText]);

export function useCashReturn(cashierScope: string, cart: PosCart, unavailable: boolean, needsReturn: boolean) {
  const { commandId, scope, cashText, priorCashText, paidCash, enabled } = cart;
  const waiting = unavailable || cart.storageFailed;
  const disabledMethod = cart.payments.find(p => !enabled.includes(p.method))?.method ??
    ((cashText || priorCashText) && !enabled.includes("cash") ? "cash" : undefined);
  const needsCorrection = needsReturn || !!disabledMethod || cart.remainingDue === 0;
  const required = paidCash && !waiting && needsCorrection;
  const key = cashReturnKey(cashierScope, commandId);
  const read = () => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === null) return "clear";
      return saved === record(cashText) ? "pending" : "failed";
    } catch { return "failed"; }
  };
  const status = useSyncExternalStore(subscribe, read);
  const [offer, setOffer] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const failed = status === "failed" || failure === key;

  // The amount panel itself instructs a handback, before the dialog opens.
  useLayoutEffect(() => {
    if (!required || status !== "clear" || failed) return;
    let active = true;
    void withCheckoutLock(scope, () => {
      if (!active || localStorage.getItem(pendingKey(scope)) !== null) return;
      requireCurrentTicket(scope, commandId);
      // Another tab may already have offered the handback while we waited.
      if (localStorage.getItem(key) !== null) {
        window.dispatchEvent(new Event("pos:payment-access"));
        return;
      }
      const value = record(cashText);
      localStorage.setItem(key, value);
      if (localStorage.getItem(key) !== value) throw new Error("Cash return not saved");
      setOffer(key);
    }).catch(() => { if (active) setFailure(key); });
    return () => { active = false; };
  }, [cashText, commandId, failed, key, required, scope, status]);

  const decide = (choice: "held" | "clear", correctedAmount = "") => {
    if (cart.failedCash && choice === "held") return;
    try {
      requireCurrentTicket(scope, commandId);
      if (read() !== "pending") throw new Error("Cash return changed");
      if (choice === "clear") {
        // Keep the journal for the original command if the replacement fails.
        if (!cart.resolveCash(correctedAmount, "return")) return;
      }
      localStorage.removeItem(key);
      setOffer(undefined);
      setFailure(undefined);
      window.dispatchEvent(new Event("pos:payment-access"));
    } catch { setFailure(key); }
  };

  const pending = status === "pending";
  const retry = cart.failedCash;
  const failedCorrection = !paidCash && retry && retry.kind !== "entry" ? retry.cashText : undefined;
  const canRetry = !!retry && !unavailable && !failed && !cart.stale && !cart.otherPayment && pending === (retry.kind === "return");
  const canCorrectEntry = !paidCash && !failed && !pending && (failedCorrection !== undefined
    ? canRetry : !waiting && (!!priorCashText || (!!cashText && needsCorrection)));
  const action = !paidCash && !pending && !failed ? "normal"
    : cart.stale || cart.otherPayment ? "wait"
    : pending && !paidCash ? "check"
    : pending && offer !== key ? "confirm"
    : waiting || failed || (required && !pending) ? "wait"
    : required ? "return"
    : pending ? "confirm" : "normal";
  return {
    action, canCorrectEntry, failedCorrection, canRetry, disabledMethod, failed, blocked: required || pending || failed || !!retry,
    retryEntry: () => {
      if (canRetry && read() === "clear") cart.retryCashEdit();
    },
    correctEntry: (amount: string) => {
      if (retry && !canRetry) return;
      if (action === "check") decide("clear", amount);
      else if (canCorrectEntry && read() === "clear") cart.resolveCash(amount, "correction");
    },
    show: () => setOffer(undefined),
    decide,
    // Recheck before an edit or submit, even before a peer's storage event arrives.
    canProceed: () => !retry && !failed && !required && read() === "clear",
  };
}
