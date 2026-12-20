import type { CSSProperties } from "react";
import type { OnlineMenuAppearance } from "../types";

function luminance(value: string) {
  const rgb = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

export function readable(surface: string, preferred?: string) {
  const bg = luminance(surface);
  if (preferred) {
    const fg = luminance(preferred);
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) >= 4.5) return preferred;
  }
  return bg > 0.179 ? "#000000" : "#ffffff";
}

export function menuTheme(colors: OnlineMenuAppearance, dark: boolean): CSSProperties {
  const { primary, accent } = colors;
  const page = dark ? "#121814" : colors.background;
  const surface = dark ? "#1c241f" : colors.surface;
  const text = dark ? "#f5f8f5" : colors.text;
  return {
    "--page": page, "--page-ink": readable(page, text), "--surface": surface, "--ink": readable(surface, text),
    "--brand": primary, "--on-brand": readable(primary), "--tint": accent, "--on-tint": readable(accent),
    "--price": readable(surface, dark ? "#a9dfc1" : primary),
  } as CSSProperties;
}
