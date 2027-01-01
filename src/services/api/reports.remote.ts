import type { ShopAnswer } from "@/types/shopQuestions";
import type { StoreLocale, DailySalesSummary, PageResult, ReportEntry, ReportEntryType, SalesRangeReport } from "@/types";
import { apiRequest } from "@/services/http";
import type { ReportCsvExport } from "./reports";

function exportCsv(name: string, filters: Record<string, string>) {
  const query = new URLSearchParams({ ...filters, download: "1" });
  return apiRequest<ReportCsvExport>(`reports/${name}.csv?${query}`, { auth: "merchant", csv: true });
}

export const remoteReportsApi = {
  ask: (question: string, locale: StoreLocale, signal: AbortSignal) =>
    apiRequest<ShopAnswer>("reports/questions", { auth: "merchant", method: "POST", cache: "no-store", body: { question, locale }, signal }),
  daily: (date?: string, signal?: AbortSignal) => apiRequest<DailySalesSummary>("reports/daily" + (date ? "?date=" + encodeURIComponent(date) : ""), { auth: "merchant", signal }),
  csv: (date?: string) => exportCsv("daily", date ? { date } : {}),
  exceptions: (date: string, signal?: AbortSignal) =>
    apiRequest<SalesRangeReport["exceptions"]>("reports/exceptions?" + new URLSearchParams({ date, dashboard: "1" }), { auth: "merchant", signal }),
  range: (from: string, to: string, signal?: AbortSignal) =>
    apiRequest<SalesRangeReport>("reports/range?" + new URLSearchParams({ from, to }), { auth: "merchant", signal }),
  entries: (from: string, to: string, type: ReportEntryType, cursor?: string, signal?: AbortSignal) => {
    const filters = new URLSearchParams({ from, to, type });
    if (cursor) filters.set("cursor", cursor);
    return apiRequest<PageResult<ReportEntry>>("reports/entries?" + filters, { auth: "merchant", signal });
  },
  rangeCsv: (from: string, to: string) => exportCsv("range", { from, to }),
  accountantCsv: (from: string, to: string, controls = false) =>
    exportCsv("accountant", { from, to, controls: controls ? "1" : "0" }),
};
