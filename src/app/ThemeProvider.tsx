import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useStore } from "@/app/StoreProvider";
import { useColorMode } from "@/app/ColorModeProvider";
import type { StoreAppearanceSettings } from "@/types";
import { scopedPreferenceKey } from "@/services/preferences";
import { brandTextColor, ensureReadableThemeText, sanitizeThemeSettings } from "@/utils/theme";

export type ThemeSettings = StoreAppearanceSettings;

export const DEFAULT_THEME: ThemeSettings = {
  primary: "254 56% 52%",
  primaryGlow: "253 66% 56%",
  primarySoft: "254 100% 96%",
  accent: "255 54% 45%",
  accentForeground: "0 0% 100%",
  accentSoft: "254 100% 96%",
  sidebarBackground: "253 32% 17%",
  sidebarForeground: "251 91% 95%",
  sidebarMutedForeground: "251 20% 79%",
  sidebarActiveBackground: "253 100% 90%",
  sidebarActiveForeground: "256 53% 22%",
};

const OLIVE: ThemeSettings = {
  primary: "158 64% 32%",
  primaryGlow: "166 62% 42%",
  primarySoft: "154 45% 94%",
  accent: "12 78% 56%",
  accentForeground: "220 25% 12%",
  accentSoft: "12 70% 95%",
  sidebarBackground: "220 18% 14%",
  sidebarForeground: "150 12% 94%",
  sidebarMutedForeground: "150 8% 70%",
  sidebarActiveBackground: "158 42% 24%",
  sidebarActiveForeground: "0 0% 100%",
};

export interface ThemePreset {
  id: string;
  labelAr: string;
  labelEn: string;
  theme: ThemeSettings;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "arabi", labelAr: "عربي", labelEn: "Arabi", theme: DEFAULT_THEME },
  { id: "olive", labelAr: "زيتوني عصري", labelEn: "Modern olive", theme: OLIVE },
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

  // Stored values must satisfy the integer HSL API. Use the precise design
  // pairs only for untouched Arabi colors, leaving edited pairs intact.
  const preset = (Object.keys(DEFAULT_THEME) as (keyof ThemeSettings)[]).every(key => theme[key] === DEFAULT_THEME[key]);
  const primaryText = brandTextColor(theme.primary, isDark);
  r.style.setProperty("--primary", preset ? "var(--arabi-brand)" : theme.primary);
  r.style.setProperty("--primary-text", preset ? "var(--arabi-purple)" : primaryText);
  r.style.setProperty("--primary-foreground", preset ? "var(--arabi-on-brand)" : ensureReadableThemeText(theme.primary, "0 0% 100%"));
  r.style.setProperty("--primary-glow", theme.primaryGlow);
  // In dark mode derive a dark "soft" so it stays a dark tinted surface
  // (the light primarySoft from presets would otherwise blast white).
  r.style.setProperty(
    "--primary-soft",
    preset ? "var(--arabi-tint)" : isDark ? softFromHsl(theme.primary, 18) : theme.primarySoft,
  );
  r.style.setProperty("--ring", preset ? "var(--arabi-focus)" : primaryText);
  r.style.setProperty("--accent", theme.accent);
  r.style.setProperty("--accent-foreground", ensureReadableThemeText(theme.accent, theme.accentForeground));
  r.style.setProperty(
    "--accent-soft",
    isDark ? softFromHsl(theme.accent, 18) : theme.accentSoft,
  );
  // Explicit store branding applies in both modes so the saved sidebar
  // controls remain authoritative.
  r.style.setProperty("--sidebar-background", preset ? "var(--arabi-rail)" : theme.sidebarBackground);
  r.style.setProperty("--sidebar-foreground", ensureReadableThemeText(theme.sidebarBackground, theme.sidebarForeground));
  r.style.setProperty("--sidebar-muted-foreground", ensureReadableThemeText(theme.sidebarBackground, theme.sidebarMutedForeground));
  r.style.setProperty("--sidebar-active-background", theme.sidebarActiveBackground);
  const sidebarActiveForeground = ensureReadableThemeText(theme.sidebarActiveBackground, theme.sidebarActiveForeground);
  r.style.setProperty("--sidebar-active-foreground", sidebarActiveForeground);
  r.style.setProperty("--sidebar-accent", theme.sidebarActiveBackground);
  r.style.setProperty("--sidebar-accent-foreground", sidebarActiveForeground);
  r.style.setProperty("--sidebar-border", theme.sidebarActiveBackground);
  r.style.setProperty("--sidebar-primary", theme.primary);
  r.style.setProperty("--sidebar-primary-foreground", ensureReadableThemeText(theme.primary, "0 0% 100%"));
  r.style.setProperty("--sidebar-ring", theme.primaryGlow);
}

interface ThemeContextValue {
  theme: ThemeSettings;
  previewTheme: (draft?: ThemeSettings) => void;
  setTheme: (t: ThemeSettings) => void;
  applyPreset: (id: string) => void;
  reset: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { store } = useStore();
  const { resolved } = useColorMode();
  const [preview, previewTheme] = useState<ThemeSettings>();
  const [theme, setThemeState] = useState<ThemeSettings>(() => {
    if (typeof window === "undefined") return DEFAULT_THEME;
    try {
      const raw = localStorage.getItem(scopedPreferenceKey(LS_KEY));
      if (raw) return sanitizeThemeSettings(JSON.parse(raw), DEFAULT_THEME);
    } catch {
      // ignore
    }
    return DEFAULT_THEME;
  });

  useLayoutEffect(() => {
    const next = store?.settings?.appearance ?? store?.theme;
    setThemeState(next ? sanitizeThemeSettings(next, DEFAULT_THEME) : DEFAULT_THEME);
  }, [store?.settings?.appearance, store?.theme]);

  useLayoutEffect(() => {
    applyToRoot(preview ? sanitizeThemeSettings(preview, theme) : theme);
  }, [theme, resolved, preview]);

  useEffect(() => {
    try {
      localStorage.setItem(scopedPreferenceKey(LS_KEY), JSON.stringify(theme));
    } catch {
      // ignore
    }
  }, [theme]);

  const setTheme = useCallback((next: ThemeSettings) => setThemeState(sanitizeThemeSettings(next, DEFAULT_THEME)), []);
  const applyPreset = useCallback((id: string) => {
    const preset = THEME_PRESETS.find((item) => item.id === id);
    if (preset) setThemeState(preset.theme);
  }, []);
  const reset = useCallback(() => setThemeState(DEFAULT_THEME), []);

  const value = useMemo(() => ({ theme, previewTheme, setTheme, applyPreset, reset }), [theme, setTheme, applyPreset, reset]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
