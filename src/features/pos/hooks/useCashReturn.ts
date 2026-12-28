import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { canTakeTender } from "@/services/tenderLock";
import { acceptedCommand, deviceId } from "@/services/ticketStorage";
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

export function useCashReturn(cashierScope: string, cart: PosCart, waiting: boolean, needsReturn: boolean) {
  const { commandId, scope, cashText, paidCash, enabled } = cart;
  const disabledMethod = cart.payments.find(p => !enabled.includes(p.method))?.method ??
    (paidCash && !enabled.includes("cash") ? "cash" : undefined);
  const required = paidCash && !waiting && (needsReturn || !!disabledMethod);
  // The command follows the ticket even if a register is assigned during recovery.
  const key = cashierScope + ".cash-return." + commandId;
  const read = () => {
    if (!paidCash) return "clear";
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
    try {
      requireCurrentTicket(scope, commandId);
      const value = record(cashText);
      localStorage.setItem(key, value);
      if (localStorage.getItem(key) !== value) throw new Error("Cash return not saved");
      setOffer(key);
    } catch { setFailure(key); }
  }, [cashText, commandId, failed, key, required, scope, status]);

  const decide = (choice: "held" | "returned") => {
    try {
      requireCurrentTicket(scope, commandId);
      if (read() !== "pending") throw new Error("Cash return changed");
      if (choice === "returned") {
        cart.setCashReceived("");
        // The cart writes synchronously. If saving failed, retain the decision
        // for the original command and let the cashier retry.
        if (acceptedCommand(scope) === commandId) return;
      }
      localStorage.removeItem(key);
      setOffer(undefined);
      setFailure(undefined);
      window.dispatchEvent(new Event("pos:payment-access"));
    } catch { setFailure(key); }
  };

  const pending = status === "pending";
  const action = !paidCash ? "normal"
    : cart.stale || cart.otherPayment ? "wait"
    : pending && offer !== key ? "confirm"
    : waiting || failed || (required && !pending) ? "wait"
    : required ? "return"
    : pending ? "confirm" : "normal";
  return {
    action, disabledMethod, failed, blocked: required || pending || failed,
    show: () => setOffer(undefined),
    decide,
    // Recheck before an edit or submit, even before a peer's storage event arrives.
    canProceed: () => !failed && !required && read() === "clear",
  };
}
