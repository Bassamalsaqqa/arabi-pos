import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { customerDebtsApi as ledger } from "@/services/api/customerDebts";
import { cashSessions, customerDebts, customers, STORE_ID } from "@/services/api/mockData";
import { staffAccessApi } from "@/services/api/staffAccess";
import { SESSION_KEYS } from "@/services/session";
import type { CustomerDebt } from "@/types";

const midnight = Date.parse("2028-01-31T22:00:00Z"); // February 1 in Hebron
const register = "register_mock_1";
const request = { expectedRegisterId: register, reason: "دفعة مكررة" };
const correction = { ...request, confirmedUnreceived: true as const };
const savedSessions = cashSessions.slice();
let id: string;
let paid: CustomerDebt;

beforeEach(async () => {
  // The seeded drawer closes relative to the machine clock. Keep this branch free of drawer activity.
  cashSessions.splice(0);
  localStorage.setItem(SESSION_KEYS.store, STORE_ID);
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  await staffAccessApi.selectRegister(register);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(midnight - 3000);
  id = (await ledger.createCustomer({ name: "هناء", paymentTermsDays: 0 })).id;
  await ledger.opening(id, { amount: 100, effectiveDate: "2028-01-01", note: "رصيد سابق" });
  vi.setSystemTime(midnight - 2000);
  paid = await ledger.recordPayment(id, { amount: 20, method: "transfer" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  cashSessions.splice(0, cashSessions.length, ...savedSessions);
  for (const row of customerDebts.filter(row => row.customerId === id)) customerDebts.splice(customerDebts.indexOf(row), 1);
  const index = customers.findIndex(row => row.id === id);
  if (index >= 0) customers.splice(index, 1);
  sessionStorage.removeItem("pos.mock.register");
  localStorage.removeItem(SESSION_KEYS.store);
  localStorage.removeItem(SESSION_KEYS.user);
});

it("offers and corrects the newest transfer even when the opening is stored first", async () => {
  const index = customerDebts.findIndex(row => row.id === paid.id);
  customerDebts.push(...customerDebts.splice(index, 1));
  const account = await ledger.account(id);
  expect(account?.movements[0].id).toBe(paid.id);
  expect(account).toMatchObject({ reversibleId: paid.id, correctableId: paid.id });
  const result = await ledger.correct(id, paid.id, correction, "imported");
  expect(result).toMatchObject({ reversalOfId: paid.id, balanceAfter: 100 });
  // The offset was prepended at the same millisecond as the transfer.
  expect((await ledger.account(id))?.movements[0].id).toBe(result.id);
  expect(() => ledger.correct(id, paid.id, correction, "again")).toThrow("collection/ineligible");
});

function appendLaterPostings() {
  // Imported in chronological order. The sale brings the balance back to the old receipt's 80.
  customerDebts.push(
    { ...paid, id: "later-payment", amount: 5, balanceAfter: 75, createdAt: new Date(midnight - 1500).toISOString() },
    { id: "later-sale", storeId: STORE_ID, customerId: id, customerName: paid.customerName, type: "charge",
      source: "sale", amount: 5, balanceAfter: 80, createdAt: new Date(midnight - 1000).toISOString() },
  );
  vi.setSystemTime(midnight - 500);
}

it.each(["correction", "reservation"])("blocks a stale %s even when the balance still matches", async action => {
  expect(await ledger.account(id)).toMatchObject({ reversibleId: paid.id, correctableId: paid.id });
  appendLaterPostings();
  const account = await ledger.account(id);
  expect(account?.movements[0].id).toBe("later-sale");
  expect(account?.reversibleId).toBeFalsy();
  expect(account?.correctableId).toBeNull();
  if (action === "correction") {
    expect(() => ledger.correct(id, paid.id, correction, "stale")).toThrow("collection/ineligible");
  } else {
    expect(() => ledger.reserveReturn(id, paid.id, request, "stale-return")).toThrow("return/pending");
  }
  expect((await ledger.account(id))?.customer.totalDebt).toBe(80);
});

it("rechecks the latest posting when finalizing an already reserved return", async () => {
  const claim = await ledger.reserveReturn(id, paid.id, request, "reserved");
  appendLaterPostings();
  const decision = { verified: true, stopped: true, reason: "تم التحقق" } as const;
  try {
    expect(() => ledger.reverse(id, paid.id, { ...request, claimId: claim.id, fundsReturned: true }, "reserved"))
      .toThrow("return/pending");
    await expect(ledger.resolveReturn(claim.id, { ...decision, decision: "returned" })).rejects.toThrow("return/pending");
    expect(await ledger.account(id)).toMatchObject({ returnPending: true, customer: { totalDebt: 80 } });
  } finally {
    if ((await ledger.pendingReturns()).some(row => row.id === claim.id)) {
      await ledger.resolveReturn(claim.id, { ...decision, decision: "cancelled" });
    }
  }
});

it("uses one branch cutoff for aging and eligibility and a fresh clock for correction", async () => {
  vi.useRealTimers();
  // Whichever clock API reads first sees the last second of January. The next read crosses midnight.
  let reads = 0;
  const read = () => reads++ === 0 ? midnight - 1000 : midnight;
  vi.stubGlobal("Date", class extends Date {
    static now = read;
    constructor(value?: Date | string | number) { super(value ?? read()); }
  });

  const before = await ledger.account(id);
  expect(reads).toBe(1);
  expect(before?.customer.aging).toMatchObject({ days1To30: 80, days31To60: 0 });
  expect(before?.correctableId).toBe(paid.id);
  expect(() => ledger.correct(id, paid.id, correction, "next-day")).toThrow("collection/ineligible");
  const after = await ledger.account(id);
  expect(after?.customer.aging).toMatchObject({ days1To30: 0, days31To60: 80 });
  expect(after?.reversibleId).toBe(paid.id);
  expect(after?.correctableId).toBeNull();
});
