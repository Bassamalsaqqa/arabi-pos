import { describe, expect, it } from "vitest";
import { customerDebtsApi as ledger } from "@/services/api/customerDebts";
import { customerDebts, customers } from "@/services/api/mockData";

describe("demo collection returns", () => {
  it("blocks other attempts until the verified return and replays it only once", async () => {
    const buyer = await ledger.createCustomer({ name: "سعاد", paymentTermsDays: 0 });
    const { id } = buyer;
    const input = { reason: "Duplicate", expectedRegisterId: null };
    try {
      await ledger.opening(id, { amount: 20, effectiveDate: "2026-01-01", note: "Ledger" });
      const payment = await ledger.recordPayment(id, { amount: 6.25, method: "transfer" });
      const claim = await ledger.reserveReturn(id, payment.id, input, "first");
      expect((await ledger.reserveReturn(id, payment.id, input, "first")).id).toBe(claim.id);
      expect(() => ledger.reserveReturn(id, payment.id, input, "second")).toThrow("return/pending");
      expect(() => ledger.recordPayment(id, { amount: 1, method: "transfer" })).toThrow("return/pending");
      expect(await ledger.account(id)).toMatchObject({ returnPending: true, customer: { totalDebt: 13.75 } });
      const body = { ...input, claimId: claim.id, fundsReturned: true as const };
      expect(() => ledger.reverse(id, payment.id, body, "second")).toThrow("return/pending");
      const posted = await ledger.reverse(id, payment.id, body, "first");
      expect(await ledger.reverse(id, payment.id, body, "first")).toEqual(posted);
      const account = await ledger.account(id);
      expect(account?.movements).toHaveLength(3);
      expect(account).toMatchObject({ returnPending: false, customer: { totalDebt: 20 } });
      expect((await ledger.pendingReturns()).some(item => item.id === claim.id)).toBe(false);
    } finally {
      customers.splice(customers.indexOf(buyer), 1);
      for (const row of customerDebts.filter(m => m.customerId === id)) customerDebts.splice(customerDebts.indexOf(row), 1);
    }
  });
});
