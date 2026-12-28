import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { moneyText, readQuantity, toWesternDigits } from "@/utils/numbers";

export const scanEvent = "pos:barcode";

type ScanWarning = "pos.scan.wrongField" | "pos.scan.notReady";
export const ScanFeedbackContext = createContext<(key: ScanWarning) => void>(() => {});

const popupSelector = '[role="dialog"],[role="alertdialog"],[role="listbox"]';
const burstGapMs = 55;
const wholeCodeMs = 500;

function feedbackHost() {
  // Radix hides everything outside the active dialog from assistive technology.
  const popup = document.activeElement?.closest(popupSelector) ?? document.querySelector(popupSelector);
  if (popup) return popup.querySelector("[data-scan-feedback]") ?? popup;
  const till = document.querySelector(".pos-canvas");
  const ticket = till?.querySelector("[data-scan-feedback]");
  return ticket?.getClientRects().length ? ticket : till;
}

// Controlled fields with durable side effects need more than the old DOM text.
// Only the first key of a rejected burst can restore its snapshot, using the
// current handler so the original ticket's stale permissions are never reused.
const rollbacks = new WeakMap<KeyboardEvent, { restore: () => void; lockedText: () => string | undefined }>();
export function useScanRollback<T>(snapshot: T, restore: (original: T) => void, lockedText?: string) {
  const current = useRef({ restore, lockedText });
  useLayoutEffect(() => { current.current = { restore, lockedText }; });
  return (key: KeyboardEvent) => {
    if (key.key.length === 1) rollbacks.set(key, {
      restore: () => current.current.restore(snapshot),
      lockedText: () => current.current.lockedText,
    });
  };
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const input = (target: EventTarget | null): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

// Only for fast, unprefixed bursts. A wedge can also type a perfectly ordinary amount or PIN.
function looksLikeScan(field: Field, keys: string, numpad: boolean, value = field.value) {
  const normalized = toWesternDigits(keys);
  if (field.type === "password" && field.inputMode === "numeric" &&
    /^\d{4,6}$/.test(normalized) && toWesternDigits(field.value) === normalized) return false;
  if (field.inputMode === "decimal") {
    const amount = moneyText(keys);
    // Allow the fractional tail of a paused entry such as 1. followed by 05.
    if (/^0\d$/.test(amount)) return moneyText(value) === amount;
    // AmountInput also handles measured quantities. Leave scale validation to the field.
    if (!/^0\d/.test(amount) && (numpad || amount.includes(".")) && readQuantity(amount, true) !== null) return false;
  }
  return keys.length >= 4 || /^0\d{2}$/.test(normalized);
}

/**
 * A scanner configured with an F9 prefix is isolated from the first byte.
 * Plain keyboard wedges have no device identity. Reject fast bursts terminated
 * by Enter or Tab in other fields, including controls in a portalled dialog.
 */
export function useScannerGuard() {
  const [warning, setWarning] = useState<{ key: ScanWarning; host: Element | null; id: number }>();
  const warn = useCallback((key: ScanWarning) => {
    const host = feedbackHost();
    setWarning(previous => ({ key, host, id: (previous?.id ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (!warning) return;
    const expiry = window.setTimeout(() => setWarning(undefined), 5000);
    return () => window.clearTimeout(expiry);
  }, [warning]);

  const onFocus = (event: React.FocusEvent) => {
    if (warning && input(event.target) && event.target.hasAttribute("data-barcode")) setWarning(undefined);
  };
  useEffect(() => {
    let capture: {
      first: KeyboardEvent; prefixed: boolean; notReady?: boolean; target: EventTarget | null;
      original: string; keys: string; numpad: boolean; time: number;
      disabledBlur?: boolean; interruptedText?: string; wholeOnly?: boolean;
    } | undefined;
    let whole: { first: KeyboardEvent; target: Field; original: string; keys: string; start: number; quickKeys: number } | undefined;
    let timer: number;
    const reset = () => {
      capture = undefined;
      whole = undefined;
      window.clearTimeout(timer);
    };
    const cancelBurst = () => {
      if (!capture?.prefixed) reset();
    };
    const onBlur = (event: FocusEvent) => {
      // A failed write or customer refresh can move keyboard input to the body.
      // Wait for React to commit the lock before checking the next key.
      if (capture && event.target === capture.target && input(event.target) && event.target.disabled
        && !event.relatedTarget && rollbacks.has(capture.first)) {
        capture.disabledBlur = true;
        return;
      }
      cancelBurst();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return cancelBurst();
      let target = event.target;
      const time = event.timeStamp;
      const consume = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (event.key === "F9") {
        reset();
        consume();
        // Readiness can change before the suffix, even if focus stays on the same field.
        const notReady = !!document.querySelector('[data-scan-ready="false"]');
        capture = { first: event, prefixed: true, notReady, target, original: "", keys: "", numpad: false, time };
        timer = window.setTimeout(reset, 1500);
        return;
      }
      if (input(target) && target.hasAttribute("data-barcode") && !capture?.prefixed) {
        setWarning(undefined);
        reset();
        return;
      }
      if (event.key === "Shift") return;
      const suffix = event.key === "Enter" || event.key === "Tab";
      let interrupted: string | undefined;
      const field = capture?.target ?? null;
      if (capture && input(field) && field.isConnected && (field.disabled || capture.disabledBlur)
        && (target === document.body || target === field) && (suffix || event.key.length === 1)) {
        // A lookup can finish before Enter without returning keyboard focus.
        const raw = field.disabled ? rollbacks.get(capture.first)?.lockedText() : field.value;
        if (raw !== undefined && (time - capture.time <= burstGapMs || (whole && time - whole.start <= wholeCodeMs))) {
          // Locked amounts can be formatted. Count subsequent characters only for
          // scan detection, without typing them into this or any other field.
          target = field;
          interrupted = capture.interruptedText ?? raw;
        }
      }
      if (suffix) {
        const burst = capture;
        const code = whole;
        reset();
        if (!burst) return;
        if (!burst.prefixed) {
          if (burst.target !== target || !burst.keys) return;
          // A busy till can pause between digits or before the suffix. Require
          // at least half the keys in a long, zero-prefixed code to be rapid.
          if (code && code.target === target && code.keys.length >= 6 &&
            time - code.start <= wholeCodeMs && code.quickKeys * 2 >= code.keys.length &&
            (interrupted ?? moneyText(code.target.value)) === code.keys) {
            burst.first = code.first;
            burst.original = code.original;
          } else if (burst.wholeOnly || time - burst.time > burstGapMs ||
            (input(target) && !looksLikeScan(target, burst.keys, burst.numpad, interrupted))) return;
        }
        consume();
        if (burst.notReady && burst.keys) {
          warn("pos.scan.notReady");
          return;
        }
        const modal = document.querySelector(popupSelector);
        if (!burst.prefixed && input(target)) {
          const rollback = rollbacks.get(burst.first);
          if (rollback) {
            if ((!target.disabled && !target.readOnly) || interrupted !== undefined) rollback.restore();
          } else {
            const proto = target instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(target, burst.original);
            target.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
        if (burst.prefixed && burst.keys && target === burst.target && target instanceof HTMLInputElement &&
          target.hasAttribute("data-barcode") && !target.closest(".pos-canvas") && !target.disabled && !target.readOnly) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, burst.keys);
          target.dispatchEvent(new Event("input", { bubbles: true }));
          setWarning(undefined);
          target.dispatchEvent(new CustomEvent(scanEvent, { bubbles: false, detail: burst.keys }));
          return;
        }
        const canScan = !modal || modal.hasAttribute("data-modifier-options");
        if (burst.keys && canScan && (burst.prefixed || !input(target)) && document.querySelector(".pos-canvas")) {
          setWarning(undefined);
          window.dispatchEvent(new CustomEvent(scanEvent, { detail: burst.keys }));
        } else {
          warn("pos.scan.wrongField");
        }
        return;
      }
      if (event.key.length !== 1) { reset(); return; }
      // A stalled key or suffix can split a scan. Keep the pre-scan draft only
      // while zero-prefixed keystrokes account for the entire decimal field.
      const amount = !capture?.prefixed && input(target) && target.inputMode === "decimal" ? target : undefined;
      const character = amount ? toWesternDigits(event.key) : "";
      if (whole && whole.target === amount && time - whole.start <= wholeCodeMs &&
        (interrupted !== undefined || /^\d$/.test(character)) && (interrupted ?? moneyText(whole.target.value)) === whole.keys) {
        if (capture && time - capture.time <= burstGapMs) whole.quickKeys++;
        whole.keys += character;
      } else if (amount && character === "0" && (!amount.value || (amount.selectionStart === 0 && amount.selectionEnd === amount.value.length))) {
        whole = { first: event, target: amount, original: amount.value, keys: character, start: time, quickKeys: 0 };
      } else whole = undefined;
      if (capture?.prefixed) consume();
      else if (capture && interrupted !== undefined) {
        consume();
        capture.interruptedText = interrupted + character;
        // After a pause only the full zero-prefixed code can identify the
        // failed edit as a scan. A new burst on the body cannot undo it.
        if (time - capture.time > burstGapMs) capture.wholeOnly = true;
      } else if (!capture || capture.target !== target || time - capture.time > burstGapMs) {
        capture = { first: event, prefixed: false, target, original: input(target) ? target.value : "", keys: "", numpad: true, time };
      }
      capture.numpad &&= event.code.startsWith("Numpad");
      capture.keys += event.key;
      capture.time = time;
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, capture.prefixed ? 1500 : whole ? wholeCodeMs : 80);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("paste", cancelBurst, true);
    window.addEventListener("pointerdown", cancelBurst, true);
    window.addEventListener("focusout", onBlur, true);
    window.addEventListener("focusin", cancelBurst, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("paste", cancelBurst, true);
      window.removeEventListener("pointerdown", cancelBurst, true);
      window.removeEventListener("focusout", onBlur, true);
      window.removeEventListener("focusin", cancelBurst, true);
      reset();
    };
  }, [warn]);
  return { warning, warn, onFocus };
}
