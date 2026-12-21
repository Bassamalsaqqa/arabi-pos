import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { ReceiptFilters, SalesRangeReport } from "@/types";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";

const tabs = ["products", "categories", "hours", "cashiers", "discountReasons"] as const;
type Group = typeof tabs[number];
type Row = { label: string; quantity?: string; info: string; value: number; filter?: ReceiptFilters };

export function ReportBreakdowns({ report }: { report: SalesRangeReport }) {
  const { t, locale, dir } = useI18n();
  const money = useMoney();
  const [limit, setLimit] = useState(8);
  const { from, to } = report.range;
  function records(group: Group): Row[] {
    switch (group) {
      case "products":
      case "categories": return report[group].slice(0, limit).map(row => ({
        label: catalogName(row, locale) || t("figures.uncategorized"),
        quantity: row.quantity != null && row.unit ? formatQuantity(row.quantity, row.unit, locale)
          + (row.unit === "piece" || row.unit === "box" ? " " + t(`products.unit.${row.unit}`) : "") : undefined,
        info: row.margin != null ? t("figures.margin") + " " + money(row.margin) : "",
        value: row.sales, filter: row.id ? { [group === "products" ? "productId" : "categoryId"]: row.id } : undefined,
      }));
      case "hours": return report.hours.map(row => ({ label: t("figures.time", { hour: row.hour }),
        info: t("figures.orderCount", { count: row.orders }), value: row.sales }));
      case "cashiers": return report.cashiers.map(row => ({
        label: row.name || t("figures.unknownUser"), value: row.sales, filter: { cashierId: row.cashierId },
        info: [t("figures.orderCount", { count: row.orders }), t("figures.refundCount", { count: row.refunds }),
          row.discountAmount > 0 && t("figures.discount") + " " + money(row.discountAmount)].filter(Boolean).join(" · "),
      }));
      case "discountReasons": return report.discounts.map(row => ({
        label: row.reasonCode === "unclassified" ? t("figures.unknown") : t(`discount.reason.${row.reasonCode}`),
        info: row.count == null ? "" : String(row.count), value: row.amount,
      }));
    }
  }
  const [group, setGroup] = useState<Group>("products");
  const rows = records(group);
  const count = group === "discountReasons" ? report.discounts.length : report[group].length;
  return <section className="space-y-3">
    <h2 className="text-lg font-bold">{t("figures.trend")}</h2>
    <Tabs dir={dir} value={group} onValueChange={value => { setGroup(value as Group); setLimit(8); }}>
      <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-5">
        {tabs.map(tab => <TabsTrigger key={tab} value={tab} className="min-h-11 whitespace-normal px-2 last:col-span-2 sm:last:col-span-1">{t(`figures.${tab}`)}</TabsTrigger>)}
      </TabsList>
      <TabsContent value={group} className="rounded-2xl border bg-card px-4">
        {!rows.length ? <p className="py-6 text-muted-foreground">{t("figures.emptyBreakdown")}</p> : <ul className="divide-y">
          {rows.slice(0,limit).map(({label, quantity, info, value, filter}, index) => {
            const display = <>
              <span className="min-w-0 break-words font-semibold">{label}
                {(quantity || info) && <span className="mt-0.5 block text-sm font-normal text-muted-foreground">
                  {quantity && <bdi dir="ltr">{quantity}</bdi>}{quantity && info && " · "}{info}
                </span>}
              </span>
              <bdi className="num ms-auto font-semibold">{money(value)}</bdi>
              {filter && <ChevronRight className="size-4 shrink-0 rtl:rotate-180" />}
            </>;
            return <li key={index}>{filter
              ? <Link to={receiptLink({ from, to, kind: "posted", ...filter })} className="flex min-h-12 items-center gap-3 py-3 hover:text-primary">{display}</Link>
              : <div className="flex min-h-12 items-center justify-between gap-3 py-3">{display}</div>}</li>;
          })}
        </ul>}
        {count > limit && <Button variant="ghost" className="mb-2 w-full" onClick={() => setLimit(current => current + 40)}>{t("figures.showMore")}</Button>}
      </TabsContent>
    </Tabs>
  </section>;
}
