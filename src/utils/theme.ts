import type { StoreAppearanceSettings } from "@/types";

export type HslColor = { h: number; s: number; l: number };

const HSL_PATTERN = /^\s*(\d{1,3}(?:\.\d+)?)\s+(\d{1,3}(?:\.\d+)?)%\s+(\d{1,3}(?:\.\d+)?)%\s*$/;

export function parseThemeHsl(value: string): HslColor | null {
  const match = HSL_PATTERN.exec(value);
  if (!match) return null;
  const color = { h: Number(match[1]), s: Number(match[2]), l: Number(match[3]) };
  return color.h <= 360 && color.s <= 100 && color.l <= 100 ? color : null;
}

export function sanitizeThemeSettings(
  value: Partial<StoreAppearanceSettings> | null | undefined,
  fallback: StoreAppearanceSettings,
): StoreAppearanceSettings {
  const output = { ...fallback };
  for (const key of Object.keys(output) as Array<keyof StoreAppearanceSettings>) {
    const candidate = value?.[key];
    if (typeof candidate === "string" && parseThemeHsl(candidate)) output[key] = candidate.trim();
  }
  return output;
}

function channel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(value: string): number {
  const color = parseThemeHsl(value);
  if (!color) return 0;
  const s = color.s / 100;
  const l = color.l / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const segment = ((color.h % 360) + 360) % 360 / 60;
  const x = chroma * (1 - Math.abs((segment % 2) - 1));
  const [r1, g1, b1] = segment < 1 ? [chroma, x, 0]
    : segment < 2 ? [x, chroma, 0]
      : segment < 3 ? [0, chroma, x]
        : segment < 4 ? [0, x, chroma]
          : segment < 5 ? [x, 0, chroma]
            : [chroma, 0, x];
  const m = l - chroma / 2;
  return 0.2126 * channel((r1 + m) * 255) + 0.7152 * channel((g1 + m) * 255) + 0.0722 * channel((b1 + m) * 255);
}

export function themeContrastRatio(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const LIGHT_TEXT = "0 0% 100%";
const DARK_TEXT = "220 25% 12%";

export function ensureReadableThemeText(background: string, preferred: string, minimum = 4.5): string {
  if (parseThemeHsl(preferred) && themeContrastRatio(background, preferred) >= minimum) return preferred;
  return themeContrastRatio(background, LIGHT_TEXT) >= themeContrastRatio(background, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT;
}

export function themeContrastIssues(theme: StoreAppearanceSettings): string[] {
  const checks: Array<[string, string, string, number]> = [
    ["primary", theme.primary, LIGHT_TEXT, 4.5],
    ["accent", theme.accent, theme.accentForeground, 4.5],
    ["sidebar", theme.sidebarBackground, theme.sidebarForeground, 4.5],
    ["sidebarMuted", theme.sidebarBackground, theme.sidebarMutedForeground, 3],
    ["sidebarActive", theme.sidebarActiveBackground, theme.sidebarActiveForeground, 4.5],
  ];
  return checks.filter(([, background, foreground, minimum]) => themeContrastRatio(background, foreground) < minimum).map(([key]) => key);
}
