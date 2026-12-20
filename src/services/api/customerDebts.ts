import { collectionReturns, returnable, returnPending } from "./collectionReturns.mock";
import type { Customer, CustomerAccount, CustomerDebt, CustomerDebtAging, CustomerInput, CustomerOpeningInput, PageResult, CustomerPaymentInput } from "@/types";
import { cashSessions, customers, customerDebts, customerStoreCreditMovements, orders } from "./mockData";
import { getCurrentStore, getCurrentStoreId, getCurrentUser, ok, SESSION_KEYS, uid } from "./_utils";
import { defaultTimeZone } from "@/utils/storeTime";
import { readMoney } from "@/utils/numbers";

function customerFields(data: CustomerInput, customer?: Customer) {
  const user = getCurrentUser();
  const store = getCurrentStore();
  const branches = user?.storeIds?.length ? user.storeIds : [user?.storeId];
  if (user && (!user.active || !store || store.id !== localStorage.getItem(SESSION_KEYS.store) ||
    store.tenantId !== user.tenantId || !branches.includes(store.id))) throw new Error("Access denied");
  const canManage = user?.role === "owner" || user?.role === "manager";
  const limit = customer ? customer.creditLimit ?? null : canManage ? null : 0;
  const days = customer?.paymentTermsDays ?? 0;
  const { name, phone, email, address, note, creditLimit = limit, paymentTermsDays = days } = data;
  if ((creditLimit !== null && readMoney(String(creditLimit)) !== creditLimit) ||
    !Number.isInteger(paymentTermsDays) || paymentTermsDays < 0 || paymentTermsDays > 365) throw new Error("Invalid terms");
  if (!canManage && (creditLimit !== limit || paymentTermsDays !== days)) throw new Error("Access denied");
  return { name, phone, email, address, note, creditLimit, paymentTermsDays };
}

function pickerMatches(search: string, id?: string) {
  const storeId = getCurrentStoreId();
  const term = search.trim().toLowerCase();
  const code = term.replace(/^#+/, "");
  return customers.filter(c => c.storeId === storeId && c.active && (!id || c.id === id) &&
    (!term || c.name.toLowerCase().includes(term) || c.phone?.toLowerCase().includes(term) || c.id.slice(-6).toLowerCase() === code))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export const customerDebtsApi = {
  pickerPage: (search: string, cursor?: string) => {
    const matches = pickerMatches(search);
    const start = Number(cursor ?? 0);
    const rows = matches.slice(start, start + 20).map(({ id, name, phone }) => ({ id, name, phone }));
    return ok({ rows, nextCursor: matches.length > start + 20 ? String(start + 20) : null });
  },
  page: async ({ search, includeArchived, cursor }: { search: string; includeArchived: boolean; cursor?: string }): Promise<PageResult<Customer>> => {
    const customers = await customerDebtsApi.listCustomers({ search, includeArchived });
    const start = Number(cursor ?? 0);
    return { rows: customers.slice(start, start + 40), nextCursor: customers.length > start + 40 ? String(start + 40) : null };
  },
  listCustomers: (options?: { search?: string; includeArchived?: boolean; picker?: boolean; id?: string }) => {
    if (options?.picker) return ok<Customer[]>(pickerMatches(options.search ?? "", options.id).slice(0, 20)
      .map(({ id, storeId, name, phone, active, creditLimit, paymentTermsDays, totalDebt, storeCreditBalance }) =>
        ({ id, storeId, name, phone, active, creditLimit, paymentTermsDays, totalDebt, storeCreditBalance })));
    const search = options?.search?.toLocaleLowerCase();
    return ok<Customer[]>(customers.filter((c) =>
      c.storeId === getCurrentStoreId() && (!options?.id || options.id === c.id) && (options?.includeArchived || c.active) &&
      (!search || [c.name, c.phone, c.email].some((value) => value?.toLocaleLowerCase().includes(search)))
    ).map((c) => ({ ...c, aging: mockAging(c.id) })));
  },
  createCustomer: (data: CustomerInput) => {
    const c: Customer = { ...customerFields(data), id: uid("cu"), storeId: getCurrentStoreId(), totalDebt: 0, storeCreditBalance: 0, active: true };
    customers.push(c);
    return ok(c);
  },
  account: (customerId: string) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) return ok(null);
    const pending = returnPending(customer.id);
    return ok<CustomerAccount>({
      reversibleId: pending ? undefined : returnable(customer.id)?.id, returnPending: pending,
      customer: { ...customer, aging: mockAging(customer.id) },
      movements: customerDebts.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
      storeCreditMovements: customerStoreCreditMovements.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
      orders: orders.filter((row) => row.customerId === customer.id).map((row) => ({ ...row })),
    });
  },
  updateCustomer: (customerId: string, data: CustomerInput) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) throw new Error("customer/not-found");
    Object.assign(customer, customerFields(data, customer));
    return ok({ ...customer });
  },
  archiveCustomer: (customerId: string) => {
    const customer = customers.find((row) => row.id === customerId && row.storeId === getCurrentStoreId());
    if (!customer) throw new Error("customer/not-found");
    if (returnPending(customerId)) throw new Error("return/pending");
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
    if (returnPending(id)) throw new Error("return/pending");
    return ok(entry(id, { ...data, source: "collection", type: "payment" }));
  },
  opening: (id: string, data: CustomerOpeningInput) => {
    if (customerDebts.some(d => d.customerId === id) || customers.some(c => c.id === id && c.totalDebt > 0)) throw new Error("customer/already-open");
    return ok(entry(id, { ...data, source: "opening", type: "charge", dueAt: data.effectiveDate }));
  },
  ...collectionReturns(entry),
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
  const store = getCurrentStore();
  const movement: CustomerDebt = {
    ...data, id: uid("d"), storeId, customerId: id, customerName: customer.name, balanceAfter: balance / 100,
    branchName: store?.name, branchNameAr: store?.nameAr || null,
    branchTimezone: store?.settings?.localization.timezone ?? defaultTimeZone,
    referenceNumber: prefix + String(customerDebts.filter(row => row.storeId === storeId).length + 1).padStart(6, "0"),
    createdAt: new Date().toISOString(),
  };
  customer.totalDebt = balance / 100;
  customerDebts.unshift(movement);
  return movement;
}

function mockAging(customerId: string): CustomerDebtAging {
  const customer = customers.find((row) => row.id === customerId);
  return { current: customer?.totalDebt ?? 0, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
}
