import type { Customer, CustomerDebt } from "@/types";
import { apiRequest } from "@/services/http";

const paymentKeys = new Map<string, string>();

export const remoteCustomerDebtsApi = {
  listCustomers: () => apiRequest<Customer[]>("customers", { auth: "merchant" }),
  createCustomer: (data: Omit<Customer, "id" | "storeId" | "totalDebt">) => apiRequest<Customer>("customers", {
    method: "POST", body: data, auth: "merchant",
  }),
  history: (customerId: string) => apiRequest<CustomerDebt[]>(`customers/${customerId}/debts`, { auth: "merchant" }),
  recordPayment: async (customerId: string, amount: number, note?: string) => {
    const fingerprint = JSON.stringify({ customerId, amount, note });
    const key = paymentKeys.get(fingerprint) ?? crypto.randomUUID();
    paymentKeys.set(fingerprint, key);
    const result = await apiRequest<CustomerDebt>(`customers/${customerId}/payments`, {
      method: "POST", body: { amount, note }, auth: "merchant", headers: { "Idempotency-Key": key },
    });
    paymentKeys.delete(fingerprint);
    return result;
  },
  totalOutstanding: () => apiRequest<number>("customers/total-outstanding", { auth: "merchant" }),
};
