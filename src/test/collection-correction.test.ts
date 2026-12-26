import { expect, it } from "vitest";
import { SESSION_KEYS } from "@/services/session";
import { customerDebtsApi as ledger } from "@/services/api/customerDebts";
import { cashSessionsApi } from "@/services/api/cashSessions";
import { cashSessions, customerDebts, customers, STORE_ID } from "@/services/api/mockData";
import { reportsApi } from "@/services/api/reports";
import { staffAccessApi } from "@/services/api/staffAccess";

it("corrects only a verified unreceived payment once, separately from pending and completed returns", async () => {
  localStorage.setItem(SESSION_KEYS.store, STORE_ID);
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  const register = await staffAccessApi.selectRegister("register_mock_1");
  const buyer = await ledger.createCustomer({ name: "رنا", paymentTermsDays: 0 });
  const { id } = buyer;
  const input = { reason: "No bank receipt", expectedRegisterId: register.id, confirmedUnreceived: true as const };
  try {
    const before = (await reportsApi.daily()).summary;
    await ledger.opening(id, { amount: 100, effectiveDate: "2026-01-01", note: "Opening" });
    localStorage.setItem(SESSION_KEYS.user, "u_ak_csh");
    const paid = await ledger.recordPayment(id, { amount: 20, method: "transfer" });
    expect(() => ledger.correct(id, paid.id, input, "fix")).toThrow("Access denied");
    localStorage.setItem(SESSION_KEYS.user, "u_ak_mgr");
    expect((await ledger.account(id))?.correctableId).toBe(paid.id);
    const claim = await ledger.reserveReturn(id, paid.id, { reason: "Duplicate", expectedRegisterId: register.id }, "claim");
    expect(() => ledger.correct(id, paid.id, input, "fix")).toThrow("return/pending");
    await ledger.resolveReturn(claim.id, { decision: "cancelled", stopped: true, verified: true, reason: "Checked" });
    expect((await ledger.account(id))?.customer.totalDebt).toBe(80);
    expect(() => ledger.correct(id, paid.id, input, "claim")).toThrow();
    expect(() => ledger.correct(id, paid.id, { ...input, reason: "" }, "fix")).toThrow();
    expect(() => ledger.correct(id, paid.id, { ...input, expectedRegisterId: null }, "fix")).toThrow();
    const changed = { ...input, amount: 19 };
    expect(() => ledger.correct(id, paid.id, changed, "fix")).toThrow();
    const result = await ledger.correct(id, paid.id, input, "fix");
    expect(result).toMatchObject({ source: "collection_correction", note: input.reason, balanceAfter: 100, method: "transfer",
      amount: 20, originalReference: paid.referenceNumber, reversalOfId: paid.id, createdByUserId: "u_ak_mgr", currency: "ILS" });
    expect(await ledger.correct(id, paid.id, input, "fix")).toEqual(result);
    expect(() => ledger.correct(id, paid.id, { ...input, reason: "Changed" }, "fix")).toThrow();
    expect(() => ledger.correct(id, paid.id, input, "twice")).toThrow();
    expect(() => ledger.reserveReturn(id, paid.id, input, "other")).toThrow();
    expect((await ledger.account(id))?.movements).toHaveLength(3);
    const report = await reportsApi.daily();
    expect(report.summary).toMatchObject({ transferCollected: before.transferCollected, netSales: before.netSales,
      collections: before.collections, collectionCount: before.collectionCount + 2 });
    expect((await reportsApi.entries(report.date, report.date, "collection")).rows).toContainEqual(
      expect.objectContaining({ id: result.id, amount: -20, correction: true }));
    const card = await ledger.recordPayment(id, { amount: 20, method: "card", terminalConfirmed: true });
    expect((await ledger.account(id))?.correctableId).toBeFalsy();
    expect(() => ledger.correct(id, card.id, input, "card")).toThrow();

    const drawer = await cashSessionsApi.open({ openingFloat: 100, openedByUserId: "u_ak_mgr" });
    const cash = await ledger.recordPayment(id, { amount: 20, method: "cash", cashSessionId: drawer.id });
    const fix = await ledger.correct(id, cash.id, input, "cash");
    const review = (await cashSessionsApi.stats(drawer.id)).review!;
    await cashSessionsApi.close(drawer.id, { closingAmount: 100, review });
    expect(await ledger.correct(id, cash.id, input, "cash")).toEqual(fix);
    const closed = await cashSessionsApi.report(drawer.id);
    expect(closed.stats).toMatchObject({ collections: 0, expectedCash: 100, movementCount: 3 });
    expect(closed.events).toContainEqual(expect.objectContaining({
      type: "collection_correction", sourceType: "customer_debt_movement", sourceId: fix.id, amount: -20,
    }));
  } finally {
    const drawer = customerDebts.find(row => row.customerId === id && row.cashSessionId)?.cashSessionId;
    const index = cashSessions.findIndex(row => row.id === drawer);
    if (index >= 0) cashSessions.splice(index, 1);
    customers.splice(customers.indexOf(buyer), 1);
    for (const row of customerDebts.filter(m => m.customerId === id)) customerDebts.splice(customerDebts.indexOf(row), 1);
    localStorage.removeItem(SESSION_KEYS.user);
    localStorage.removeItem(SESSION_KEYS.store);
    sessionStorage.removeItem("pos.mock.register");
  }
});
