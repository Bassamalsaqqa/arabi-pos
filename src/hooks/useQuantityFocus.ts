import { useId, useLayoutEffect, useState, type KeyboardEvent } from "react";

export function returnToScanner(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.currentTarget.matches('[aria-invalid="true"]')) return;
  event.preventDefault();
  event.currentTarget.closest("fieldset")?.querySelector<HTMLInputElement>("[data-barcode]")?.focus();
}

export function useQuantityFocus() {
  const prefix = useId();
  const [target, setTarget] = useState<{ id: string }>();
  useLayoutEffect(() => {
    if (!target) return;
    const input = document.getElementById(target.id);
    if (input instanceof HTMLInputElement) {
      input.focus();
      input.select();
    }
  }, [target]);
  const id = (key: string) => prefix + "-" + key;
  return { id, focus: (key: string) => setTarget({ id: id(key) }) };
}
