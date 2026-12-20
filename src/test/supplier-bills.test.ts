import { describe, expect, it, beforeEach } from "vitest";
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
