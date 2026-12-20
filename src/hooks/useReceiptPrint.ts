import { useCallback, useEffect, useRef, useState } from "react";

/** One mounted receipt per document. Browsers signal dialog closure, never delivery to paper. */
export function useReceiptPrint(copy = false, autoPrint = false) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useRef<(() => void) | null>(null);
  const auto = useRef(autoPrint && !copy);
  const [duplicate, setDuplicate] = useState(copy);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"receipt.printFailure" | "receipt.printerUnavailable">();

  const print = useCallback(async (record?: () => Promise<boolean>) => {
    const receipt = ref.current;
    if (!receipt || active.current || (duplicate && !record)) return;
    auto.current = false;
    setPending(true);
    setError(undefined);
    let timer = 0;
    const release = () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", closed);
      delete receipt.dataset.printing;
      active.current = null;
      if (ref.current === receipt) setPending(false);
    };
    function closed() {
      release();
      if (ref.current === receipt) setDuplicate(true);
    }
    active.current = release;
    if (duplicate && record) {
      try {
        const saved = await record();
        if (!saved) throw new Error("Missing reprint confirmation");
      } catch {
        release();
        setError("receipt.printFailure");
        return;
      }
    }
    if (!receipt.isConnected || ref.current !== receipt) return;
    receipt.dataset.printing = "true";
    window.addEventListener("afterprint", closed, { once: true });
    // Some embedded browsers omit afterprint. Require the copy flow for the next attempt.
    timer = window.setTimeout(closed, 30_000);
    try {
      window.print();
    } catch {
      release();
      setError("receipt.printerUnavailable");
    }
  }, [duplicate]);

  useEffect(() => {
    const timer = window.setTimeout(() => { if (auto.current) void print(); }, 250);
    return () => {
      window.clearTimeout(timer);
      active.current?.();
    };
  }, [print]);

  return { ref, duplicate, pending, error, print };
}
