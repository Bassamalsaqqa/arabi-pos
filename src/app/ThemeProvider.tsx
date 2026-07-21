import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "@/app/StoreProvider";
import { useColorMode } from "@/app/ColorModeProvider";
import type { StoreAppearanceSettings } from "@/types";
import { scopedPreferenceKey } from "@/services/preferences";

export type ThemeSettings = StoreAppearanceSettings;

export const DEFAULT_THEME: ThemeSettings = {
  primary: "234 70% 56%",
  primaryGlow: "234 80% 66%",
  primarySoft: "234 90% 95%",
  accent: "262 70% 60%",
  accentForeground: "0 0% 100%",
  accentSoft: "262 80% 96%",
  sidebarBackground: "222 30% 10%",
  sidebarForeground: "220 16% 90%",
  sidebarMutedForeground: "220 12% 68%",
  sidebarActiveBackground: "234 40% 22%",
  sidebarActiveForeground: "0 0% 100%",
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
    id: "indigo",
    labelAr: "نيلي",
    labelEn: "Indigo",
    theme: {
      ...DEFAULT_THEME,
      primary: "243 75% 55%",
      primaryGlow: "243 80% 65%",
      primarySoft: "243 90% 96%",
      accent: "248 90% 60%",
      accentForeground: "0 0% 100%",
      accentSoft: "248 100% 96%",
      sidebarBackground: "240 30% 12%",
      sidebarForeground: "220 16% 92%",
      sidebarMutedForeground: "220 12% 70%",
      sidebarActiveBackground: "240 25% 18%",
      sidebarActiveForeground: "0 0% 100%",
    },
  },
  {
    id: "rose",
    labelAr: "وردي",
    labelEn: "Rose",
    theme: {
      ...DEFAULT_THEME,
      primary: "346 77% 49%",
      primaryGlow: "346 85% 60%",
      primarySoft: "346 90% 96%",
      accent: "346 82% 58%",
      accentForeground: "0 0% 100%",
      accentSoft: "346 100% 96%",
      sidebarBackground: "340 25% 14%",
      sidebarForeground: "220 16% 94%",
      sidebarMutedForeground: "220 10% 72%",
      sidebarActiveBackground: "340 20% 20%",
      sidebarActiveForeground: "0 0% 100%",
    },
  },
  {
    id: "emerald",
    labelAr: "زمردي",
    labelEn: "Emerald",
    theme: {
      ...DEFAULT_THEME,
      primary: "152 70% 38%",
      primaryGlow: "152 70% 48%",
      primarySoft: "152 80% 94%",
      accent: "158 84% 44%",
      accentForeground: "0 0% 100%",
      accentSoft: "158 85% 95%",
      sidebarBackground: "160 30% 11%",
      sidebarForeground: "220 16% 92%",
      sidebarMutedForeground: "220 10% 70%",
      sidebarActiveBackground: "160 25% 17%",
      sidebarActiveForeground: "0 0% 100%",
    },
  },
  {
    id: "amber",
    labelAr: "كهرماني",
    labelEn: "Amber",
    theme: {
      ...DEFAULT_THEME,
      primary: "32 95% 50%",
      primaryGlow: "32 95% 60%",
      primarySoft: "32 100% 94%",
      accent: "28 96% 55%",
      accentForeground: "30 50% 12%",
      accentSoft: "28 100% 95%",
      sidebarBackground: "25 30% 13%",
      sidebarForeground: "220 16% 92%",
      sidebarMutedForeground: "220 10% 72%",
      sidebarActiveBackground: "25 25% 19%",
      sidebarActiveForeground: "0 0% 100%",
    },
  },
  {
    id: "slate",
    labelAr: "رمادي",
    labelEn: "Slate",
    theme: {
      ...DEFAULT_THEME,
      primary: "215 28% 35%",
      primaryGlow: "215 28% 45%",
      primarySoft: "215 25% 94%",
      accent: "215 16% 46%",
      accentForeground: "0 0% 100%",
      accentSoft: "215 30% 95%",
      sidebarBackground: "220 16% 18%",
      sidebarForeground: "220 14% 92%",
      sidebarMutedForeground: "220 8% 68%",
      sidebarActiveBackground: "220 15% 24%",
      sidebarActiveForeground: "0 0% 100%",
    },
  },
];

const LS_KEY = "pos.theme.v2";

function softFromHsl(hsl: string, darkLightness = 18): string {
  // Expects "H S% L%" — replace L with darkLightness.
  const parts = hsl.trim().split(/\s+/);
  if (parts.length >= 3) return `${parts[0]} ${parts[1]} ${darkLightness}%`;
  return hsl;
}

function applyToRoot(theme: ThemeSettings) {
  const r = document.documentElement;
  const isDark = r.classList.contains("dark");

  r.style.setProperty("--primary", theme.primary);
  r.style.setProperty("--primary-glow", theme.primaryGlow);
  // In dark mode derive a dark "soft" so it stays a dark tinted surface
  // (the light primarySoft from presets would otherwise blast white).
  r.style.setProperty(
    "--primary-soft",
    isDark ? softFromHsl(theme.primary, 18) : theme.primarySoft,
  );
  r.style.setProperty("--ring", theme.primary);
  r.style.setProperty("--accent", theme.accent);
  r.style.setProperty("--accent-foreground", theme.accentForeground);
  r.style.setProperty(
    "--accent-soft",
    isDark ? softFromHsl(theme.accent, 18) : theme.accentSoft,
  );
  // Only override sidebar tokens in dark mode — light mode keeps the
  // mode-driven light sidebar palette defined in index.css.
  const sidebarProps = [
    "--sidebar-background",
    "--sidebar-foreground",
    "--sidebar-muted-foreground",
    "--sidebar-active-background",
    "--sidebar-active-foreground",
    "--sidebar-accent",
    "--sidebar-accent-foreground",
    "--sidebar-border",
    "--sidebar-primary",
    "--sidebar-ring",
  ];
  if (isDark) {
    r.style.setProperty("--sidebar-background", theme.sidebarBackground);
    r.style.setProperty("--sidebar-foreground", theme.sidebarForeground);
    r.style.setProperty("--sidebar-muted-foreground", theme.sidebarMutedForeground);
    r.style.setProperty("--sidebar-active-background", theme.sidebarActiveBackground);
    r.style.setProperty("--sidebar-active-foreground", theme.sidebarActiveForeground);
    r.style.setProperty("--sidebar-accent", theme.sidebarActiveBackground);
    r.style.setProperty("--sidebar-accent-foreground", theme.sidebarActiveForeground);
    r.style.setProperty("--sidebar-border", theme.sidebarActiveBackground);
    r.style.setProperty("--sidebar-primary", theme.primaryGlow);
    r.style.setProperty("--sidebar-ring", theme.primaryGlow);
  } else {
    sidebarProps.forEach((p) => r.style.removeProperty(p));
  }
  r.style.setProperty(
    "--gradient-primary",
    `linear-gradient(135deg, hsl(${theme.primary}), hsl(${theme.primaryGlow}))`,
  );
  r.style.setProperty(
    "--gradient-accent",
    `linear-gradient(135deg, hsl(${theme.accent}), hsl(${theme.primaryGlow}))`,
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
  const { resolved } = useColorMode();
  const [theme, setThemeState] = useState<ThemeSettings>(() => {
    if (typeof window === "undefined") return DEFAULT_THEME;
    try {
      const raw = localStorage.getItem(scopedPreferenceKey(LS_KEY));
      if (raw) return { ...DEFAULT_THEME, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return DEFAULT_THEME;
  });

  useEffect(() => {
    const next = store?.settings?.appearance ?? store?.theme;
    if (next) setThemeState({ ...DEFAULT_THEME, ...next });
  }, [store?.settings?.appearance, store?.theme]);

  useEffect(() => {
    applyToRoot(theme);
    try {
      localStorage.setItem(scopedPreferenceKey(LS_KEY), JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme, resolved]);

  const setTheme = useCallback((next: ThemeSettings) => setThemeState(next), []);
  const applyPreset = useCallback((id: string) => {
    const preset = THEME_PRESETS.find((item) => item.id === id);
    if (preset) setThemeState(preset.theme);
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
