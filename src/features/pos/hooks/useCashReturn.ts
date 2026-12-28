import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { canTakeTender, withCheckoutLock } from "@/services/tenderLock";
import { acceptedCommand, cashReturnKey, deviceId, pendingKey } from "@/services/ticketStorage";
import { createClientId } from "@/utils/runtime";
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

function claimReturn(key: string, cashText: string) {
  const value = JSON.stringify([deviceId(), cashText, createClientId()]);
  localStorage.setItem(key, value);
  if (localStorage.getItem(key) !== value) throw new Error("Cash return not saved");
  return { key, value };
}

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
      // Two-field journals predate claim IDs. They still require confirmation.
      const record: unknown = JSON.parse(saved);
      if (!Array.isArray(record) || record[0] !== deviceId() || record[1] !== cashText) return "failed";
      if (record.length !== 2 && (record.length !== 3 || typeof record[2] !== "string" || !record[2].trim())) return "failed";
      // Subscribe to the whole claim. Two storage events can coalesce into one read.
      return saved;
    } catch { return "failed"; }
  };
  const status = useSyncExternalStore(subscribe, read);
  const claim = status === "clear" || status === "failed" ? undefined : status;
  const [offer, setOffer] = useState<ReturnType<typeof claimReturn>>();
  const deciding = useRef(false);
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
      setOffer(claimReturn(key, cashText));
    }).catch(() => { if (active) setFailure(key); });
    return () => { active = false; };
  }, [cashText, commandId, failed, key, required, scope, status]);

  const pending = claim !== undefined;
  const ownsOffer = offer?.key === key && offer.value === claim;
  const retry = cart.failedCash;
  const claimChanged = retry?.kind === "return" && status !== "failed" && retry.claim !== claim;
  const failedCorrection = !claimChanged && !paidCash && retry && retry.kind !== "entry" ? retry.cashText : undefined;
  const canRetry = !!retry && !unavailable && !failed && !cart.stale && !cart.otherPayment && retry.claim === claim;
  const canCorrectEntry = !paidCash && !failed && !pending && (failedCorrection !== undefined
    ? canRetry : !waiting && (!!priorCashText || (!!cashText && needsCorrection)));
  const action = claimChanged ? "wait"
    : !paidCash && !pending && !failed ? "normal"
    : cart.stale || cart.otherPayment ? "wait"
    : pending && !paidCash ? "check"
    : pending && !ownsOffer ? "confirm"
    : waiting || failed || (required && !pending) ? "wait"
    : required ? "return"
    : pending ? "confirm" : "normal";

  const decide = async (choice: "held" | "clear", correctedAmount = "") => {
    if (!claim || deciding.current || (action !== "check" && action !== "confirm")
      || (choice === "held" && (!paidCash || retry))) return;
    deciding.current = true;
    try {
      await withCheckoutLock(scope, () => {
        // The cashier confirmed this exact claim, even if the device, amount and
        // ticket are unchanged and the peer's storage event has not arrived yet.
        if (read() !== claim) {
          window.dispatchEvent(new Event("pos:payment-access"));
          return;
        }
        requireCurrentTicket(scope, commandId);
        if (choice === "held" && required) {
          // Transfer the offer without opening a gap for a checkout or another offer.
          setOffer(claimReturn(key, cashText));
        } else {
          if (choice === "clear" && !cart.resolveCash(correctedAmount, claim)) return;
          localStorage.removeItem(key);
          setOffer(undefined);
        }
        setFailure(undefined);
        window.dispatchEvent(new Event("pos:payment-access"));
      });
    } catch { setFailure(key); }
    finally { deciding.current = false; }
  };
  return {
    action, claim, claimChanged, canCorrectEntry, failedCorrection, canRetry, disabledMethod, failed, blocked: required || pending || failed || !!retry,
    retryEntry: () => {
      if (canRetry && read() === "clear") cart.retryCashEdit();
    },
    correctEntry: (amount: string) => {
      if (retry && !canRetry) return;
      if (action === "check") void decide("clear", amount);
      else if (canCorrectEntry && read() === "clear") cart.resolveCash(amount);
    },
    show: () => setOffer(undefined),
    decide,
    // Recheck before an edit or submit, even before a peer's storage event arrives.
    canProceed: () => !retry && !failed && !required && read() === "clear",
  };
}
