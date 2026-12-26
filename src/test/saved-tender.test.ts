import { beforeEach, describe, expect, it } from "vitest";
import { deviceTickets } from "@/services/deviceTickets";
import { readTender, savedCashCollection, tenderWriter, type TenderDraft } from "@/services/savedTender";
import { ticketScope, unsettledTicket, unresolvedCount } from "@/services/ticketStorage";

const payment: TenderDraft = {
  kind: "collection", subjectId: "account", cashSessionId: "session",
  parts: [{ method: "cash", amount: 1.05 }],
  path: "customers/account/payments", body: { amount: 1.05, method: "cash", cashSessionId: "session", expectedRegisterId: "one" },
};

describe("confirmed tender outside checkout", () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it("retries only the unchanged submitted cash collection on the original customer, register and drawer", () => {
    const writer = tenderWriter("store", "staff", "one");
    writer.save(payment);
    expect(savedCashCollection(readTender(writer.scope)!)).toBeUndefined();
    const key = writer.save(payment, true);
    const record = readTender(writer.scope)!;
    const { identity, operation, parts } = record;
    expect(savedCashCollection(record)).toBe(operation.body);
    expect(operation.idempotencyKey).toBe(key);
    for (const changes of [{ key: "other" }, { subjectId: "other" }, { cashSessionId: "other" }, { registerId: "other" }]) {
      expect(savedCashCollection({ ...record, identity: { ...identity, ...changes } })).toBeUndefined();
    }
    expect(savedCashCollection({ ...record, parts: [...parts, ...parts] })).toBeUndefined();
    for (const changes of [{ amount: 7 }, { method: "card" }, { expectedRegisterId: undefined }, { terminalConfirmed: true }]) {
      expect(savedCashCollection({ ...record, operation: { ...operation, body: { ...operation.body, ...changes } } })).toBeUndefined();
    }
  });

  it("restores only on the original employee and register, while any unresolved payment blocks close", () => {
    const writer = tenderWriter("store", "staff", "one");
    writer.save(payment);
    expect(unsettledTicket(writer.scope)).toBe(true);
    expect(unresolvedCount("store")).toBe(1);
    expect(unresolvedCount("other")).toBe(0);
    expect(readTender(ticketScope("store", "other", "one"))).toBeNull();
    expect(readTender(ticketScope("store", "staff", "two"))).toBeNull();
    expect(readTender(writer.scope)?.operation.body).toEqual(payment.body);
    const [review] = deviceTickets("store");
    expect(review.tenders()).toEqual(payment.parts);
    expect(review.identity.key).toBe(writer.key);
    review.finish("resolution");
    expect(unresolvedCount("store")).toBe(0);
    expect(() => writer.save(payment, true)).toThrow();
  });

  it("allows a corrected cash reversal after refusal and keeps any confirmed terminal payout", () => {
    const writer = tenderWriter("store", "staff", "one");
    const refund: TenderDraft = { ...payment, kind: "refund", subjectId: "sale", path: "orders/refunds",
      body: { originalOrderId: "sale", quoteId: "expired" } };
    const first = writer.save(refund, true);
    writer.rejectReversal();
    expect(readTender(writer.scope)).toBeNull();
    const second = writer.save({ ...refund, body: { ...refund.body, quoteId: "current" } }, true);
    expect(second).not.toBe(first);
    writer.rejectReversal();
    const card = writer.save({ ...refund, parts: [{ method: "card", amount: 1.05, terminalConfirmed: true }] }, true);
    writer.rejectReversal();
    expect(readTender(writer.scope)?.identity.key).toBe(card);
    deviceTickets("store")[0].finish("checked");
    writer.rejectReversal();
    expect(() => writer.save(refund, true)).toThrow();
  });

  it("keeps a submitted record immutable and rejects a stale review or duplicate tab", () => {
    const writer = tenderWriter("store", "staff", "one");
    const other = tenderWriter("store", "second", "two");
    writer.save(payment);
    expect(other.occupied("account")).toBe(true);
    expect(other.occupied("another")).toBe(false);
    expect(() => other.save(payment)).toThrow();
    const [review] = deviceTickets("store");
    expect(() => writer.save({ ...payment, parts: [{ method: "cash", amount: 3.5 }] })).toThrow();
    const key = writer.save(payment, true);
    expect(writer.save(payment, true)).toBe(key);
    expect(() => writer.save({ ...payment, body: { ...payment.body, amount: 3.5 } }, true)).toThrow();
    expect(() => review.finish("older")).toThrow();
    writer.finish();
    other.save(payment);
    writer.finish();
    expect(unresolvedCount("store")).toBe(1);
    expect(readTender(other.scope)?.operation.idempotencyKey).toBe(other.key);
  });
});
