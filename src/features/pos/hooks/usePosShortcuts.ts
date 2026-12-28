import { useEffect } from "react";

interface PosShortcutActions {
  focusSearch: () => void;
  openHeldOrders: () => void;
  openPaymentFromSearch?: () => void;
  completeSale: () => void;
  clearSearch: () => void;
}

export function isEditableShortcutTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (
    target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

export function usePosShortcuts(actions: PosShortcutActions): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "F2" && event.key !== "F4" && event.key !== "F8" && event.key !== "Escape") return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="listbox"][data-state="open"]')) return;
      if (event.key === "F2") {
        event.preventDefault();
        actions.focusSearch();
        return;
      }
      if (event.key === "F8" && actions.openPaymentFromSearch && event.target instanceof HTMLInputElement && event.target.matches(".till-products [data-barcode]")) {
        event.preventDefault();
        actions.openPaymentFromSearch();
        return;
      }
      if (isEditableShortcutTarget(event.target) && !(event.key === "F8" && event.target instanceof HTMLElement && event.target.id === "cash-received")) return;
      if (event.key === "F4") {
        event.preventDefault();
        actions.openHeldOrders();
      } else if (event.key === "F8") {
        event.preventDefault();
        actions.completeSale();
      } else if (event.key === "Escape") {
        actions.clearSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actions]);
}
