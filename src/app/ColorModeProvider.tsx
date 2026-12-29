import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

export type ColorMode = "light" | "dark" | "system";
export type ResolvedColorMode = "light" | "dark";

const LS_KEY = "pos.colorMode";

function readStored(): ColorMode {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    /* ignore */
  }
  return "system";
}

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function resolve(mode: ColorMode): ResolvedColorMode {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

function apply(resolved: ResolvedColorMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

interface ColorModeContextValue {
  mode: ColorMode;
  resolved: ResolvedColorMode;
  setMode: (m: ColorMode) => void;
  toggle: () => void;
}

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ColorMode>(() => {
    const initial = readStored();
    apply(resolve(initial));
    return initial;
  });
  const [resolved, setResolved] = useState<ResolvedColorMode>(() => resolve(mode));

  useLayoutEffect(() => {
    const next = resolve(mode);
    setResolved(next);
    apply(next);
    try {
      window.localStorage.setItem(LS_KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  // Listen to OS changes when mode === "system"
  useEffect(() => {
    if (mode !== "system" || typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      const next: ResolvedColorMode = mq.matches ? "dark" : "light";
      setResolved(next);
      apply(next);
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [mode]);

  const setMode = useCallback((m: ColorMode) => setModeState(m), []);
  const toggle = useCallback(
    () => setModeState((prev) => (resolve(prev) === "dark" ? "light" : "dark")),
    [],
  );

  const value = useMemo(() => ({ mode, resolved, setMode, toggle }), [mode, resolved, setMode, toggle]);
  return <ColorModeContext.Provider value={value}>{children}</ColorModeContext.Provider>;
}

export function useColorMode() {
  const ctx = useContext(ColorModeContext);
  if (!ctx) throw new Error("useColorMode must be used within ColorModeProvider");
  return ctx;
}
