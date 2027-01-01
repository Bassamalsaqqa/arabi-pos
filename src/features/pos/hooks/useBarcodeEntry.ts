import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { scanEvent } from "@/hooks/useScannerGuard";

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
    onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      if (event.key !== "Enter" || event.repeat || event.nativeEvent.isComposing) return;
      event.preventDefault();
      onScan(event.currentTarget.value);
    },
  };
}
