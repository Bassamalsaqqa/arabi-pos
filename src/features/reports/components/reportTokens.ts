import type { PaymentMethod } from "@/types";

/**
 * Semantic color bindings matching kit `design/colors.hsl.css`.
 * Using CSS variable references with kit HSL fallbacks lets the parent's
 * light and `.dark` tokens take effect seamlessly while keeping chart series
 * and tender mixes semantically consistent even for custom shop themes.
 */
export const arabiColors = {
  rail: "hsl(var(--arabi-rail, 252.86 31.82% 17.25%))",
  railText: "hsl(var(--arabi-rail-text, 251.43 91.30% 95.49%))",
  lime: "hsl(var(--arabi-lime, 88.04 91.45% 77.06%))",
  well: "hsl(var(--arabi-well, 228.00 23.81% 95.88%))",
  tint: "hsl(var(--arabi-tint, 253.64 100.00% 95.69%))",
  purple: "hsl(var(--arabi-purple, 255.48 54.39% 44.71%))",
  mint: "hsl(var(--arabi-mint, 151.20 58.14% 91.57%))",
  green: "hsl(var(--arabi-green, 162.12 100.00% 20.39%))",
  pay: "hsl(var(--arabi-pay, 163.22 100.00% 23.14%))",
  honey: "hsl(var(--arabi-honey, 37.96 100.00% 90.39%))",
  warn: "hsl(var(--arabi-warn, 29.77 100.00% 26.08%))",
  rose: "hsl(var(--arabi-rose, 351.43 100.00% 95.88%))",
  red: "hsl(var(--arabi-red, 352.06 62.39% 42.75%))",
  sky: "hsl(var(--arabi-sky, 214.29 100.00% 94.51%))",
  blue: "hsl(var(--arabi-blue, 209.53 74.42% 33.73%))",
  selected: "hsl(var(--arabi-selected, 253.47 100.00% 90.39%))",
  onSelected: "hsl(var(--arabi-on-selected, 256.00 52.63% 22.35%))",
  chart1: "hsl(var(--arabi-chart-1, 254.12 55.74% 52.16%))", // Violet (card / default series)
  chart2: "hsl(var(--arabi-chart-2, 163.22 100.00% 23.14%))", // Emerald (cash / selected series)
  chart3: "hsl(var(--arabi-chart-3, 29.48 100.00% 33.92%))",  // Amber (on account)
  chart4: "hsl(var(--arabi-chart-4, 211.94 65.26% 37.25%))", // Blue (store credit)
} as const;

export type BadgeTone = "purple" | "mint" | "amber" | "blue" | "rose" | "selected";

export const badgeToneStyle: Record<BadgeTone, { backgroundColor: string; color: string }> = {
  purple: { backgroundColor: arabiColors.tint, color: arabiColors.purple },
  mint: { backgroundColor: arabiColors.mint, color: arabiColors.green },
  amber: { backgroundColor: arabiColors.honey, color: arabiColors.warn },
  blue: { backgroundColor: arabiColors.sky, color: arabiColors.blue },
  rose: { backgroundColor: arabiColors.rose, color: arabiColors.red },
  selected: { backgroundColor: arabiColors.selected, color: arabiColors.onSelected },
};

/** Consistent tender mix mapping per DESIGN.md: green cash, violet card, amber account, blue credit. */
export const tenderColor: Record<PaymentMethod, string> = {
  cash: arabiColors.chart2,
  card: arabiColors.chart1,
  debt: arabiColors.chart3,
  store_credit: arabiColors.chart4,
};

export const tenderBadgeTone: Record<PaymentMethod, BadgeTone> = {
  cash: "mint",
  card: "purple",
  debt: "amber",
  store_credit: "blue",
};

/** Plain Western two-decimal format without currency symbol for compact plot ticks. */
export function formatAxisAmount(amount: number): string {
  const fixed = Math.abs(amount).toFixed(2);
  return amount < 0 ? `-${fixed}` : fixed;
}
