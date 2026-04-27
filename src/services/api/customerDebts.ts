import type { Customer, CustomerDebt } from "@/types";
import { customers, customerDebts } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const customerDebtsApi = {
  listCustomers: () => ok<Customer[]>(customers.filter((c) => c.storeId === getCurrentStoreId()).map((c) => ({ ...c }))),
  createCustomer: (data: Omit<Customer, "id" | "storeId" | "totalDebt">) => {
    const c: Customer = { ...data, id: uid("cu"), storeId: getCurrentStoreId(), totalDebt: 0 };
    customers.push(c);
    return ok(c);
  },
  history: (customerId: string) =>
    ok<CustomerDebt[]>(customerDebts.filter((d) => d.customerId === customerId).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).map((d) => ({ ...d }))),
  recordPayment: (customerId: string, amount: number, note?: string) => {
    const c = customers.find((x) => x.id === customerId);
    if (!c) return ok(null);
    c.totalDebt = Math.max(0, c.totalDebt - amount);
    const d: CustomerDebt = {
      id: uid("d"), storeId: getCurrentStoreId(), customerId,
      customerName: c.name, type: "payment", amount, note,
      createdAt: new Date().toISOString(),
    };
    customerDebts.unshift(d);
    return ok(d);
  },
  totalOutstanding: () => ok(customers.filter((c) => c.storeId === getCurrentStoreId()).reduce((s, c) => s + c.totalDebt, 0)),
};
