import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { codeKey } from "@/utils/resolveScan";
import { scanEvent } from "@/hooks/useScannerGuard";

// Unprefixed wedges type into the focused field. Consume Tab only after
// a complete burst, leaving ordinary navigation and pasted queries alone.
export function useScanSuffix(onScan?: (code: string) => void) {
  const burst = useRef({ keys: "", time: 0 });
  return (event: KeyboardEvent<HTMLInputElement>) => {
    const { key, timeStamp, currentTarget: field } = event;
    // Code 128 wedges may press Shift separately for uppercase letters.
    if (key === "Shift") return;
    const previous = burst.current;
    const recent = timeStamp - previous.time <= 55;
    burst.current = { keys: "", time: 0 };
    if (!onScan || event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (key.length === 1) {
      burst.current = { keys: (recent ? previous.keys : "") + key, time: timeStamp };
      return;
    }
    const code = field.value.trim();
    if (key !== "Enter" && !(key === "Tab" && !event.shiftKey && recent
      && previous.keys.length >= 3 && codeKey(previous.keys) === codeKey(code))) return;
    event.preventDefault();
    if (code) onScan(code);
  };
}

// The guard sends F9 scans directly to focused barcode fields outside the
// till canvas. Leave every other field and all payment shortcuts to the guard.
export function useBarcodeEntry(onScan: (code: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const field = input.current;
    const receive = (event: Event) => onScan((event as CustomEvent<string>).detail);
    field?.addEventListener(scanEvent, receive);
    return () => field?.removeEventListener(scanEvent, receive);
  }, [onScan]);
  return {
    ref: input,
    "data-barcode": "",
    onKeyDown: useScanSuffix(onScan),
  };
}
