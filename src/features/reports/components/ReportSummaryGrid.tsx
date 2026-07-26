import { Receipt, RotateCcw, ShoppingCart, TrendingUp, WalletCards } from "lucide-react";
import { StatTile } from "@/components/PageHeader";
import { formatNumber, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { ReportSummary, ReportSummaryMetric } from "@/types";

export function ReportSummaryGrid({
  summary,
  changes,
}: {
  summary?: ReportSummary;
  changes?: Record<ReportSummaryMetric, number | null>;
}) {
  const { locale } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";
  const change = (metric: ReportSummaryMetric) => {
    const value = changes?.[metric];
    if (value === null || value === undefined) return arabic ? "لا توجد فترة سابقة" : "No prior baseline";
    const sign = value > 0 ? "+" : "";
    return `${sign}${formatNumber(value, locale, { maximumFractionDigits: 1 })}% ${arabic ? "عن الفترة السابقة" : "vs previous period"}`;
  };

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label={arabic ? "صافي المبيعات" : "Net sales"} value={money(summary?.netSales ?? 0)} hint={change("netSales")} icon={<TrendingUp className="h-4 w-4" />} tone="success" />
      <StatTile label={arabic ? "عدد الطلبات" : "Orders"} value={formatNumber(summary?.orderCount ?? 0, locale)} hint={change("orderCount")} icon={<ShoppingCart className="h-4 w-4" />} />
      <StatTile label={arabic ? "متوسط الطلب" : "Average order"} value={money(summary?.averageOrderValue ?? 0)} hint={change("averageOrderValue")} icon={<WalletCards className="h-4 w-4" />} tone="info" />
      <StatTile label={arabic ? "الربح التقديري" : "Estimated profit"} value={money(summary?.estimatedProfit ?? 0)} hint={change("estimatedProfit")} icon={<TrendingUp className="h-4 w-4" />} tone="info" />
      <StatTile label={arabic ? "إجمالي الخصومات" : "Discounts"} value={money(summary?.discountAmount ?? 0)} hint={change("discountAmount")} icon={<Receipt className="h-4 w-4" />} tone="warning" />
      <StatTile label={arabic ? "المرتجعات" : "Refunds"} value={`${formatNumber(summary?.refundCount ?? 0, locale)} · ${money(summary?.refundAmount ?? 0)}`} hint={change("refundAmount")} icon={<RotateCcw className="h-4 w-4" />} tone="destructive" />
      <StatTile label={arabic ? "المصروفات" : "Expenses"} value={money(summary?.expenseAmount ?? 0)} hint={change("expenseAmount")} icon={<Receipt className="h-4 w-4" />} tone="warning" />
      <StatTile label={arabic ? "هامش الربح" : "Gross margin"} value={money(summary?.grossMargin ?? 0)} hint={change("grossMargin")} icon={<TrendingUp className="h-4 w-4" />} />
    </div>
  );
}
