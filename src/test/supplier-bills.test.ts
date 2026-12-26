import { afterEach, describe, expect, it, beforeEach } from "vitest";
import { SESSION_KEYS } from "@/services/session";
import { supplierBillsApi } from "@/services/api/supplierBills";
import { cashSessions, supplierBills, suppliers } from "@/services/api/mockData";

const STORE = "store_1";

function reset() {
  cashSessions.splice(0, cashSessions.length, {
    id: "cs_1", storeId: STORE, openedAt: new Date().toISOString(), openedByUserId: "owner", openingFloat: 0, status: "open",
  });
  suppliers.length = 0;
  supplierBills.length = 0;
  suppliers.push({ id: "sp_t", storeId: STORE, name: "Acme" });
}

describe("supplierBills api", () => {
  beforeEach(reset);
  afterEach(() => localStorage.removeItem(SESSION_KEYS.user));

  it("checks the selected payment with the current balance, including corrections and drawer close", async () => {
    localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
    const { id } = await supplierBillsApi.create({ supplierId: "sp_t", supplierName: "Acme", totalAmount: 40 });
    const cash = { amount: 10, method: "cash" as const, cashSessionId: "cs_1" };
    const first = (await supplierBillsApi.pay(id, cash))!.payments[0];
    expect(await supplierBillsApi.getBalance(id, first.id)).toMatchObject({ remainingAmount: 30, canReverse: true });
    expect(await supplierBillsApi.getBalance(id, "missing")).toMatchObject({ canReverse: false });
    await supplierBillsApi.reversePayment(id, first.id, { reason: "Duplicate", confirmedUnpaid: true, expectedRemainingAmount: 30 });
    expect(await supplierBillsApi.getBalance(id, first.id)).toMatchObject({ remainingAmount: 40, canReverse: false });
    const next = (await supplierBillsApi.pay(id, cash))!.payments[2];
    expect(await supplierBillsApi.getBalance(id, next.id)).toMatchObject({ remainingAmount: 30, canReverse: true });
    cashSessions[0].status = "closed";
    expect(await supplierBillsApi.getBalance(id, next.id)).toMatchObject({ remainingAmount: 30, canReverse: false });
  });

  it("keeps a mistaken payment until the new balance is reviewed", async () => {
    localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
    const { id } = await supplierBillsApi.create({ supplierId: "sp_t", supplierName: "Acme", totalAmount: 40 });
    const first = (await supplierBillsApi.pay(id, { amount: 10, method: "cash", cashSessionId: "cs_1" }))!.payments[0];
    const draft = { reason: "Duplicate", confirmedUnpaid: true as const, expectedRemainingAmount: 30 };
    await supplierBillsApi.pay(id, { amount: 5, method: "transfer" });
    await expect(async () => supplierBillsApi.reversePayment(id, first.id, draft)).rejects.toThrow("bill/balance");
    expect(await supplierBillsApi.getBalance(id, first.id)).toMatchObject({ remainingAmount: 25, canReverse: true });
    const bill = await supplierBillsApi.reversePayment(id, first.id, { ...draft, expectedRemainingAmount: 25 });
    expect(bill).toMatchObject({ remainingAmount: 35, paidAmount: 5 });
    expect(bill.payments).toHaveLength(3);
  });

  it("rejects a still-affordable payment after the due changes and accepts the reviewed draft", async () => {
    const { id } = await supplierBillsApi.create({ supplierId: "sp_t", supplierName: "Acme", totalAmount: 30.25 });
    const preview = await supplierBillsApi.getBalance(id);
    const draft = { amount: 10, method: "transfer" as const, note: "Part payment" };
    await supplierBillsApi.pay(id, { amount: 5, method: "card" });
    await expect(async () => supplierBillsApi.pay(id, { ...draft, expectedRemainingAmount: preview.remainingAmount }))
      .rejects.toThrow("bill/balance");
    const reviewed = await supplierBillsApi.getBalance(id);
    expect(reviewed.remainingAmount).toBe(25.25);
    const paid = await supplierBillsApi.pay(id, { ...draft, expectedRemainingAmount: reviewed.remainingAmount });
    expect(paid?.remainingAmount).toBe(15.25);
    expect(paid?.payments).toHaveLength(2);
  });

  it("stores cashSessionId on cash payments only", async () => {
    const bill = await supplierBillsApi.create({
      supplierId: "sp_t",
      supplierName: "Acme",
      totalAmount: 100,
    });
    await supplierBillsApi.pay(bill.id, { amount: 30, method: "cash", cashSessionId: "cs_1" });
    await supplierBillsApi.pay(bill.id, { amount: 20, method: "transfer", cashSessionId: "cs_1" });
    const refreshed = (await supplierBillsApi.list()).find((b) => b.id === bill.id)!;
    expect(refreshed.payments[0].cashSessionId).toBe("cs_1");
    expect(refreshed.payments[1].cashSessionId).toBeUndefined();
  });

  it("transitions status unpaid → partial → paid", async () => {
    const bill = await supplierBillsApi.create({ supplierId: "sp_t", supplierName: "Acme", totalAmount: 100 });
    expect(bill.status).toBe("unpaid");
    const partial = await supplierBillsApi.pay(bill.id, { amount: 40, method: "card" });
    expect(partial!.status).toBe("partial");
    const full = await supplierBillsApi.pay(bill.id, { amount: 60, method: "card" });
    expect(full!.status).toBe("paid");
    expect(full!.remainingAmount).toBe(0);
  });

  it("supplier rename does not break listBillsBySupplier", async () => {
    const bill = await supplierBillsApi.create({ supplierId: "sp_t", supplierName: "Acme", totalAmount: 50 });
    await supplierBillsApi.updateSupplier("sp_t", { name: "Acme Renamed" });
    const list = await supplierBillsApi.listBillsBySupplier("sp_t");
    expect(list.map((b) => b.id)).toContain(bill.id);
  });
});
