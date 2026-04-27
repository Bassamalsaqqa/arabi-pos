import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "@/app/StoreProvider";
import type { StoreThemeSettings } from "@/types";

/**
 * Lightweight theme customization.
 * Persists primary + sidebar HSL strings in localStorage and writes
 * them into the corresponding CSS variables on :root.
 *
 * Colors are stored as raw HSL component strings ("H S% L%") so they
 * plug straight into `hsl(var(--primary))` etc.
 */

export type ThemeSettings = StoreThemeSettings;

export const DEFAULT_THEME: ThemeSettings = {
  primary: "168 76% 36%",
  primaryGlow: "168 76% 46%",
  primarySoft: "168 70% 94%",
  sidebar: "222 36% 12%",
  sidebarAccent: "222 30% 18%",
  sidebarForeground: "0 0% 98%",
  sidebarAccentForeground: "0 0% 98%",
};

export interface ThemePreset {
  id: string;
  labelAr: string;
  labelEn: string;
  theme: ThemeSettings;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "teal", labelAr: "تركوازي (افتراضي)", labelEn: "Teal", theme: DEFAULT_THEME },
  {
    id: "indigo", labelAr: "نيلي", labelEn: "Indigo",
    theme: { ...DEFAULT_THEME, primary: "243 75% 55%", primaryGlow: "243 80% 65%", primarySoft: "243 90% 96%", sidebar: "240 30% 12%", sidebarAccent: "240 25% 18%" },
  },
  {
    id: "rose", labelAr: "وردي", labelEn: "Rose",
    theme: { ...DEFAULT_THEME, primary: "346 77% 49%", primaryGlow: "346 85% 60%", primarySoft: "346 90% 96%", sidebar: "340 25% 14%", sidebarAccent: "340 20% 20%" },
  },
  {
    id: "emerald", labelAr: "زمردي", labelEn: "Emerald",
    theme: { ...DEFAULT_THEME, primary: "152 70% 38%", primaryGlow: "152 70% 48%", primarySoft: "152 80% 94%", sidebar: "160 30% 11%", sidebarAccent: "160 25% 17%" },
  },
  {
    id: "amber", labelAr: "كهرماني", labelEn: "Amber",
    theme: { ...DEFAULT_THEME, primary: "32 95% 50%", primaryGlow: "32 95% 60%", primarySoft: "32 100% 94%", sidebar: "25 30% 13%", sidebarAccent: "25 25% 19%" },
  },
  {
    id: "slate", labelAr: "رمادي", labelEn: "Slate",
    theme: { ...DEFAULT_THEME, primary: "215 28% 35%", primaryGlow: "215 28% 45%", primarySoft: "215 25% 94%", sidebar: "220 16% 18%", sidebarAccent: "220 15% 24%" },
  },
];

const LS_KEY = "pos.theme";

function applyToRoot(theme: ThemeSettings) {
  const r = document.documentElement;
  r.style.setProperty("--primary", theme.primary);
  r.style.setProperty("--primary-glow", theme.primaryGlow);
  r.style.setProperty("--primary-soft", theme.primarySoft);
  r.style.setProperty("--ring", theme.primary);
  r.style.setProperty("--sidebar-background", theme.sidebar);
  r.style.setProperty("--sidebar-foreground", theme.sidebarForeground);
  r.style.setProperty("--sidebar-accent", theme.sidebarAccent);
  r.style.setProperty("--sidebar-accent-foreground", theme.sidebarAccentForeground);
  r.style.setProperty("--sidebar-border", theme.sidebarAccent);
  r.style.setProperty("--sidebar-primary", theme.primaryGlow);
  r.style.setProperty("--sidebar-ring", theme.primaryGlow);
  r.style.setProperty(
    "--gradient-primary",
    `linear-gradient(135deg, hsl(${theme.primary}), hsl(${theme.primaryGlow}))`,
  );
  r.style.setProperty(
    "--shadow-glow",
    `0 8px 32px -8px hsl(${theme.primary} / 0.35)`,
  );
}

interface ThemeContextValue {
  theme: ThemeSettings;
  setTheme: (t: ThemeSettings) => void;
  applyPreset: (id: string) => void;
  reset: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { store } = useStore();
  const [theme, setThemeState] = useState<ThemeSettings>(() => {
    if (typeof window === "undefined") return DEFAULT_THEME;
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) return { ...DEFAULT_THEME, ...JSON.parse(raw) };
    } catch {/* ignore */}
    return DEFAULT_THEME;
  });

  useEffect(() => {
    if (store?.theme) setThemeState({ ...DEFAULT_THEME, ...store.theme });
  }, [store?.theme]);

  useEffect(() => {
    applyToRoot(theme);
    try { localStorage.setItem(LS_KEY, JSON.stringify(theme)); } catch {/* ignore */}
  }, [theme]);

  const setTheme = useCallback((t: ThemeSettings) => setThemeState(t), []);
  const applyPreset = useCallback((id: string) => {
    const p = THEME_PRESETS.find((x) => x.id === id);
    if (p) setThemeState(p.theme);
  }, []);
  const reset = useCallback(() => setThemeState(DEFAULT_THEME), []);

  const value = useMemo(() => ({ theme, setTheme, applyPreset, reset }), [theme, setTheme, applyPreset, reset]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
