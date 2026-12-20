import type { Customer, CustomerAccount, CustomerDebt, CustomerInput } from "@/types";
import { apiRequest } from "@/services/http";
import { createClientId } from "@/utils/runtime";

const paymentKeys = new Map<string, string>();

export const remoteCustomerDebtsApi = {
  listCustomers: (options?: { search?: string; includeArchived?: boolean; picker?: boolean; id?: string }) => {
    const query = new URLSearchParams();
    if (options?.id) query.set("id", options.id);
    if (options?.picker) query.set("picker", "1");
    if (options?.search) query.set("search", options.search);
    if (options?.includeArchived) query.set("includeArchived", "1");
    return apiRequest<Customer[]>(`customers${query.size ? `?${query}` : ""}`, { auth: "merchant" });
  },
  createCustomer: (data: CustomerInput) => apiRequest<Customer>("customers", {
    method: "POST", body: data, auth: "merchant",
  }),
  account: (customerId: string) => apiRequest<CustomerAccount>(`customers/${customerId}`, { auth: "merchant" }),
  updateCustomer: (customerId: string, data: CustomerInput) => apiRequest<Customer>(`customers/${customerId}`, {
    method: "PATCH", body: data, auth: "merchant",
  }),
  archiveCustomer: (customerId: string) => apiRequest<Customer>(`customers/${customerId}/archive`, { method: "POST", auth: "merchant" }),
  restoreCustomer: (customerId: string) => apiRequest<Customer>(`customers/${customerId}/restore`, { method: "POST", auth: "merchant" }),
  history: (customerId: string) => apiRequest<CustomerDebt[]>(`customers/${customerId}/debts`, { auth: "merchant" }),
  recordPayment: async (customerId: string, amount: number, note?: string) => {
    const fingerprint = JSON.stringify({ customerId, amount, note });
    const key = paymentKeys.get(fingerprint) ?? createClientId();
    paymentKeys.set(fingerprint, key);
    const result = await apiRequest<CustomerDebt>(`customers/${customerId}/payments`, {
      method: "POST", body: { amount, note }, auth: "merchant", headers: { "Idempotency-Key": key },
    });
    paymentKeys.delete(fingerprint);
    return result;
  },
  totalOutstanding: () => apiRequest<number>("customers/total-outstanding", { auth: "merchant" }),
};
