import { useState } from "react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { ReceiptFilters, SalesRangeReport } from "@/types";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { ReportRow } from "./ReportRow";
import { SalesChart, type ChartDatum } from "./SalesChart";

const tabs = ["products", "categories", "hours", "cashiers", "discountReasons"] as const;
type Group = (typeof tabs)[number];
type Row = {
  key: string;
  label: string;
  quantity?: string;
  info: string;
  value: number;
  filter?: ReceiptFilters;
};

export function ReportBreakdowns({ report }: { report: SalesRangeReport }) {
  const { t, locale, dir } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const { abilities } = useAuth();
  const canSell = hasAbility(abilities, "pos.sell");
  const [limit, setLimit] = useState(8);
  const [group, setGroup] = useState<Group>("products");
  const [mode, setMode] = useState<"list" | "chart">("list");
  const { from, to } = report.range;

  function records(targetGroup: Group): Row[] {
    switch (targetGroup) {
      case "products":
      case "categories":
        return (report[targetGroup] ?? []).slice(0, limit).map((row, i) => ({
          key: `${targetGroup}-${row.id ?? i}`,
          label: catalogName(row, locale) || t("figures.uncategorized"),
          quantity:
            row.quantity != null && row.unit
              ? formatQuantity(row.quantity, row.unit, locale) +
                (row.unit === "piece" || row.unit === "box"
                  ? " " + t(`products.unit.${row.unit}`)
                  : "")
              : undefined,
          info: row.margin != null ? t("figures.margin") + " " + money(row.margin) : "",
          value: row.sales,
          filter: row.id
            ? { [targetGroup === "products" ? "productId" : "categoryId"]: row.id }
            : undefined,
        }));
      case "hours":
        return (report.hours ?? []).map((row) => ({
          key: `hour-${row.hour}`,
          label: t("figures.time", { hour: row.hour }),
          info: t("figures.orderCount", { count: row.orders }),
          value: row.sales,
        }));
      case "cashiers":
        return (report.cashiers ?? []).map((row) => ({
          key: `cashier-${row.cashierId}`,
          label: row.name || t("figures.unknownUser"),
          value: row.sales,
          filter: { cashierId: row.cashierId },
          info: [
            t("figures.orderCount", { count: row.orders }),
            t("figures.refundCount", { count: row.refunds }),
            row.discountAmount > 0 && t("figures.discount") + " " + money(row.discountAmount),
          ]
            .filter(Boolean)
            .join(" · "),
        }));
      case "discountReasons":
        return (report.discounts ?? []).map((row, i) => ({
          key: `discount-${row.reasonCode}-${i}`,
          label:
            row.reasonCode === "unclassified"
              ? t("figures.unknown")
              : t(`discount.reason.${row.reasonCode}`),
          info: row.count == null ? "" : String(row.count),
          value: row.amount,
        }));
    }
  }

  const rows = records(group);
  const count =
    group === "discountReasons"
      ? (report.discounts ?? []).length
      : (report[group] ?? []).length;

  const chartData: ChartDatum[] = rows.map((row) => ({
    key: row.key,
    label: group === "hours" ? row.label.replace(/^[^0-9]+/, "").slice(0, 5) || row.label : row.label,
    fullLabel: row.label,
    value: row.value,
    detail: [row.quantity, row.info].filter(Boolean).join(" · ") || undefined,
    to: canSell && row.filter ? receiptLink({ from, to, kind: "posted", ...row.filter }) : undefined,
  }));

  return (
    <section className="space-y-3" aria-label={t("figures.trend")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{t("figures.trend")}</h2>
        <div
          role="group"
          aria-label={ar ? "نمط العرض" : "View mode"}
          className="inline-flex items-center gap-1 rounded-xl bg-muted p-1"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={mode === "list"}
            onClick={() => setMode("list")}
            className={
              mode === "list"
                ? "min-h-11 rounded-lg bg-card px-3 text-sm font-semibold text-foreground shadow-sm"
                : "min-h-11 rounded-lg px-3 text-sm font-semibold text-muted-foreground"
            }
          >
            {ar ? "قائمة" : "List"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={mode === "chart"}
            onClick={() => setMode("chart")}
            className={
              mode === "chart"
                ? "min-h-11 rounded-lg bg-card px-3 text-sm font-semibold text-foreground shadow-sm"
                : "min-h-11 rounded-lg px-3 text-sm font-semibold text-muted-foreground"
            }
          >
            {ar ? "رسم بياني" : "Chart"}
          </Button>
        </div>
      </div>

      <Tabs
        dir={dir}
        value={group}
        onValueChange={(value) => {
          setGroup(value as Group);
          setLimit(8);
        }}
      >
        <TabsList
          aria-label={t("figures.trend")}
          className="grid h-auto w-full grid-cols-2 items-stretch gap-1 rounded-2xl p-1 sm:grid-cols-5"
        >
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab}
              value={tab}
              className="min-h-11 whitespace-normal rounded-xl px-2 font-semibold last:col-span-2 sm:last:col-span-1"
            >
              {t(`figures.${tab}`)}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value={group} className="mt-3">
          {mode === "chart" ? (
            <SalesChart
              title={t(`figures.${group}`)}
              data={chartData}
              emptyMessage={t("figures.emptyBreakdown")}
              orientation={group === "hours" ? "vertical" : "horizontal"}
            />
          ) : (
            <div className="rounded-2xl border border-border/70 bg-card px-4 py-1 sm:px-5">
              {!rows.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("figures.emptyBreakdown")}
                </p>
              ) : (
                <ul className="divide-y">
                  {rows.slice(0, limit).map(({ key, label, quantity, info, value, filter }) => (
                    <ReportRow
                      key={key}
                      to={
                        canSell && filter
                          ? receiptLink({ from, to, kind: "posted", ...filter })
                          : undefined
                      }
                      value={money(value)}
                      valueTone={value < 0 ? "negative" : "default"}
                      label={
                        <>
                          <bdi className="font-semibold">{label}</bdi>
                          {(quantity || info) && (
                            <span className="mt-0.5 block text-sm text-muted-foreground">
                              {quantity && <bdi dir="ltr">{quantity}</bdi>}
                              {quantity && info && " · "}
                              {info}
                            </span>
                          )}
                        </>
                      }
                    />
                  ))}
                </ul>
              )}
              {count > limit && (
                <Button
                  variant="ghost"
                  className="mb-2 min-h-11 w-full rounded-xl font-semibold"
                  onClick={() => setLimit((current) => current + 40)}
                >
                  {t("figures.showMore")}
                </Button>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}
