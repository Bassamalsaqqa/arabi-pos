import type { Customer, CustomerAccount, CustomerDebt, CustomerDebtAging, CustomerInput } from "@/types";
import { customers, customerDebts, customerStoreCreditMovements, orders } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const customerDebtsApi = {
  listCustomers: (options?: { search?: string; includeArchived?: boolean; picker?: boolean; id?: string }) => ok<Customer[]>(customers.filter((c) => {
    const search = options?.search?.toLocaleLowerCase();
    return c.storeId === getCurrentStoreId() && (!options?.id || options.id === c.id) && (options?.includeArchived || c.active) &&
      (!search || [c.name, c.phone, c.email].some((value) => value?.toLocaleLowerCase().includes(search)));
  }).slice(0, options?.picker ? 20 : undefined).map((c) => ({ ...c, aging: options?.picker ? undefined : mockAging(c.id) }))),
  createCustomer: (data: CustomerInput) => {
    const c: Customer = { ...data, id: uid("cu"), storeId: getCurrentStoreId(), totalDebt: 0, storeCreditBalance: 0, active: true };
    customers.push(c);
    return ok(c);
  },
  account: (customerId: string) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) return ok(null);
    return ok<CustomerAccount>({
      customer: { ...customer, aging: mockAging(customer.id) },
      movements: customerDebts.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
      storeCreditMovements: customerStoreCreditMovements.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
      orders: orders.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
    });
  },
  updateCustomer: (customerId: string, data: CustomerInput) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) throw new Error("customer/not-found");
    Object.assign(customer, data);
    return ok({ ...customer });
  },
  archiveCustomer: (customerId: string) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) throw new Error("customer/not-found");
    if (customer && customer.totalDebt <= 0 && customer.storeCreditBalance <= 0) customer.active = false;
    return ok({ ...customer });
  },
  restoreCustomer: (customerId: string) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) throw new Error("customer/not-found");
    customer.active = true;
    return ok({ ...customer });
  },
  history: (customerId: string) =>
    ok<CustomerDebt[]>(customerDebts.filter((d) => d.customerId === customerId).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)).map((d) => ({ ...d }))),
  recordPayment: (customerId: string, amount: number, note?: string) => {
    const c = customers.find((x) => x.id === customerId);
    if (!c) throw new Error("customer/not-found");
    c.totalDebt = Math.max(0, c.totalDebt - amount);
    const d: CustomerDebt = {
      id: uid("d"), storeId: getCurrentStoreId(), customerId,
      customerName: c.name, type: "payment", amount, note,
      balanceAfter: c.totalDebt,
      referenceNumber: `CP-${String(customerDebts.filter((row) => row.storeId === getCurrentStoreId() && row.type === "payment").length + 1).padStart(6, "0")}`,
      createdAt: new Date().toISOString(),
    };
    customerDebts.unshift(d);
    return ok(d);
  },
  totalOutstanding: () => ok(customers.filter((c) => c.storeId === getCurrentStoreId()).reduce((s, c) => s + c.totalDebt, 0)),
};

function mockAging(customerId: string): CustomerDebtAging {
  const customer = customers.find((row) => row.id === customerId);
  return { current: customer?.totalDebt ?? 0, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
}
