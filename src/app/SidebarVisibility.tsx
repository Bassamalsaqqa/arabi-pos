import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { scopedPreferenceKey } from "@/services/preferences";

const STORAGE_KEY = "sidebar-visible";

interface SidebarVisibilityValue {
  visible: boolean;
  show: () => void;
  hide: () => void;
  toggle: () => void;
}

const Ctx = createContext<SidebarVisibilityValue | null>(null);

export function SidebarVisibilityProvider({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(scopedPreferenceKey(STORAGE_KEY)) !== "false";
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(scopedPreferenceKey(STORAGE_KEY), String(visible));
    } catch {
      /* ignore */
    }
  }, [visible]);

  const show = useCallback(() => setVisible(true), []);
  const hide = useCallback(() => setVisible(false), []);
  const toggle = useCallback(() => setVisible((v) => !v), []);

  return <Ctx.Provider value={{ visible, show, hide, toggle }}>{children}</Ctx.Provider>;
}

export function useSidebarVisibility(): SidebarVisibilityValue {
  const ctx = useContext(Ctx);
  if (!ctx) {
    // Fallback no-op so hook usage outside provider doesn't crash.
    return { visible: true, show: () => {}, hide: () => {}, toggle: () => {} };
  }
  return ctx;
}
