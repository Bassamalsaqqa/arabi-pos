import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";

const affected = new Set(["payment-review", "session", "sessions", "purchase-orders", "expenses", "bills", "supplier-bills", "reports", "daily", "report",
  "customers", "customer-account", "customer-balances", "debts", "dashboard", "orders", "customer-picker", "customer"]);

export function useLedger() {
  const { t } = useI18n();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ predicate: q => affected.has(String(q.queryKey[0])) });
  const explain = (error: unknown) => {
    if (error instanceof ApiError && error.code === "subscription_restricted") return t("access.paused");
    const fields = error instanceof ApiError ? error.fields : undefined;
    if (fields?.review || (error instanceof Error && error.message === "session/changed")) return t("drawer.changed");
    if (fields?.collectionCorrection || (error instanceof Error && error.message === "collection/ineligible")) return t("collection.ineligible");
    if (fields?.cardReturn || (error instanceof Error && error.message === "card-return/pending")) return t("cardReturn.pending");
    if (fields?.returnClaim || (error instanceof Error && error.message === "return/pending")) return t("collection.pending");
    if (fields?.approval) return t("ledger.approval");
    if (fields?.varianceReason || (error instanceof Error && error.message === "session/reason")) return t("drawer.reasonRequired");
    if (fields?.paymentPeriod || (error instanceof Error && error.message === "bill/period")) return t("bills.periodClosed");
    if (fields?.supplierPayment || (error instanceof Error && error.message === "bill/ineligible")) return t("bills.ineligible");
    if (fields?.expensePeriod || (error instanceof Error && error.message === "expense/closed")) return t("expense.closedError");
    if (fields?.expenseId || (error instanceof Error && error.message === "expense/reversed")) return t("expense.alreadyReversed");
    if (fields?.register || fields?.cashSessionId) return t("ledger.closed");
    if (fields?.session) return t("drawer.sessionChanged");
    if (fields?.reconcile) return t("purchase.review");
    if (fields?.creditId || (error instanceof Error && error.message === "bill/balance")) return t("ledger.changed");
    if (fields?.invoiceNumber) return t("ledger.duplicate");
    if (fields?.movement || fields?.amount || fields?.customerId || fields?.method) return t("ledger.changed");
    return t("ledger.retry");
  };
  return { refresh, explain };
}
