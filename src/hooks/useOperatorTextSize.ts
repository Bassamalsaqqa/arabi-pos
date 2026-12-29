import { useLayoutEffect } from "react";
import { scopedPreferenceKey } from "@/services/preferences";

export const preference = () => scopedPreferenceKey("pos.text-size");

export function readSize() {
  try {
    const stored = Number(localStorage.getItem(preference()));
    if (stored === 112 || stored === 125) return stored;
  } catch { /* Default to the browser setting. */ }
  return 100;
}

export function useOperatorTextSize() {
  const key = preference();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const size = readSize();
    if (size !== 100) root.style.fontSize = size + "%";
    return () => { root.style.removeProperty("font-size"); };
  }, [key]);
}
