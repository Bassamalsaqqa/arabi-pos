import type { Currency, ID } from "@/types";

interface Source {
  storeId: ID;
  branch: string;
  timezone: string;
  asOf: string;
  currency: Currency;
  // sales_summary keeps net as value. Its message also shows sales before returns and any adjustments.
  intent: "sales_net" | "sales_summary" | "sales_gross" | "refunds_total" | "drawer_expected" | "low_stock" | "outstanding_count" | "profit_report" | "unsupported" | "clarify";
  period: "today" | "yesterday" | "now" | "current_shift" | "unknown";
  range: { from: string; to: string } | null;
  message: string;
}

type Destination = "reports" | "drawer" | "stock" | "accounts";

export type ShopAnswer = Source & (
  | { outcome: "answer"; complete: true; value: number; unit: "minor" | "count"; destination: Destination }
  | { outcome: "unavailable" | "clarify" | "unsupported"; complete: false; value: null; unit: null; destination: Destination | null }
);
