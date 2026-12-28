import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { BusinessDates } from "@/components/BusinessDates";
import { isRangeValid, periodDates, type Period } from "@/utils/storeTime";
import { CsvExport } from "@/components/CsvExport";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { runtimeConfig } from "@/config/env";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { Balances, ReportSummaryGrid } from "./components/ReportSummaryGrid";
import { TradingStatement, Comparison } from "./components/TradingStatement";
import { ReportBreakdowns } from "./components/ReportBreakdowns";
import { EntriesDialog } from "./components/EntriesDialog";
import { ExceptionInbox } from "./components/ExceptionInbox";

export default function ReportsPage() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [params, update] = useSearchParams();
  const { zone, day } = useBusinessDay();
  const period = params.get("period");
  const entries = params.get("entries");
  const preset: Period = params.has("from") || params.has("to") ? "custom" : period === "week" || period === "month" ? period : "today";
  const custom = { from: params.get("from") ?? day, to: params.get("to") ?? day };
  const waiting = !day && !(params.has("from") && params.has("to"));
  const range = waiting ? custom : periodDates(preset, day, custom);
  const { from, to } = range;
  const valid = isRangeValid(range);
  const query = useQuery({
    queryKey: ["reports", "range", from, to],
    queryFn: ({ signal }) => api.reports.range(from, to, signal), enabled: valid, staleTime: 0, retry: false,
  });
  const report = valid && query.isSuccess ? query.data : null;
  const s = report?.summary;
  const empty = s && !(s.orderCount || s.refundCount || s.voidCount || s.expenseCount || s.collectionCount
    || s.supplierPaymentCount || s.supplierPayments);
  const choices = [{ label: t("file.summary"), download: () => api.reports.rangeCsv(from, to) }];
  if (runtimeConfig.apiMode === "remote") {
    choices.push({ label: t("file.postings"), download: () => api.reports.accountantCsv(from, to) },
      { label: t("file.controls"), download: () => api.reports.accountantCsv(from, to, true) });
  }
  return <PageContainer>
    <div className="page-grid">
      <PageHeader title={t("reports.title")} divider={false}
        subtitle={!waiting && preset !== "custom" && <>
          <bdi>{formatDate(from, locale)}</bdi>{to !== from && <> – <bdi>{formatDate(to, locale)}</bdi></>}
        </>}
        actions={<>
          <div className="min-w-0 max-w-full">
            {!waiting && <BusinessDates period={preset} options={["today", "week", "month", "custom"]} range={range}
              onChange={value => update({ ...value }, { replace: true })}
              onPeriod={period => update(period === "custom" ? { ...range } : { period }, { replace: true })} />}
          </div>
          <Button variant="ghost" size="sm" disabled={!valid || query.isFetching}
            onClick={() => { void query.refetch(); void client.invalidateQueries({ queryKey: ["session"] }); }}>
            <RefreshCw aria-hidden />{t("figures.refresh")}
          </Button>
          <CsvExport choices={choices} disabled={!report || query.isFetching} />
        </>} />
      {(waiting || valid) && !report && <QueryState query={query} />}
      {report && <>
        {empty && !query.isFetching && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-2">
          <p role="status" className="flex-1 text-sm font-semibold">{t("figures.empty")}</p>
          <Button variant="outline" size="sm" onClick={() => update({ period: preset === "month" ? "today" : "month" })}>
            {t(preset === "month" ? "figures.showToday" : "figures.showMonth")}
          </Button>
        </div>}
        <div className="space-y-3">
          <ReportSummaryGrid summary={report.summary} period={range} zone={zone} live={!!report.current} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!empty && <Comparison report={report} />}
            <p className="text-sm text-muted-foreground" aria-live="polite">{query.isFetching || !zone ? t("common.loading") :
              t("figures.updated", { at: formatDateTime(report.asOf, locale, zone) })}</p>
          </div>
        </div>
        {report.current && <Balances current={report.current} />}
        {!empty && <>
          <TradingStatement report={report} />
          <ReportBreakdowns key={from + to} report={report} />
        </>}
        <ExceptionInbox key={from + "/" + to} {...report.exceptions} zone={zone} />
      </>}
    </div>
    {valid && (entries === "supplier" || entries === "expense" || entries === "collection" || entries === "cash_collection") &&
      <EntriesDialog type={entries} from={from} to={to} zone={zone} close={() => {
        const next = new URLSearchParams(params);
        next.delete("entries");
        update(next, { replace: true, preventScrollReset: true });
      }} />}
  </PageContainer>;
}
