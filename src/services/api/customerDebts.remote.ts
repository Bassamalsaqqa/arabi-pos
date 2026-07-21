import type { Customer, CustomerDebt } from "@/types";
import { apiRequest } from "@/services/http";

export const remoteCustomerDebtsApi = {
  listCustomers: () => apiRequest<Customer[]>("customers", { auth: "merchant" }),
  createCustomer: (data: Omit<Customer, "id" | "storeId" | "totalDebt">) => apiRequest<Customer>("customers", {
    method: "POST", body: data, auth: "merchant",
  }),
  history: (customerId: string) => apiRequest<CustomerDebt[]>(`customers/${customerId}/debts`, { auth: "merchant" }),
  recordPayment: (customerId: string, amount: number, note?: string) => apiRequest<CustomerDebt>(`customers/${customerId}/payments`, {
    method: "POST", body: { amount, note }, auth: "merchant",
  }),
  totalOutstanding: () => apiRequest<number>("customers/total-outstanding", { auth: "merchant" }),
};
