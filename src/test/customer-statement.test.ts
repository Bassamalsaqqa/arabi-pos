import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { customerDebtsApi as ledger } from "@/services/api/customerDebts";
import { getCurrentStore } from "@/services/api/_utils";
import { customerDebts, customers, customerStoreCreditMovements, orders } from "@/services/api/mockData";
import type { Customer, CustomerDebt, Order } from "@/types";

const buyer: Customer = { id: "statement", storeId: "store_1", name: "هدى", totalDebt: 0, storeCreditBalance: 0,
  active: true, paymentTermsDays: 0 };
const base = { storeId: buyer.storeId, customerId: buyer.id, createdAt: "2028-01-01T10:00:00Z" };
const sale: Order = { ...base, id: "sale", receiptNumber: "S-1", cashierId: "shop", subtotal: 10, total: 10,
  items: [], payments: [], discount: 0, status: "completed" };
const charge: CustomerDebt = { ...base, id: "first", customerName: buyer.name, type: "charge", amount: 10,
  dueAt: "2028-01-01T21:59:59Z" };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2028-01-31T22:00:00Z"));
  customers.push({ ...buyer });
});

afterEach(() => {
  vi.useRealTimers();
  for (const rows of [customerDebts, orders, customerStoreCreditMovements]) {
    for (let i = rows.length - 1; i >= 0; --i) if (rows[i].customerId === buyer.id) rows.splice(i, 1);
  }
  customers.splice(customers.findIndex(row => row.id === buyer.id), 1);
});

it("uses the opening terms at posting and changes buckets at Hebron midnight across list, account and totals", async () => {
  const customer = customers.find(row => row.id === buyer.id)!;
  customer.paymentTermsDays = 7;
  const before = (await ledger.balances()).overdue;
  const opened = await ledger.opening(buyer.id, { amount: 20, effectiveDate: "2027-12-25", note: "دفتر" });
  expect(opened.dueAt).toBe("2028-01-01T21:59:59.000Z");
  customer.paymentTermsDays = 90;
  for (const [at, bucket] of [
    ["2028-01-31T21:59:59Z", "days1To30"], ["2028-01-31T22:00:00Z", "days31To60"],
    ["2028-03-01T21:59:59Z", "days31To60"], ["2028-03-01T22:00:00Z", "days61Plus"],
  ]) {
    vi.setSystemTime(new Date(at));
    const account = await ledger.account(buyer.id);
    expect(account?.customer.aging).toMatchObject({ [bucket]: 20, overdue: 20, current: 0 });
    expect((await ledger.listCustomers({ id: buyer.id }))[0].aging).toEqual(account?.customer.aging);
    expect((await ledger.balances()).overdue).toBe(before + 20);
  }
});

it("preserves the actual due second on a short DST day", async () => {
  const localization = getCurrentStore()!.settings!.localization;
  const original = localization.timezone;
  try {
    localization.timezone = "America/New_York";
    vi.setSystemTime(new Date("2026-03-09T03:59:59Z"));
    const opened = await ledger.opening(buyer.id, { amount: 20, effectiveDate: "2026-03-08", note: "Ledger" });
    expect(opened.dueAt).toBe("2026-03-09T03:59:59.000Z");
    expect((await ledger.account(buyer.id))?.customer.aging?.current).toBe(20);
    vi.setSystemTime(new Date("2026-04-08T04:00:00Z"));
    expect((await ledger.account(buyer.id))?.customer.aging?.days31To60).toBe(20);
  } finally {
    localization.timezone = original;
  }
});

it.each(["collection_reversal", "collection_correction"])("allocates cents FIFO, cancels %s pairs and targets returns and voids", async source => {
  customers.find(row => row.id === buyer.id)!.totalDebt = 12.74;
  orders.push(sale, { ...sale, id: "refund", refundOfOrderId: sale.id });
  const payment = { ...charge, type: "payment" as const, source: "collection" as const };
  // The mock ledger prepends postings, including within the same millisecond.
  customerDebts.unshift(
    { ...charge, id: "offset", source: source as CustomerDebt["source"], reversalOfId: "ignored", amount: 4 },
    { ...payment, id: "ignored", amount: 4 },
    { ...payment, id: "paid", amount: 3.25 },
    { ...payment, id: "void", orderId: "other", amount: 2 },
    { ...payment, id: "return", orderId: "refund", amount: 4.01 },
    { ...charge, id: "extra", orderId: "other", amount: 2, dueAt: undefined },
    { ...charge, id: "second", orderId: sale.id, dueAt: "2028-03-01T00:00:00Z" },
    { ...charge, id: "foreign", storeId: "s_ak_market", amount: 200 },
    charge,
  );
  expect((await ledger.account(buyer.id))?.customer.aging).toEqual({
    current: 5.99, days1To30: 0, days31To60: 6.75, days61Plus: 0, overdue: 6.75,
  });
});

it("reaches the oldest demo records without shifting equal-time rows or aging a page subtotal", async () => {
  customers.find(row => row.id === buyer.id)!.totalDebt = 5010;
  for (let i = 0; i < 501; i++) {
    customerDebts.unshift({ ...charge, id: "d" + i });
    customerStoreCreditMovements.unshift({ ...base, id: "c" + i, orderId: "s" + i, type: "issue", amount: 1, balanceAfter: i + 1 });
    orders.unshift({ ...sale, id: "s" + i });
  }
  const head = (await ledger.account(buyer.id))!;
  expect(head.customer.aging?.overdue).toBe(5010);
  const paid = await ledger.recordPayment(buyer.id, { amount: 1, method: "transfer" });
  for (const section of ["movements", "storeCreditMovements", "orders"] as const) {
    expect(head[section]).toHaveLength(50);
    const ids = head[section].map(row => row.id);
    let cursor = head.nextCursors![section];
    while (cursor) {
      const result = await ledger.statementPage(buyer.id, section, cursor);
      ids.push(...result.rows.map(row => row.id));
      expect(ids.length).toBeLessThanOrEqual(501);
      cursor = result.nextCursor;
    }
    expect(new Set(ids).size).toBe(501);
    expect(ids).not.toContain(paid.id);
    expect(ids[ids.length - 1]).toBe(section === "movements" ? "d0" : section === "orders" ? "s0" : "c0");
  }
  expect(await ledger.account(buyer.id)).toMatchObject({ reversibleId: paid.id, customer: { totalDebt: 5009, aging: { overdue: 5009 } } });
  await expect(ledger.statementPage(buyer.id, "orders", head.nextCursors!.movements!)).rejects.toThrow();
});
