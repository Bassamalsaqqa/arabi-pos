import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { moneyText, readQuantity, toWesternDigits } from "@/utils/numbers";

export const scanEvent = "pos:barcode";

type ScanWarning = "pos.scan.wrongField" | "pos.scan.notReady";
export const ScanFeedbackContext = createContext<(key: ScanWarning) => void>(() => {});

const popupSelector = '[role="dialog"],[role="alertdialog"],[role="listbox"]';
const burstGapMs = 55;
const amountIdleMs = 80;
const wholeCodeMs = 500;
const longCodeDigits = 6;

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
const tracked = new WeakSet<KeyboardEvent>();
type EntryEnd = "idle" | "manual" | "interrupted" | "lostInput" | "possibleScan" | "scan";
type EntryResult = "fresh" | "review" | "locked" | void;
const rollbacks = new WeakMap<KeyboardEvent, { finish: (end: EntryEnd, candidate?: string) => EntryResult; lockedText: () => string | undefined }>();
export function useScanRollback<T>(snapshot: T, finish: (original: T, end: EntryEnd, candidate?: string) => EntryResult, lockedText?: string) {
  const current = useRef({ finish, lockedText });
  useLayoutEffect(() => { current.current = { finish, lockedText }; });
  return (key: KeyboardEvent) => {
    if (!tracked.has(key)) return false;
    rollbacks.set(key, {
      finish: (end, candidate) => current.current.finish(snapshot, end, candidate),
      lockedText: () => current.current.lockedText,
    });
    return true;
  };
}

type Field = HTMLInputElement | HTMLTextAreaElement;
const input = (target: EventTarget | null): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

type Burst = { keys: string; numpad: boolean; original: string; paused?: boolean };
type DigitRun = { start: number; length: number; quickKeys: number };

// Only for fast, unprefixed bursts. A wedge can also type a perfectly ordinary amount or PIN.
function looksLikeScan(field: Field, { keys, numpad, original }: Burst, value = field.value) {
  const normalized = toWesternDigits(keys);
  if (field.type === "password" && field.inputMode === "numeric" &&
    /^\d{4,6}$/.test(normalized) && toWesternDigits(field.value) === normalized) return false;
  if (field.inputMode === "decimal") {
    const digits = moneyText(keys);
    const full = moneyText(value);
    // A wedge can emit Numpad keys even for a valid numeric barcode.
    if (normalized.length >= longCodeDigits && /^\d+$/.test(normalized)) return true;
    // Allow the fractional tail of a paused entry such as 1. followed by 05.
    if (/^0\d$/.test(digits)) return full === digits;
    const amount = numpad && full === moneyText(original) + digits ? full : digits;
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
  const [warning, setWarning] = useState<{ key: ScanWarning; host: Element | null; id: number; cashCorrection: boolean }>();
  const warn = useCallback((key: ScanWarning, cashCorrection = false) => {
    const host = feedbackHost();
    setWarning(previous => ({ key, host, id: (previous?.id ?? 0) + 1, cashCorrection }));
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
    let capture: Burst & {
      first: KeyboardEvent; prefixed: boolean; notReady?: boolean; target: EventTarget | null; time: number;
      lostInput?: boolean; suspended?: boolean; disabledBlur?: boolean; interruptedText?: string; wholeOnly?: boolean;
    } | undefined;
    // An amount can span several scanner bursts and idle saves. Only its
    // first key knows whether the cashier originally started from blank.
    let typedAmount: { first: KeyboardEvent; field: Field; text: string; numpad: boolean; idle?: boolean } | undefined;
    let whole: {
      first: KeyboardEvent; target: Field; original: string; keys: string; start: number; quickKeys: number;
      before: string; after: string; paused: boolean; prefix?: DigitRun;
    } | undefined;
    let timer: number;
    // An idle save changes the rollback point, not the timing evidence.
    // Count the prefix only while the whole run fits the scan window.
    const digitRun = (part: NonNullable<typeof whole>, time: number): DigitRun => {
      const prefix = part.prefix && time - part.prefix.start <= wholeCodeMs ? part.prefix : undefined;
      return {
        start: prefix?.start ?? part.start, length: (prefix?.length ?? 0) + part.keys.length,
        quickKeys: (prefix?.quickKeys ?? 0) + part.quickKeys,
      };
    };
    const shortAmount = () => whole && capture && !whole.keys.startsWith("0")
      && digitRun(whole, capture.time).length < longCodeDigits;
    const reset = (keepDigits = false) => {
      capture = undefined;
      if (!keepDigits) whole = undefined;
      window.clearTimeout(timer);
    };
    // Match the inserted code together with any untouched text on both sides.
    const insertedText = () => whole && whole.before + whole.keys + whole.after;
    const matches = (value?: string) => whole && (value ?? moneyText(whole.target.value)) === insertedText();
    // A cashier can finish "1." with "05". Replacing existing cents is a new edit.
    const fractionalTail = () => whole && whole.keys.length <= 2 && whole.before.endsWith(".")
      && whole.before === moneyText(whole.original);
    const rapidWholeCode = (target: EventTarget | null, raw?: string, end?: number) => {
      if (!whole || !capture || whole.target !== target || !matches(raw)) return;
      // Once a key is swallowed, the visible prefix is incomplete at any speed.
      if (capture.lostInput || (whole.paused && /^0{2,}$/.test(whole.keys))) return whole;
      if (fractionalTail()) return;
      const { keys, quickKeys, start, original } = whole;
      // A busy till can stall if at least half of a long code arrived rapidly.
      const run = digitRun(whole, capture.time);
      // EAN-8 is already long enough to be hazardous as cash. An unbroken
      // keyboard wedge can be slower than our rapid-key heuristic.
      if (run.length >= 8 || (run.length >= longCodeDigits && run.quickKeys * 2 >= run.length)) return whole;
      if (keys.length >= longCodeDigits) return quickKeys * 2 >= keys.length ? whole : undefined;
      if (!/^0\d+$/.test(keys)) return;
      // Allow a delayed suffix after fast digits. When replacing a selection,
      // protect the existing amount if the overall pace is fast even when
      // individual events stall. In a blank field allow just one stalled key.
      if (quickKeys === keys.length - 1) return whole;
      const last = end ?? capture.time;
      if (keys.length < 3 || last - start > keys.length * burstGapMs) return;
      if (original || (quickKeys === keys.length - 2 && last - capture.time <= burstGapMs)) return whole;
    };
    // A paused amount can also end in a nonzero scanner burst. Preserve
    // the whole candidate for review instead of restoring a payable prefix.
    const pausedCandidate = (burst: Burst, code?: typeof whole) => {
      if (code) return code.paused ? code.before + code.keys : undefined;
      if (burst.paused) return moneyText(burst.original + burst.keys);
    };
    // Apply the same scan checks before an interruption, reload or shortcut
    // can turn the current keyboard input into payable cash.
    const finishTyping = (end?: number, reason?: "interrupt" | "idle") => {
      const interrupt = reason === "interrupt";
      const burst = capture;
      const entry = burst && rollbacks.get(burst.first);
      // Short payments still settle after 80 ms. A stalled scanner can
      // complete a long code within the original half-second window.
      const keepDigits = reason === "idle" && shortAmount();
      if (!entry || !burst || !input(burst.target) || !burst.target.isConnected) return reset(keepDigits);
      const typed = typedAmount;
      typedAmount = undefined;
      if (burst.suspended) return interrupt ? true : reset();
      const raw = burst.interruptedText ?? entry.lockedText();
      const code = rapidWholeCode(burst.target, raw, end);
      const suspect = !!burst.lostInput || !!code || (!burst.wholeOnly && looksLikeScan(burst.target, burst, raw));
      const locked = burst.disabledBlur || burst.target.disabled;
      // Idle doesn't end a failed edit. Keep its rollback until the next
      // key or deliberate change of focus, even for a single nonzero digit.
      if (reason === "idle" && !suspect && burst.target.disabled && raw !== undefined) return;
      // A shortcut can land between scanner digits. Keep the original
      // snapshot and count the rest of the burst without entering more cash.
      if (interrupt && suspect) {
        burst.suspended = true;
        burst.interruptedText = raw ?? burst.target.value;
      } else if (interrupt && whole && !fractionalTail() && /^0+$/.test(whole.keys)) {
        // A leading zero alone is ambiguous. Let the existing timer settle it.
        return true;
      } else reset(!suspect && keepDigits);
      const original = code && rollbacks.get(code.first);
      // An idle save only records where a fresh numpad edit paused. Its
      // continuation still needs an explicit choice if it resembles a scan.
      if (!suspect && !locked && reason === "idle") {
        const session = typed?.numpad && rollbacks.get(typed.first);
        const result = session ? session.finish("idle") : entry.finish("manual");
        if (result === "fresh" && typed) typedAmount = { ...typed, idle: true };
        if (result === "locked") capture = burst;
      } else {
        const reviewing = (original ?? entry).finish(suspect ? "possibleScan" : locked ? "interrupted" : "manual",
          suspect ? pausedCandidate(burst, code) : undefined);
        // A suffix arriving just after F8 must not write the choice again.
        if (reviewing === "review") reset();
      }
      return suspect;
    };
    const cancelBurst = () => {
      typedAmount = undefined;
      if (!capture?.prefixed) finishTyping();
    };
    const interruptBurst = () => {
      typedAmount = undefined;
      if (!capture?.prefixed) return finishTyping(undefined, "interrupt");
    };
    const onBlur = (event: FocusEvent) => {
      // A failed write or customer refresh can move keyboard input to the body.
      // Wait for React to commit the lock before checking the next key.
      if (capture && event.target === capture.target && input(event.target) && event.target.disabled
        && !event.relatedTarget && rollbacks.has(capture.first)) {
        capture.disabledBlur = true;
        return;
      }
      if (event.relatedTarget) cancelBurst();
      else interruptBurst();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key.length !== 1) typedAmount = undefined;
      if (event.isComposing) return cancelBurst();
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return interruptBurst();
      let target = event.target;
      const time = event.timeStamp;
      const consume = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (event.key === "F9") {
        finishTyping();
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
      if (capture && input(field) && field.isConnected && (field.disabled || capture.disabledBlur || capture.suspended)
        && (target === document.body || target === field) && (suffix || event.key.length === 1)) {
        // A lookup can finish before Enter without returning keyboard focus.
        const raw = capture.interruptedText ?? (field.disabled ? rollbacks.get(capture.first)?.lockedText() : field.value);
        const recent = time - capture.time <= burstGapMs || (whole && time - whole.start <= wholeCodeMs);
        if (raw !== undefined && (field.disabled || capture.lostInput || recent)) {
          // Locked amounts can be formatted. Count subsequent characters only for
          // scan detection, without typing them into this or any other field.
          target = field;
          interrupted = raw;
        }
      }
      if (suffix) {
        const burst = capture;
        const code = rapidWholeCode(target, interrupted, time);
        if (!burst) return reset();
        if (!burst.prefixed) {
          if (burst.target !== target || !burst.keys) return reset();
          // The digit run already fit the scan window. Give its suffix
          // the same grace period as the idle timer, from the last digit.
          if (code && (burst.lostInput || time - burst.time <= wholeCodeMs)) {
            burst.first = code.first;
            burst.original = code.original;
          } else if (!burst.lostInput && (burst.wholeOnly || time - burst.time > burstGapMs ||
            (input(target) && !looksLikeScan(target, burst, interrupted)))) return finishTyping(time);
        }
        reset();
        consume();
        if (burst.notReady && burst.keys) {
          warn("pos.scan.notReady");
          return;
        }
        const modal = document.querySelector(popupSelector);
        if (!burst.prefixed && input(target)) {
          const rollback = rollbacks.get(burst.first);
          if (rollback) {
            if ((!target.disabled && !target.readOnly) || interrupted !== undefined) {
              if (rollback.finish("scan", pausedCandidate(burst, code)) === "review") return;
            }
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
          // A paused amount and a scan appended to settled cash look identical.
          // Keep the previous tender and point to a deliberate input method.
          const cashCorrection = !!code?.before && !code.after && rollbacks.has(code.first) && !code.target.disabled;
          warn("pos.scan.wrongField", cashCorrection);
        }
        return;
      }
      if (event.key.length !== 1) {
        // Let the existing sale shortcut see a just-confirmed manual entry.
        if (event.key === "F8" && capture && rollbacks.has(capture.first)) {
          if (flushSync(interruptBurst)) consume();
        } else if (!capture?.prefixed && event.key.startsWith("F")) interruptBurst();
        else finishTyping();
        return;
      }
      // Only continue an amount typed here from blank or a full selection.
      // The source, prior digits and caret must still match after a pause.
      const amount = !capture?.prefixed && input(target) && target.inputMode === "decimal" ? target : undefined;
      const character = amount ? toWesternDigits(event.key) : "";
      const fresh = !capture || capture.target !== target || time - capture.time > burstGapMs;
      const replace = amount && (!amount.value || (amount.selectionStart === 0 && amount.selectionEnd === amount.value.length));
      const numpad = event.code.startsWith("Numpad");
      const previous = amount && typedAmount?.field === amount && typedAmount.numpad === numpad
        && typedAmount.text === moneyText(amount.value)
        && amount.selectionStart === amount.value.length && amount.selectionEnd === amount.value.length ? typedAmount : undefined;
      const paused = !!previous?.idle;
      const continuing = !!previous && !paused;
      const text = moneyText((previous?.text ?? "") + character);
      typedAmount = amount && interrupted === undefined && (replace || previous) && /^[1-9]\d*(?:\.\d*)?$/.test(text)
        ? { first: previous?.first ?? event, field: amount, text, numpad } : undefined;
      if (amount && interrupted === undefined) tracked.add(event);
      const digit = /^\d$/.test(character);
      const uninterrupted = capture && capture.target === target && time - capture.time < amountIdleMs;
      const prior = whole && whole.target === amount && (time - whole.start <= wholeCodeMs || uninterrupted) &&
        (interrupted !== undefined || digit) && matches(interrupted) ? whole : undefined;
      if (prior && !paused) {
        if (capture && time - capture.time <= burstGapMs) prior.quickKeys++;
        prior.keys += character;
        prior.paused &&= numpad && digit;
      } else if (amount && digit && (replace || (fresh && !continuing)) && interrupted === undefined) {
        const before = moneyText(amount.value.slice(0, amount.selectionStart ?? 0));
        const after = moneyText(amount.value.slice(amount.selectionEnd ?? amount.value.length));
        whole = { first: event, target: amount, original: amount.value, keys: character, start: time, quickKeys: 0,
          before, after, paused, prefix: prior && digitRun(prior, time) };
      } else whole = undefined;
      if (capture?.prefixed) consume();
      else if (capture && interrupted !== undefined) {
        consume();
        // The field stopped accepting input. Continue at the original caret,
        // ahead of any untouched digits to the right of the selection.
        capture.interruptedText = insertedText() ?? interrupted + character;
        if (!capture.lostInput && !capture.suspended) {
          // Retry must stop pointing at a truncated write before the suffix.
          rollbacks.get(whole?.first ?? capture.first)?.finish("lostInput",
            whole?.paused || capture.paused ? capture.interruptedText : undefined);
          capture.lostInput = true;
        }
        // After a pause only the full code can identify a failed edit
        // as a scan. A new burst on the body cannot undo it.
        if (time - capture.time > burstGapMs) capture.wholeOnly = true;
      } else if (!capture || fresh) {
        capture = {
          first: event, prefixed: false, target, original: input(target) ? target.value : "", keys: "", time,
          numpad: !!replace || continuing, paused,
        };
      }
      capture.numpad &&= numpad;
      capture.keys += event.key;
      capture.time = time;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => finishTyping(undefined, "idle"), capture.prefixed ? 1500 : whole && !shortAmount() ? wholeCodeMs : amountIdleMs);
    };
    window.addEventListener("pagehide", cancelBurst);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("paste", cancelBurst, true);
    window.addEventListener("pointerdown", interruptBurst, true);
    window.addEventListener("focusout", onBlur, true);
    window.addEventListener("focusin", cancelBurst, true);
    return () => {
      window.removeEventListener("pagehide", cancelBurst);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("paste", cancelBurst, true);
      window.removeEventListener("pointerdown", interruptBurst, true);
      window.removeEventListener("focusout", onBlur, true);
      window.removeEventListener("focusin", cancelBurst, true);
      reset();
    };
  }, [warn]);
  return { warning, warn, onFocus };
}
