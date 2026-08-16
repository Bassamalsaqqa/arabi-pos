import type { DailySalesSummary, SalesRangeReport } from "@/types";
import { apiRequest } from "@/services/http";
import type { ReportCsvExport } from "./reports";

function localDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const remoteReportsApi = {
  daily: (date?: Date) => apiRequest<DailySalesSummary>(`reports/daily${date ? `?date=${localDate(date)}` : ""}`, { auth: "merchant" }),
  csv: (date?: Date) => apiRequest<ReportCsvExport>(`reports/daily.csv${date ? `?date=${localDate(date)}` : ""}`, { auth: "merchant" }),
  range: (from: string, to: string) => apiRequest<SalesRangeReport>(`reports/range?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { auth: "merchant" }),
  rangeCsv: (from: string, to: string) => apiRequest<ReportCsvExport>(`reports/range.csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { auth: "merchant" }),
};
