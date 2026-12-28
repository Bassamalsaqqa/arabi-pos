import type { PlatformInvoice } from "@/types";
import type { InvoiceEvent } from "@/types/platform";

/** Invoice history stores positive face amounts, including refunds and payment reversals. */
export function signedEventAmount(event: InvoiceEvent) {
  return event.kind === "payment_reversed" || event.kind === "refund" ? -event.amount : event.amount;
}

export const balanceLabels = {
  open: "openBalance", current: "currentBalance", pastDue: "overdue", undated: "unknownDue",
  disputed: "unverifiedBalance", voided: "voidBalance",
} as const;

export type BalanceView = keyof typeof balanceLabels;

export function inBalance(row: PlatformInvoice, view: BalanceView) {
  if (row.currency !== "ILS") return false;
  if (view === "voided") return row.status === "void";
  if (view === "disputed") return row.status === "paid" && row.collectionReview;
  if (row.status !== "issued" && row.status !== "overdue") return false;
  if (view === "open") return true;
  if (!row.dueDate) return view === "undated";
  return view === (row.status === "overdue" ? "pastDue" : "current");
}

/** The company tab supplies the complete list. Search and visible page size never change the balance. */
export function companyBalance(rows: PlatformInvoice[], tenantId: string) {
  const totals = { open: 0, current: 0, pastDue: 0, undated: 0, disputed: 0, voided: 0 };
  const views = Object.keys(totals) as BalanceView[];
  for (const row of rows) {
    if (row.tenantId !== tenantId) continue;
    for (const view of views) {
      if (inBalance(row, view)) totals[view] += Math.round(row.amount * 100);
    }
  }
  for (const view of views) totals[view] /= 100;
  return totals;
}
