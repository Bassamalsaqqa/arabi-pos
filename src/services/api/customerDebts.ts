import type { Customer, CustomerAccount, CustomerDebt, CustomerDebtAging, CustomerInput, CustomerOpeningInput, PageResult, CustomerPaymentInput, CollectionReversalInput } from "@/types";
import { cashSessions, customers, customerDebts, customerStoreCreditMovements, orders } from "./mockData";
import { getCurrentStoreId, ok, uid } from "./_utils";

export const customerDebtsApi = {
  page: async ({ search, includeArchived, cursor }: { search: string; includeArchived: boolean; cursor?: string }): Promise<PageResult<Customer>> => {
    const customers = await customerDebtsApi.listCustomers({ search, includeArchived });
    const start = Number(cursor ?? 0);
    return { rows: customers.slice(start, start + 40), nextCursor: customers.length > start + 40 ? String(start + 40) : null };
  },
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
    const latest = customerDebts.find(row => row.customerId === customer.id && row.storeId === getCurrentStoreId());
    const hasReturn = latest && orders.some(o => o.customerId === customer.id && o.refundOfOrderId && o.createdAt >= latest.createdAt);
    const active = latest?.method !== "cash" || cashSessions.some(s => s.id === latest.cashSessionId && s.status === "open");
    return ok<CustomerAccount>({
      reversibleId: latest?.source === "collection" && active && !hasReturn ? latest.id : undefined,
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
  reprint: (id: string, movement: string) => ok({ ok: customerDebts.some(d => d.customerId === id && d.id === movement && d.storeId === getCurrentStoreId()) }),
  balances: () => {
    const rows = customers.filter(c => c.storeId === getCurrentStoreId());
    return ok({
      debt: rows.reduce((n, c) => n + Math.round(c.totalDebt * 100), 0) / 100,
      credit: rows.reduce((n, c) => n + Math.round(c.storeCreditBalance * 100), 0) / 100,
      overdue: rows.reduce((n, c) => n + Math.round(mockAging(c.id).overdue * 100), 0) / 100,
      customers: rows.length, debtors: rows.filter(c => c.totalDebt > 0).length,
    });
  },
  recordPayment: (id: string, data: CustomerPaymentInput) => {
    if (data.method === "card" && !data.terminalConfirmed) throw new Error("customer/terminal");
    return entry(id, { ...data, source: "collection", type: "payment" });
  },
  opening: (id: string, data: CustomerOpeningInput) => {
    if (customerDebts.some(d => d.customerId === id) || customers.some(c => c.id === id && c.totalDebt > 0)) throw new Error("customer/already-open");
    return entry(id, { ...data, source: "opening", type: "charge", dueAt: data.effectiveDate });
  },
  reverse: (id: string, movement: string, data: CollectionReversalInput) => {
    const last = customerDebts.find(d => d.customerId === id && d.storeId === getCurrentStoreId());
    if (last?.id !== movement || last.source !== "collection" || !data.reason.trim() || (last.method === "card" && !data.terminalConfirmed))
      throw new Error("customer/reversal");
    return entry(id, { amount: last.amount, type: "charge", method: last.method, note: data.reason,
      source: "collection_reversal", cashSessionId: last.cashSessionId, reversalOfId: last.id, terminalReference: data.terminalReference });
  },
  totalOutstanding: () => ok(customers.filter((c) => c.storeId === getCurrentStoreId()).reduce((s, c) => s + c.totalDebt, 0)),
};

function entry(id: string, data: Pick<CustomerDebt, "amount" | "type"> & Partial<CustomerDebt>) {
  const storeId = getCurrentStoreId();
  const customer = customers.find(c => c.storeId === storeId && c.id === id && c.active);
  if (!customer || data.amount <= 0) throw new Error("customer/invalid");
  if (data.method === "cash" && !cashSessions.some(s => s.id === data.cashSessionId && s.storeId === storeId && s.status === "open"))
    throw new Error("customer/drawer");
  const balance = Math.round(customer.totalDebt * 100) + (data.type === "charge" ? 1 : -1) * Math.round(data.amount * 100);
  if (balance < 0) throw new Error("customer/overpayment");
  const prefix = data.source === "opening" ? "OB-" : data.reversalOfId ? "CR-" : "CP-";
  const movement: CustomerDebt = {
    ...data, id: uid("d"), storeId, customerId: id, customerName: customer.name, balanceAfter: balance / 100,
    referenceNumber: prefix + String(customerDebts.filter(row => row.storeId === storeId).length + 1).padStart(6, "0"),
    createdAt: new Date().toISOString(),
  };
  customer.totalDebt = balance / 100;
  customerDebts.unshift(movement);
  return ok(movement);
}

function mockAging(customerId: string): CustomerDebtAging {
  const customer = customers.find((row) => row.id === customerId);
  return { current: customer?.totalDebt ?? 0, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
}
