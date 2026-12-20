import { describe, expect, it } from "vitest";
import type { StoreAppearanceSettings } from "@/types";
import {
  brandTextColor,
  ensureReadableThemeText,
  parseThemeHsl,
  sanitizeThemeSettings,
  themeContrastIssues,
  themeContrastRatio,
} from "@/utils/theme";

const theme: StoreAppearanceSettings = {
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

describe("store theme safety", () => {
  it("accepts bounded HSL values and rejects CSS payloads", () => {
    expect(parseThemeHsl("360 100% 100%")).toEqual({ h: 360, s: 100, l: 100 });
    expect(parseThemeHsl("361 10% 10%")).toBeNull();
    expect(parseThemeHsl("url(javascript:alert(1))")).toBeNull();
  });

  it("falls back field-by-field for invalid persisted values", () => {
    const sanitized = sanitizeThemeSettings({ ...theme, primary: "invalid" }, theme);
    expect(sanitized.primary).toBe(theme.primary);
    expect(sanitized.accent).toBe(theme.accent);
  });

  it("keeps preset text contrast readable", () => {
    expect(themeContrastIssues(theme)).toEqual([]);
    expect(themeContrastRatio(theme.primary, "0 0% 100%")).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps custom action text legible even on mid-tone backgrounds", () => {
    for (let step = 0; step <= 100; step++) {
      for (const hue of [0, 60, 120, 180, 240, 300]) {
        const surface = `${hue} 65% ${step}%`;
        expect(themeContrastRatio(surface, ensureReadableThemeText(surface, surface))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("preserves usable price and link colors on both light and dark surfaces", () => {
    for (const hue of ["0 0% 0%", "0 0% 100%", theme.primary, theme.primaryGlow, "32 95% 50%", "243 75% 55%"]) {
      for (const dark of [true, false]) {
        for (const background of dark ? ["220 28% 8%", "220 22% 18%"] : ["0 0% 100%", "220 22% 94%"]) {
          expect(themeContrastRatio(background, brandTextColor(hue, dark))).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("corrects unreadable custom text colors", () => {
    const foreground = ensureReadableThemeText("0 0% 95%", "0 0% 100%");
    expect(foreground).toBe("220 25% 12%");
    expect(themeContrastRatio("0 0% 95%", foreground)).toBeGreaterThanOrEqual(4.5);
  });
});
