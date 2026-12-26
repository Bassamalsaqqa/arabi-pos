import { useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { SupplierBill } from "@/types";

export function billBalanceChanged(error: unknown) {
  return error instanceof ApiError ? !!error.fields?.expectedRemainingAmount
    : error instanceof Error && error.message === "bill/balance";
}

// A selected list row or purchase receipt can predate another register's payment.
export function useBillBalance(bill: Pick<SupplierBill, "id" | "supplierId">, enabled = true, paymentId?: string) {
  const balance = useQuery({
    queryKey: ["bills", "balance", bill.supplierId, bill.id, paymentId],
    enabled, staleTime: 0, retry: false,
    queryFn: async () => {
      const row = await api.supplierBills.getBalance(bill.id, paymentId);
      if (!row || row.id !== bill.id || row.supplierId !== bill.supplierId ||
        !Number.isFinite(row.remainingAmount) || row.remainingAmount < 0 ||
        (row.remainingAmount === 0 ? row.status !== "paid" : row.status !== "unpaid" && row.status !== "partial")) {
        throw new Error("bill/unavailable");
      }
      return row;
    },
  });
  const current = enabled && balance.isSuccess && balance.isFetchedAfterMount && balance.fetchStatus === "idle"
    ? balance.data : undefined;
  return { balance, current };
}
