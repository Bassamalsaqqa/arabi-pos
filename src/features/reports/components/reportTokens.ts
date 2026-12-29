import type { PaymentMethod } from "@/types";

export const arabiColors = {
  rail: "hsl(var(--arabi-rail))",
  railText: "hsl(var(--arabi-rail-text))",
  lime: "hsl(var(--arabi-lime))",
  well: "hsl(var(--arabi-well))",
  tint: "hsl(var(--arabi-tint))",
  purple: "hsl(var(--arabi-purple))",
  mint: "hsl(var(--arabi-mint))",
  green: "hsl(var(--arabi-green))",
  pay: "hsl(var(--arabi-pay))",
  honey: "hsl(var(--arabi-honey))",
  warn: "hsl(var(--arabi-warn))",
  rose: "hsl(var(--arabi-rose))",
  red: "hsl(var(--arabi-red))",
  sky: "hsl(var(--arabi-sky))",
  blue: "hsl(var(--arabi-blue))",
  selected: "hsl(var(--arabi-selected))",
  onSelected: "hsl(var(--arabi-on-selected))",
  chart1: "hsl(var(--arabi-chart-1))", // Violet (card / default series)
  chart2: "hsl(var(--arabi-chart-2))", // Emerald (cash / selected series)
  chart3: "hsl(var(--arabi-chart-3))",  // Amber (on account)
  chart4: "hsl(var(--arabi-chart-4))", // Blue (store credit)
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
