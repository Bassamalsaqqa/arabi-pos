import { beforeEach, describe, expect, it } from "vitest";
import { deviceTickets } from "@/services/deviceTickets";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import {
  completionKey, draftKey, finishHold, holdKey, prepareAssignment, finishAssignment, unresolvedCount, finishCheckout, loadDraft, pendingCheckout, saveDraft, startCheckout, ticketScope, unsettledTicket,
  type TicketDraft,
} from "@/services/ticketStorage";

const scope = ticketScope("store", "cashier", "one");
const draft: TicketDraft = {
  commandId: "first", cashSessionId: "morning", cashText: "1.05", paymentMethod: "cash",
  cashReceived: 1.05, changeDue: 0.05, payments: [],
  lines: [{
    key: "line", quantity: 1, modifiers: [],
    product: { id: "p", storeId: "store", categoryId: "c", name: "Water", active: true,
      modifierGroupIds: [], price: 1, cost: 0.6, unit: "piece" },
  }],
};
const input = buildPosOrderInput(draft, "cashier", "morning", draft.commandId);

describe("register checkout journal", () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it("only assigns a counter ticket with the confirmed register, preserving cash and its original command", () => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, draft);
    expect(() => prepareAssignment("store", "cashier", "one", "different")).toThrow();
    prepareAssignment("store", "cashier", "one", "first");
    finishAssignment("store", "cashier", "two");
    expect(loadDraft(scope)).toBeNull();
    expect(loadDraft(from)).toMatchObject({ commandId: "first" });
    finishAssignment("store", "cashier", "one");
    finishAssignment("store", "cashier", "one");
    expect(loadDraft(from)).toBeNull();
    expect(loadDraft(scope)).toMatchObject({ commandId: "first", cashText: "1.05" });
    expect(unresolvedCount("store")).toBe(1);
  });

  it("freezes counted cash while its register assignment is underway", () => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, draft);
    prepareAssignment("store", "cashier", "one", "first");
    const correction = { ...draft, commandId: "second", previousCommandId: draft.commandId, cashText: "5.00" };
    expect(() => saveDraft(from, correction, "first")).toThrow();
    expect(() => startCheckout(from, input)).toThrow();
    finishAssignment("store", "cashier", "one");
    expect(loadDraft(scope)).toMatchObject({ cashText: "1.05" });
    expect(loadDraft(from)).toBeNull();
  });

  it("will not overwrite another sale or transfer an unconfirmed checkout", () => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, draft);
    saveDraft(scope, { ...draft, commandId: "existing", cashText: "" });
    expect(() => prepareAssignment("store", "cashier", "one", "first")).toThrow();
    startCheckout(from, input);
    expect(() => prepareAssignment("store", "cashier", "two", "first")).toThrow();
    expect(loadDraft(scope)?.commandId).toEqual("existing");
    expect(loadDraft(from)?.cashText).toEqual("1.05");
  });

  it("requires an unchanged local record and a saved review for just that employee and branch", () => {
    const other = ticketScope("neighbour", "cashier", "one");
    saveDraft(scope, draft);
    saveDraft(other, draft);
    const [ticket] = deviceTickets("store");
    expect(ticket.identity).toMatchObject({ cashierId: "cashier", registerId: "one", cashSessionId: "morning" });
    expect(ticket.tenders()).toEqual([{ method: "cash", amount: 1.05 }]);
    expect(() => ticket.finish("")).toThrow();
    saveDraft(scope, { ...draft, cashText: "2.00", previousCommandId: "first", commandId: "updated" }, "first");
    expect(() => ticket.finish("receipt")).toThrow();
    const [changed] = deviceTickets("store");
    expect(changed.tenders()[0].amount).toBe(2);
    changed.finish("resolution");
    expect(loadDraft(scope)).toBeNull();
    expect(unresolvedCount("store")).toBe(0);
    expect(unresolvedCount("neighbour")).toBe(1);
    expect(loadDraft(other)?.cashText).toBe("1.05");
  });

  it("counts one payment per local operator/register without reading another cashier's ticket", () => {
    const two = ticketScope("store", "other", "disabled");
    saveDraft(scope, draft);
    startCheckout(scope, input);
    saveDraft(two, draft);
    saveDraft(ticketScope("store-x", "other", "two"), draft);
    expect(unresolvedCount("store")).toBe(2);
    expect(unresolvedCount("elsewhere")).toBe(0);
    localStorage.setItem(two + ".accepted", "unreadable");
    expect(unresolvedCount("store")).toBe(2);
    finishCheckout(scope, pendingCheckout(scope)!.idempotencyKey, true);
    expect(unresolvedCount("store")).toBe(1);
    localStorage.setItem(scope + ".hold", "unreadable");
    expect(unresolvedCount("store")).toBe(2);
  });

  it("does not revive a recovered hold when an unrelated receipt replaces the latest completion", () => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, { ...draft, cashText: "" });
    const own = sessionStorage.getItem(draftKey(from))!;
    localStorage.setItem(holdKey(from), JSON.stringify({ ...input, paymentMethod: "cash", idempotencyKey: "first" }));
    finishHold(from, "first"); // The duplicated tab inherited the same session draft.
    localStorage.setItem(completionKey(from), "local.second");
    sessionStorage.setItem(draftKey(from), own);
    expect(loadDraft(from)).toBeNull();
    expect(() => prepareAssignment("store", "cashier", "one", "first")).toThrow();
    expect(() => startCheckout(from, input)).toThrow();
  });

  it("does not let a confirmed supervisor review become a new note or first assignment", () => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, draft);
    const [review] = deviceTickets("store");
    review.beginReview();
    expect(() => saveDraft(from, { ...draft, note: "edit", commandId: "second", previousCommandId: "first" }, "first")).toThrow();
    expect(() => prepareAssignment("store", "cashier", "one", "first")).toThrow();
    expect(() => startCheckout(from, input)).toThrow();
    expect(loadDraft(from)?.cashText).toBe("1.05");
    review.finish("decision");
    expect(loadDraft(from)).toBeNull();
    expect(unresolvedCount("store")).toBe(0);
  });

  it("retains the original payment identity across a review and a reload before first checkout", () => {
    saveDraft(scope, draft);
    const [review] = deviceTickets("store");
    expect(startCheckout(scope, input).idempotencyKey).toBe(review.identity.key);
  });

  it("keeps a pending identity until that exact sale is confirmed", () => {
    saveDraft(scope, draft);
    const saved = startCheckout(scope, { ...input, approvalToken: "never-persist" });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/never-persist|cost/);
    expect(() => startCheckout(scope, input)).toThrow();
    finishCheckout(scope, "another-key", true);
    expect(pendingCheckout(scope)).toEqual(JSON.parse(JSON.stringify(saved)));
    finishCheckout(scope, saved.idempotencyKey, true);
    expect(pendingCheckout(scope)).toBeNull();
    expect(loadDraft(scope)).toBeNull();
  });

  it("leaves an unrelated basket intact when another tab resolves its pending sale", () => {
    saveDraft(scope, { ...draft, commandId: "another", cashText: "", cashReceived: 0 });
    const saved = startCheckout(scope, input);
    finishCheckout(scope, saved.idempotencyKey, true);
    expect(loadDraft(scope)?.commandId).toBe("another");
  });

  it("keeps accepted tender through a closed tab and a validation rejection", () => {
    const payment = { method: "card" as const, amount: 0.50, terminalConfirmed: true };
    saveDraft(scope, { ...draft, payments: [payment] });
    const pending = startCheckout(scope, input);
    sessionStorage.clear();
    finishCheckout(scope, pending.idempotencyKey, false);
    expect(loadDraft(scope)?.payments).toEqual([payment]);
    expect(() => saveDraft(scope, { ...draft, commandId: "separate", payments: [payment] })).toThrow();
    expect(unsettledTicket(scope)).toBe(true);
  });

  it("preserves counted cash when a new tab retries and the server rejects the sale", () => {
    saveDraft(scope, draft);
    const saved = startCheckout(scope, input);
    sessionStorage.clear();
    finishCheckout(scope, saved.idempotencyKey, false);
    expect(loadDraft(scope)).toMatchObject({ commandId: "first", cashText: "1.05" });
    expect(unsettledTicket(scope)).toBe(true);
    expect(() => saveDraft(scope, { ...draft, commandId: "other" })).toThrow();
  });

  it("grants one original receipt and refuses to reopen a resolved command", () => {
    saveDraft(scope, draft);
    const saved = startCheckout(scope, input);
    expect(finishCheckout(scope, saved.idempotencyKey, true)).toEqual({ clear: true, original: true });
    expect(finishCheckout(scope, saved.idempotencyKey, true)).toEqual({ clear: true, original: false });
    expect(() => saveDraft(scope, draft)).toThrow();
    expect(() => startCheckout(scope, input)).toThrow();
  });

  it("holds a counted cash draft on its drawer and isolates it from other people", () => {
    saveDraft(scope, draft);
    expect(unsettledTicket(scope)).toBe(true);
    expect(loadDraft(ticketScope("store", "cashier", "two"))).toBeNull();
    expect(loadDraft(ticketScope("store", "other", "one"))).toBeNull();
    expect(loadDraft(ticketScope("branch", "cashier", "one"))).toBeNull();
    saveDraft(scope, { ...draft, cashText: "", cashReceived: 0 });
    expect(unsettledTicket(scope)).toBe(false);
  });
});
