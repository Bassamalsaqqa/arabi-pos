import type { DailySalesSummary } from "@/types";
import { apiRequest } from "@/services/http";
import type { ReportCsvExport } from "./reports";

function localDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const remoteReportsApi = {
  daily: (date: Date = new Date()) => apiRequest<DailySalesSummary>(`reports/daily?date=${localDate(date)}`, { auth: "merchant" }),
  csv: (date: Date = new Date()) => apiRequest<ReportCsvExport>(`reports/daily.csv?date=${localDate(date)}`, { auth: "merchant" }),
};
