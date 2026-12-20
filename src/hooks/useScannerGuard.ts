import { useEffect } from "react";
import { toast } from "sonner";
import { useI18n } from "@/i18n/I18nProvider";
import { moneyText, readQuantity, toWesternDigits } from "@/utils/numbers";

export const scanEvent = "pos:barcode";

type Field = HTMLInputElement | HTMLTextAreaElement;
const input = (target: EventTarget | null): target is Field =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;

// Only for fast, unprefixed bursts. A wedge can also type a perfectly ordinary amount or PIN.
function looksLikeScan(field: Field, keys: string, numpad: boolean) {
  const normalized = toWesternDigits(keys);
  if (field.type === "password" && field.inputMode === "numeric" &&
    /^\d{4,6}$/.test(normalized) && toWesternDigits(field.value) === normalized) return false;
  if (field.inputMode === "decimal") {
    const amount = moneyText(keys);
    // Allow the fractional tail of a paused entry such as 1. followed by 05.
    if (/^0\d$/.test(amount)) return moneyText(field.value) === amount;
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
  const { t } = useI18n();
  useEffect(() => {
    let capture: { prefixed: boolean; target: EventTarget | null; original: string; keys: string; numpad: boolean; time: number } | undefined;
    let timer: number;
    const reset = () => {
      capture = undefined;
      window.clearTimeout(timer);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
      const target = event.target;
      const time = event.timeStamp;
      const consume = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if (event.key === "F9") {
        reset();
        consume();
        capture = { prefixed: true, target, original: "", keys: "", numpad: false, time };
        timer = window.setTimeout(reset, 1500);
        return;
      }
      if (input(target) && target.hasAttribute("data-barcode") && !capture?.prefixed) {
        reset();
        return;
      }
      if (event.key === "Shift") return;
      if (event.key === "Enter" || event.key === "Tab") {
        const burst = capture;
        reset();
        if (!burst) return;
        if (!burst.prefixed) {
          if (burst.target !== target || time - burst.time > 55 || !burst.keys) return;
          if (input(target) && !looksLikeScan(target, burst.keys, burst.numpad)) return;
        }
        consume();
        const modal = document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"]');
        if (!burst.prefixed && input(target)) {
          const proto = target instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(target, burst.original);
          target.dispatchEvent(new Event("input", { bubbles: true }));
        }
        if (burst.prefixed && burst.keys && target === burst.target && target instanceof HTMLInputElement &&
          target.hasAttribute("data-barcode") && !target.closest(".pos-canvas") && !target.disabled && !target.readOnly) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, burst.keys);
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.dispatchEvent(new CustomEvent(scanEvent, { bubbles: false, detail: burst.keys }));
          return;
        }
        const canScan = !modal || modal.hasAttribute("data-modifier-options");
        if (burst.keys && canScan && (burst.prefixed || !input(target)) && document.querySelector(".pos-canvas")) {
          window.dispatchEvent(new CustomEvent(scanEvent, { detail: burst.keys }));
        } else {
          toast.warning(t("pos.scan.wrongField"));
        }
        return;
      }
      if (event.key.length !== 1) { reset(); return; }
      if (capture?.prefixed) consume();
      else if (!capture || capture.target !== target || time - capture.time > 55) {
        capture = { prefixed: false, target, original: input(target) ? target.value : "", keys: "", numpad: true, time };
      }
      capture.numpad &&= event.code.startsWith("Numpad");
      capture.keys += event.key;
      capture.time = time;
      window.clearTimeout(timer);
      timer = window.setTimeout(reset, capture.prefixed ? 1500 : 80);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      reset();
    };
  }, [t]);
}
