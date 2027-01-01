import { useMerchantReturn } from "@/hooks/merchantReads";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { BusinessDates } from "@/components/BusinessDates";
import { CsvExport, type CsvChoice } from "@/components/CsvExport";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { runtimeConfig } from "@/config/env";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { SalesRangeReport } from "@/types";
import { isRangeValid, periodDates, type Period } from "@/utils/storeTime";
import { EntriesDialog } from "./components/EntriesDialog";
import { ExceptionInbox } from "./components/ExceptionInbox";
import { ProfitStatement } from "./components/ProfitStatement";
import { ReportBreakdowns } from "./components/ReportBreakdowns";
import { Balances, ReportSummaryGrid } from "./components/ReportSummaryGrid";
import { SalesChart, type ChartDatum } from "./components/SalesChart";
import { TenderMixCard } from "./components/TenderMixCard";
import { Comparison, TradingStatement } from "./components/TradingStatement";

function buildPrimaryChart(
  report: SalesRangeReport,
  locale: "ar" | "en",
  t: ReturnType<typeof useI18n>["t"],
): {
  title: string;
  subtitle: string;
  data: ChartDatum[];
  orientation: "vertical" | "horizontal";
  emptyMessage: string;
} | null {
  const ar = locale === "ar";
  const hours = report.hours ?? [];

  if (hours.length > 0) {
    return {
      title: ar ? "المبيعات حسب الساعة" : "Sales by hour",
      subtitle: ar
        ? "الساعات المسجلة فعليًا فقط ضمن الفترة المحددة"
        : "Recorded active hours only within this period",
      orientation: "vertical",
      emptyMessage: t("figures.emptyBreakdown"),
      data: hours.map((row) => ({
        key: `hour-${row.hour}`,
        label: row.hour.slice(0, 5),
        fullLabel: t("figures.time", { hour: row.hour }),
        value: row.sales,
        detail: t("figures.orderCount", { count: row.orders }),
      })),
    };
  }

  return null;
}

export default function ReportsPage() {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const client = useQueryClient();
  useMerchantReturn();
  const [params, update] = useSearchParams();
  const { zone, day } = useBusinessDay();
  const period = params.get("period");
  const entries = params.get("entries");
  const preset: Period =
    params.has("from") || params.has("to")
      ? "custom"
      : period === "week" || period === "month"
        ? period
        : "today";
  const custom = { from: params.get("from") ?? day, to: params.get("to") ?? day };
  const waiting = !day && !(params.has("from") && params.has("to"));
  const range = waiting ? custom : periodDates(preset, day, custom);
  const { from, to } = range;
  const valid = isRangeValid(range);

  const query = useQuery({
    queryKey: ["reports", "range", from, to],
    queryFn: ({ signal }) => api.reports.range(from, to, signal),
    enabled: valid,
    staleTime: 0,
    retry: false,
  });

  const report = valid && query.isSuccess && query.fetchStatus === "idle" ? query.data : null;
  const s = report?.summary;
  const noTrade =
    s &&
    !(
      s.orderCount ||
      s.refundCount ||
      s.voidCount ||
      s.expenseCount ||
      s.collectionCount ||
      s.supplierPaymentCount ||
      s.supplierPayments
    );

  const inventoryActivity = report?.hasInventoryAdjustments || s?.inventoryLosses !== 0;
  const choices: CsvChoice[] = [{ label: t("file.summary"), description: t("figures.exportNote"), download: () => api.reports.rangeCsv(from, to) }];
  if (runtimeConfig.apiMode === "remote") {
    choices.push(
      { label: t("file.postings"), download: () => api.reports.accountantCsv(from, to) },
      { label: t("file.controls"), download: () => api.reports.accountantCsv(from, to, true) },
    );
  }

  const primaryChart = report ? buildPrimaryChart(report, locale, t) : null;

  return (
    <PageContainer>
      <div className="page-grid">
        <PageHeader
          title={t("reports.title")}
          divider={false}
          subtitle={
            !waiting &&
            preset !== "custom" && (
              <>
                <bdi>{formatDate(from, locale)}</bdi>
                {to !== from && (
                  <>
                    {" "}
                    – <bdi>{formatDate(to, locale)}</bdi>
                  </>
                )}
              </>
            )
          }
          actions={
            <>
              <div className="min-w-0 max-w-full">
                {!waiting && (
                  <BusinessDates
                    period={preset}
                    options={["today", "week", "month", "custom"]}
                    range={range}
                    onChange={(value) => update({ ...value }, { replace: true })}
                    onPeriod={(nextPeriod) =>
                      update(
                        nextPeriod === "custom" ? { ...range } : { period: nextPeriod },
                        { replace: true },
                      )
                    }
                  />
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 rounded-xl font-semibold max-sm:gap-1 max-sm:px-1.5"
                disabled={!valid || query.isFetching}
                onClick={() => {
                  void query.refetch();
                  void client.invalidateQueries({ queryKey: ["session"] });
                }}
              >
                <RefreshCw aria-hidden />
                {t("figures.refresh")}
              </Button>
              <CsvExport choices={choices} disabled={!report || query.isFetching} />
            </>
          }
        />

        {(waiting || valid) && !report && <QueryState query={query} />}

        {report && (
          <>
            {noTrade && !inventoryActivity && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card px-4 py-3">
                <p role="status" className="flex-1 text-sm font-semibold">
                  {t("figures.empty")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 rounded-xl font-semibold"
                  onClick={() => update({ period: preset === "month" ? "today" : "month" })}
                >
                  {t(preset === "month" ? "figures.showToday" : "figures.showMonth")}
                </Button>
              </div>
            )}

            <div className="space-y-3">
              <ReportSummaryGrid
                summary={report.summary}
                period={range}
                zone={zone}
                live={!!report.current}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                {!noTrade && <Comparison report={report} />}
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  {!zone
                    ? t("common.loading")
                    : t("figures.updated", { at: formatDateTime(report.asOf, locale, zone) })}
                </p>
              </div>
            </div>

            {noTrade && inventoryActivity && <ProfitStatement summary={report.summary} />}
            {report.current && <Balances current={report.current} />}

            {!noTrade && (primaryChart ? (
              <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)]">
                <SalesChart
                  title={primaryChart.title}
                  subtitle={primaryChart.subtitle}
                  data={primaryChart.data}
                  orientation={primaryChart.orientation}
                  emptyMessage={primaryChart.emptyMessage}
                />
                <TenderMixCard report={report} />
              </div>
            ) : <TenderMixCard report={report} />)}

            <ExceptionInbox key={from + "/" + to} {...report.exceptions} zone={zone} />

            {!noTrade && (
              <section
                aria-label={ar ? "التفاصيل المحاسبية" : "Detailed breakdown"}
                className="space-y-6 border-t border-border/70 pt-6"
              >
                <div className="space-y-1">
                  <h2 className="text-xl font-bold leading-snug">
                    {ar ? "التفاصيل المحاسبية" : "Detailed breakdown"}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {ar
                      ? "تفصيل المبيعات، الحركات الأخرى، طرق الدفع والربح التقديري"
                      : "Itemized sales, other transactions, payment details, and profit estimate"}
                  </p>
                </div>
                <ReportBreakdowns key={from + to} report={report} />
                <TradingStatement report={report} />
              </section>
            )}
          </>
        )}
      </div>

      {valid &&
        (entries === "supplier" ||
          entries === "expense" ||
          entries === "collection" ||
          entries === "cash_collection") && (
          <EntriesDialog
            type={entries}
            from={from}
            to={to}
            zone={zone}
            close={() => {
              const next = new URLSearchParams(params);
              next.delete("entries");
              update(next, { replace: true, preventScrollReset: true });
            }}
          />
        )}
    </PageContainer>
  );
}
