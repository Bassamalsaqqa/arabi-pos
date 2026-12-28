import { beforeEach, describe, expect, it, vi } from "vitest";
import { canTakeTender } from "@/services/tenderLock";
import { deviceTickets } from "@/services/deviceTickets";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import {
  acceptedKey, cashReturnKey, completionKey, deviceId, draftKey, finishHold, holdKey, prepareAssignment, finishAssignment, unresolvedCount, finishCheckout, loadDraft, pendingCheckout, pendingKey, saveDraft, startCheckout, ticketScope, unsettledTicket,
  clearReviewedCash, openTicketKey, retireCheckout, reviewedCash, reviewKey, ticketClosed, type TicketDraft,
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

  it("retains the split but excludes unconfirmed keyboard cash from review and checkout", () => {
    const payments = [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }];
    const ticket = { ...draft, cashText: "", unconfirmedCashText: "000003", cashReceived: 0, changeDue: 0, payments };
    saveDraft(scope, ticket);
    const stored = loadDraft(scope);
    expect(stored).toMatchObject({ cashText: "", unconfirmedCashText: "000003", payments });
    expect(unsettledTicket(scope)).toBe(true);
    expect(deviceTickets("store")[0].tenders()).toEqual(payments);
    expect(() => startCheckout(scope, buildPosOrderInput(ticket, "cashier", "morning", ticket.commandId))).toThrow("Reconcile");
    expect(localStorage.getItem(pendingKey(scope))).toBeNull();
    expect(loadDraft(scope)).toEqual(stored);
  });

  it("keeps both paused cash amounts outside payment and checkout until a choice is made", () => {
    const ticket = { ...draft, cashText: "", cashReceived: 0, changeDue: 0,
      priorCashText: "1", unconfirmedCashText: "1000", cashChoice: true as const };
    saveDraft(scope, ticket);
    expect(loadDraft(scope)).toMatchObject({ cashChoice: true, cashText: "", priorCashText: "1", unconfirmedCashText: "1000" });
    expect(deviceTickets("store")[0].tenders()).toEqual([]);
    expect(() => startCheckout(scope, input)).toThrow("Reconcile");
    expect(localStorage.getItem(pendingKey(scope))).toBeNull();
  });

  it.each([{ priorCashText: "2" }, { unconfirmedCashText: "1007" }, { cashReceived: 1 }, { changeDue: 999 }])(
    "rejects inconsistent paused cash choices %j", patch => {
      localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, cashText: "", cashReceived: 0, changeDue: 0,
        priorCashText: "1", unconfirmedCashText: "1000", cashChoice: true, ...patch }));
      expect(() => loadDraft(scope)).toThrow("Invalid saved draft");
    },
  );

  it("rejects conflicting confirmed and unconfirmed keyboard cash", () => {
    localStorage.setItem(acceptedKey(scope), JSON.stringify({ ...draft, unconfirmedCashText: "000003" }));
    expect(() => loadDraft(scope)).toThrow("Invalid saved draft");
  });

  it("requires the original device for every rewrite, release or transfer of an older accepted ticket", () => {
    const from = ticketScope("store", "cashier");
    const saved = JSON.stringify(draft);
    localStorage.setItem(acceptedKey(from), saved);
    const loaded = loadDraft(from)!;
    expect(() => saveDraft(from, loaded, draft.commandId)).toThrow();
    expect(() => saveDraft(from, { ...loaded, cashText: "" }, draft.commandId)).toThrow();
    expect(() => prepareAssignment("store", "cashier", "one", draft.commandId)).toThrow();
    expect(() => startCheckout(from, input)).toThrow();
    expect(() => finishCheckout(from, "replacement." + draft.commandId, true)).toThrow();
    expect(localStorage.getItem("pos.v2.device")).toBeNull();
    expect(localStorage.getItem(acceptedKey(from))).toBe(saved);
    expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    expect(unresolvedCount("store")).toBe(1);
  });

  it.each([ticketScope("store", "cashier", "two"), ticketScope("other", "staff"), "pos.v2.remote.other.staff.counter"])(
    "blocks replacement ID creation without reading another journal at %s", other => {
      const key = acceptedKey(other);
      localStorage.setItem(key, "private journal");
      const read = vi.spyOn(Storage.prototype, "getItem");
      try {
        expect(() => deviceId()).toThrow("Payment device");
        expect(() => saveDraft(scope, { ...draft, ticketId: "new", cashText: "" }, undefined, true)).toThrow("Payment device");
        expect(() => saveDraft(scope, draft)).toThrow("Payment device");
        expect(() => startCheckout(scope, input)).toThrow("Payment device");
        expect(read).not.toHaveBeenCalledWith(key);
      } finally { read.mockRestore(); }
      expect(localStorage.getItem("pos.v2.device")).toBeNull();
      expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
      expect(localStorage.getItem(pendingKey(scope))).toBeNull();
      expect(localStorage.getItem(key)).toBe("private journal");
    },
  );

  it.each(["thrown", "missing"])("fails closed on a %s storage enumeration result", failure => {
    localStorage.setItem(acceptedKey(scope), JSON.stringify(draft));
    const key = vi.spyOn(Storage.prototype, "key").mockImplementation(() => {
      if (failure === "thrown") throw new Error("Storage unavailable");
      return null;
    });
    try {
      expect(() => deviceId()).toThrow();
      expect(unresolvedCount("store")).toBeNull();
      expect(() => deviceTickets("store")).toThrow();
    } finally { key.mockRestore(); }
    expect(localStorage.getItem("pos.v2.device")).toBeNull();
  });

  it.each(["replacement", "duplicate", "unknown"])("rejects an unstable device inventory (%s)", scenario => {
    localStorage.setItem("unrelated", "one");
    localStorage.setItem(acceptedKey(scope), JSON.stringify(draft));
    const key = Storage.prototype.key;
    const scan = vi.spyOn(Storage.prototype, "key").mockImplementation(function (this: Storage, i) {
      if (scenario === "duplicate") return "unrelated";
      if (scenario === "unknown") return "unrelated-" + i;
      const name = key.call(this, i);
      if (i === 0) {
        localStorage.removeItem("unrelated");
        localStorage.setItem("other", "two");
      }
      return name;
    });
    try {
      expect(() => deviceId()).toThrow();
      expect(localStorage.getItem("pos.v2.device")).toBeNull();
    } finally { scan.mockRestore(); }
    expect(localStorage.getItem(acceptedKey(scope))).toBe(JSON.stringify(draft));
  });

  it.each(["wrong device", "wrong cash", "broken", "invalid claim"])(
    "protects a legacy register journal with conflicting linked cash evidence (%s)", conflict => {
      const key = cashReturnKey(ticketScope("store", "cashier"), draft.commandId);
      const id = deviceId();
      const saved = JSON.stringify(draft);
      localStorage.setItem(acceptedKey(scope), saved);
      const [before] = deviceTickets("store");
      const marker = conflict === "broken" ? "{" : JSON.stringify([
        conflict === "wrong device" ? "original" : id, conflict === "wrong cash" ? "4.00" : draft.cashText,
        conflict === "invalid claim" ? " " : "claim",
      ]);
      localStorage.setItem(key, marker);
      expect(() => deviceTickets("store")).toThrow();
      expect(() => before.tenders()).toThrow();
      expect(() => before.beginReview()).toThrow();
      expect(() => before.finish("resolved")).toThrow();
      expect(() => saveDraft(scope, draft, draft.commandId)).toThrow();
      expect(() => startCheckout(scope, input)).toThrow();
      expect(() => finishCheckout(scope, id + "." + draft.commandId, true)).toThrow();
      expect(localStorage.getItem(key)).toBe(marker);
      expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
      expect(localStorage.getItem(completionKey(scope))).toBeNull();
      expect(localStorage.getItem(reviewKey(scope))).toBeNull();
    },
  );

  it.each(["review", "completion", "checkout"])("preserves an older ticket when its linked %s belongs to the original device", kind => {
    const key = kind === "review" ? reviewKey(scope) : completionKey(scope);
    const device = deviceId();
    const saved = JSON.stringify(draft);
    localStorage.setItem(acceptedKey(scope), saved);
    if (kind === "checkout") startCheckout(scope, input);
    else localStorage.setItem(key, device + "." + draft.commandId);
    localStorage.setItem("pos.v2.device", "replacement");
    expect(() => deviceTickets("store")).toThrow();
    expect(() => saveDraft(scope, draft, draft.commandId)).toThrow();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    localStorage.setItem("pos.v2.device", device);
    expect(deviceTickets("store")[0].identity.key).toBe(device + "." + draft.commandId);
  });

  it("rechecks the exact linked cash claim before supervisor cleanup", () => {
    const key = cashReturnKey(ticketScope("store", "cashier"), draft.commandId);
    const id = deviceId();
    const saved = JSON.stringify(draft);
    localStorage.setItem(acceptedKey(scope), saved);
    localStorage.setItem(key, JSON.stringify([id, draft.cashText]));
    const [first] = deviceTickets("store");
    const current = JSON.stringify([id, draft.cashText, "new-claim"]);
    localStorage.setItem(key, current);
    expect(() => first.tenders()).toThrow();
    expect(() => first.finish("stale")).toThrow();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(localStorage.getItem(key)).toBe(current);
    const [confirmed] = deviceTickets("store");
    confirmed.beginReview();
    confirmed.finish("confirmed");
    expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("does not release a matching cash return for a different device's completion", () => {
    const key = cashReturnKey(ticketScope("store", "cashier"), draft.commandId);
    const marker = JSON.stringify([deviceId(), draft.cashText]);
    const saved = JSON.stringify(draft);
    localStorage.setItem(acceptedKey(scope), saved);
    localStorage.setItem(key, marker);
    expect(() => finishCheckout(scope, "replacement." + draft.commandId, true)).toThrow();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(localStorage.getItem(key)).toBe(marker);
    expect(localStorage.getItem(completionKey(scope))).toBeNull();
  });

  it("initializes a fresh register without a scan of empty storage and reuses its ID without scanning", () => {
    const key = vi.spyOn(Storage.prototype, "key");
    try {
      const id = deviceId();
      saveDraft(scope, draft);
      expect(startCheckout(scope, input).idempotencyKey).toBe(id + "." + draft.commandId);
      expect(deviceId()).toBe(id);
      expect(key).not.toHaveBeenCalled();
    } finally { key.mockRestore(); }
  });

  it("ignores unrelated, retired and cleared storage keys on a new device", () => {
    localStorage.setItem(acceptedKey(scope), "prior");
    localStorage.removeItem(acceptedKey(scope));
    for (const key of ["unrelated.accepted", "pos.v2.other.a.b.c.accepted", scope + ".open.accepted",
      acceptedKey(scope) + ".old", completionKey(scope), "prefix." + acceptedKey(scope)]) localStorage.setItem(key, "old");
    expect(unresolvedCount("store")).toBe(0);
    expect(deviceTickets("store")).toEqual([]);
    saveDraft(scope, draft);
    expect(deviceTickets("store")[0].identity.key).toBe(deviceId() + "." + draft.commandId);
  });

  it.each([
    { lines: [null] },
    { lines: [{ ...draft.lines[0], product: null }] },
    { lines: [{ ...draft.lines[0], modifiers: [null] }] },
    { lines: [{ ...draft.lines[0], scannedCodes: [{}] }] },
    { lines: [{ ...draft.lines[0], discount: { type: "percentage", value: 1e308, reasonCode: "staff" } }] },
    { payments: [null] },
    { payments: [{ method: "card", amount: 1, terminalReference: {} }] },
    { terminal: { terminalConfirmed: true, terminalReference: [] } },
    { cashText: {} },
    { priorCashText: {} },
    { priorCashText: "0.00" },
    { priorCashText: "1.001" },
    { priorCashText: "10.00", cashText: "12.00" },
    { pendingRemoval: 0 },
  ])("rejects an unsafe tab draft without clearing it %j", fields => {
    const saved = JSON.stringify({ ...draft, cashText: "", ...fields });
    sessionStorage.setItem(draftKey(scope), saved);
    expect(() => loadDraft(scope)).toThrow("Invalid saved draft");
    expect(sessionStorage.getItem(draftKey(scope))).toBe(saved);
  });

  it("checks typed cash and the drawer before first posting, including older drafts without a drawer or unit", () => {
    saveDraft(scope, { ...draft, cashReceived: 0, changeDue: 0 });
    const saved = localStorage.getItem(acceptedKey(scope));
    expect(() => startCheckout(scope, { ...input, cashSessionId: "another" })).toThrow();
    expect(() => startCheckout(scope, { ...input, payments: [{ method: "cash", amount: 1, tenderedAmount: 2, changeAmount: 1 }] })).toThrow();
    expect(localStorage.getItem(pendingKey(scope))).toBeNull();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    const older = { ...draft, cashSessionId: undefined,
      lines: [{ ...draft.lines[0], product: { ...draft.lines[0].product, unit: undefined } }] };
    saveDraft(scope, older);
    const command = startCheckout(scope, buildPosOrderInput(older, "cashier", "morning", older.commandId));
    expect(pendingCheckout(scope)).toEqual(JSON.parse(JSON.stringify(command)));
  });

  function expectMismatchBlocked(recorded: TicketDraft, command: typeof input, fields: Partial<typeof input>) {
    saveDraft(scope, recorded);
    const accepted = localStorage.getItem(acceptedKey(scope));
    expect(() => startCheckout(scope, { ...command, ...fields })).toThrow("Reconcile the recorded tender first");
    expect(localStorage.getItem(pendingKey(scope))).toBeNull();
    const pending = startCheckout(scope, command);
    const saved = JSON.stringify({ ...pending, ...fields });
    localStorage.setItem(pendingKey(scope), saved);
    expect(() => pendingCheckout(scope)).toThrow("Recorded payment identity changed");
    expect(localStorage.getItem(pendingKey(scope))).toBe(saved);
    expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
  }

  it.each([
    { terminalReference: "other" }, { terminalConfirmed: false }, { method: "cash" as const }, { amount: 0.4 }, { customerId: "different" },
  ])("rejects changed split payment details before posting and on reload %j", fields => {
    const card = { method: "card" as const, amount: 0.5, terminalReference: "original", terminalConfirmed: true };
    const split = { ...draft, payments: [card], cashText: "0.55", cashReceived: 0.55 };
    const command = buildPosOrderInput(split, "cashier", "morning", draft.commandId);
    expectMismatchBlocked(split, command, { payments: [{ ...card, ...fields }, command.payments[1]] });
  });

  const modifier = { groupId: "size", optionId: "large", name: "Large", nameAr: "كبير", priceDelta: 0.5 };
  const discount = { type: "fixed" as const, value: 1, reasonCode: "other" as const, reasonNote: "Sample" };
  const held: TicketDraft = {
    ...draft, heldOrderId: "hold", heldClaimKey: "claim",
    lines: [{ ...draft.lines[0], quantity: 2, modifiers: [modifier], discount,
      scannedCodes: ["water", "123"], chosenCodes: ["shared"],
      product: { ...draft.lines[0].product, sku: "water", barcode: "123", nameAr: "ماء" } }],
    orderDiscount: { type: "percentage", value: 50, reasonCode: "promotion" },
  };
  const sale = buildPosOrderInput(held, "cashier", "morning", held.commandId);
  const item = sale.items[0];
  const changedItem = (fields: Partial<typeof item>) => ({ items: [{ ...item, ...fields }] });

  it.each([
    changedItem({ productId: "other" }), changedItem({ quantity: 1 }), changedItem({ unitPrice: 2 }),
    changedItem({ quantity: 1, unitPrice: 2.5 }),
    changedItem({ unit: "box" }), changedItem({ lineTotal: 4 }), { items: [item, item] },
    changedItem({ name: "Other" }), changedItem({ nameAr: "آخر" }), changedItem({ sku: "other" }), changedItem({ barcode: "321" }),
    changedItem({ scannedCodes: ["water"] }), changedItem({ chosenCodes: ["other"] }),
    changedItem({ scannedCodes: ["shared"], chosenCodes: ["water", "123"] }),
    changedItem({ modifiers: [{ ...modifier, groupId: "other" }] }), changedItem({ modifiers: [{ ...modifier, optionId: "small" }] }),
    changedItem({ modifiers: [{ ...modifier, priceDelta: 1 }], unitPrice: 0.5 }), changedItem({ modifiers: [{ ...modifier, name: "Small" }] }),
    changedItem({ discount: { ...discount, reasonNote: "Changed" } }), changedItem({ discount: undefined }),
    { orderDiscount: discount }, { orderDiscount: { ...held.orderDiscount!, reasonCode: "staff" as const } },
    { heldOrderId: "other" }, { heldClaimKey: "another" },
  ])("rejects a changed sale before posting and on recovery %j", fields => {
    expectMismatchBlocked(held, sale, fields);
  });

  it("keeps a resumed hold paid in cash with an omitted line total and reordered fields", () => {
    saveDraft(scope, { ...held, paymentMethod: "card" });
    const { quantity, ...details } = item;
    const command = startCheckout(scope, { ...sale, items: [{ quantity, ...details, lineTotal: undefined }] });
    expect(pendingCheckout(scope)).toEqual(JSON.parse(JSON.stringify(command)));
  });

  it("keeps an older confirmed terminal payment with its trimmed reference", () => {
    const card: TicketDraft = { ...draft, cashText: "", paymentMethod: "card",
      terminal: { terminalConfirmed: true, terminalReference: " 123 " } };
    saveDraft(scope, card);
    startCheckout(scope, buildPosOrderInput(card, "cashier", "morning", card.commandId));
    expect(pendingCheckout(scope)?.payments).toEqual([{ method: "card", amount: 1, terminalConfirmed: true, terminalReference: "123" }]);
  });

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

  it.each(["0.00", ""])("protects legacy return %j across register assignment without counting it as cash", cashText => {
    const from = ticketScope("store", "cashier");
    const entry = { ...draft, cashText };
    const key = cashReturnKey(from, entry.commandId);
    const marker = JSON.stringify([deviceId(), entry.cashText]);
    localStorage.setItem(acceptedKey(from), JSON.stringify(entry));
    localStorage.setItem(key, marker);
    prepareAssignment("store", "cashier", "one", entry.commandId);
    sessionStorage.clear(); // Another tab finishes the confirmed assignment.
    finishAssignment("store", "cashier", "one");
    expect(loadDraft(from)).toBeNull();
    expect(loadDraft(scope)).toMatchObject({ commandId: entry.commandId, cashText });
    expect(localStorage.getItem(acceptedKey(scope))).not.toBeNull();
    expect(localStorage.getItem(key)).toBe(marker);
    expect(deviceTickets("store")[0].tenders()).toEqual([]);
    expect(unsettledTicket(scope)).toBe(true);
  });

  it.each(["restore", "replace", "clear"])("rejects a stale %s of a same-command card checkpoint", change => {
    const unpaid = { ...draft, cashText: "", cashReceived: 0, changeDue: 0 };
    const card = { method: "card" as const, amount: 0.5, terminalConfirmed: true, terminalReference: "confirmed" };
    saveDraft(scope, { ...unpaid, payments: [card] });
    const recorded = localStorage.getItem(acceptedKey(scope));
    const stale = change === "clear" ? { ...unpaid, lines: [] }
      : change === "replace" ? { ...unpaid, payments: [{ ...card, terminalReference: "different" }] } : unpaid;
    expect(() => saveDraft(scope, stale, draft.commandId)).toThrow();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(recorded);
    expect(unsettledTicket(scope)).toBe(true);
  });

  it("does not let a stale tab demote an unresolved return by naming its previous command", () => {
    const saved = JSON.stringify({ ...draft, cashText: "" });
    const key = cashReturnKey(ticketScope("store", "cashier"), draft.commandId);
    const marker = JSON.stringify([deviceId(), ""]);
    localStorage.setItem(acceptedKey(scope), saved);
    localStorage.setItem(key, marker);
    saveDraft(scope, { ...draft, cashText: "", commandId: "stale", previousCommandId: draft.commandId });
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(localStorage.getItem(key)).toBe(marker);
    expect(unresolvedCount("store")).toBe(1);
  });

  it("keeps a tab's invalid cash separate from a peer's counted cash", () => {
    saveDraft(scope, draft);
    const accepted = localStorage.getItem(acceptedKey(scope));
    saveDraft(scope, { ...draft, commandId: "another", cashText: "10.123" });
    expect(loadDraft(scope)?.cashText).toBe("10.123");
    expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
    expect(() => saveDraft(scope, { ...draft, commandId: "new", previousCommandId: "another" })).toThrow();
    sessionStorage.clear();
    expect(loadDraft(scope)?.cashText).toBe("1.05");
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

  it.each(["missing", "changed"])("refuses accepted-only inspection with a %s device ID", change => {
    saveDraft(scope, draft);
    const saved = localStorage.getItem(acceptedKey(scope));
    const [ticket] = deviceTickets("store");
    if (change === "missing") localStorage.removeItem("pos.v2.device");
    else localStorage.setItem("pos.v2.device", "changed");
    expect(() => ticket.tenders()).toThrow();
    expect(() => ticket.beginReview()).toThrow();
    expect(() => ticket.finish("resolved")).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect(localStorage.getItem("pos.v2.device")).toBe(change === "missing" ? null : "changed");
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(localStorage.getItem(completionKey(scope))).toBeNull();
    expect(localStorage.getItem(reviewKey(scope))).toBeNull();
  });

  it("keeps an older accepted journal locked until its original review device is restored", () => {
    const device = deviceId();
    const saved = JSON.stringify(draft);
    localStorage.setItem(acceptedKey(scope), saved);
    const [ticket] = deviceTickets("store");
    ticket.beginReview();
    localStorage.setItem("pos.v2.device", "replacement");
    expect(() => ticket.finish("confirmed")).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(JSON.parse(localStorage.getItem(reviewKey(scope))!)).toEqual({ key: ticket.identity.key, commandId: draft.commandId, claim: null });
    localStorage.setItem("pos.v2.device", device);
    deviceTickets("store")[0].finish("confirmed");
    expect(unsettledTicket(scope)).toBe(false);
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

  const markerKey = cashReturnKey(ticketScope("store", "cashier"), draft.commandId);
  const claim = (id: string) => JSON.stringify([deviceId(), draft.cashText, id]);

  it.each(["replaced", "appeared", "removed", "unchanged", "absent"])(
    "binds the cashier and reopened supervisor to the exact claim at review (%s)", change => {
      saveDraft(scope, draft);
      if (change !== "absent" && change !== "appeared") localStorage.setItem(markerKey, claim("first"));
      const [ticket] = deviceTickets("store");
      ticket.beginReview();
      const key = ticket.identity.key;
      if (change === "replaced" || change === "appeared") localStorage.setItem(markerKey, claim("second"));
      if (change === "removed") localStorage.removeItem(markerKey);
      sessionStorage.clear();
      if (change === "unchanged" || change === "absent") {
        expect(reviewedCash(scope)?.key).toBe(key);
        expect(clearReviewedCash(scope, key)).toBe(true);
        expect(localStorage.getItem(markerKey)).toBeNull();
        expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
        expect(unresolvedCount("store")).toBe(0);
        return;
      }
      const before = { ...localStorage };
      expect(() => ticket.finish("confirmed")).toThrow();
      expect(() => clearReviewedCash(scope, key)).toThrow();
      expect(() => deviceTickets("store")).toThrow();
      expect(() => finishCheckout(scope, key, true)).toThrow();
      expect(unresolvedCount("store")).toBe(1);
      expect(unsettledTicket(scope)).toBe(true);
      expect({ ...localStorage }).toEqual(before);
    },
  );

  it.each(["legacy", "current"])("keeps a return under review unavailable to checkout, edits and assignment (%s)", format => {
    const from = ticketScope("store", "cashier");
    saveDraft(from, draft);
    localStorage.setItem(markerKey, claim("first"));
    const [ticket] = deviceTickets("store");
    if (format === "legacy") localStorage.setItem(reviewKey(from), ticket.identity.key);
    else ticket.beginReview();
    const before = { ...localStorage };
    expect(canTakeTender(from, draft.commandId)).toBe(false);
    expect(() => prepareAssignment("store", "cashier", "one", draft.commandId)).toThrow();
    expect(() => startCheckout(from, input)).toThrow();
    expect(() => saveDraft(from, { ...draft, cashText: "", commandId: "edit", previousCommandId: draft.commandId }, draft.commandId)).toThrow();
    expect(() => finishCheckout(from, ticket.identity.key, true)).toThrow();
    expect(unsettledTicket(from)).toBe(true);
    expect(unresolvedCount("store")).toBe(1);
    expect({ ...localStorage }).toEqual(before);
  });

  it.each([false, true])("blocks an ambiguous legacy review even after interrupted completion (%s)", completed => {
    saveDraft(scope, draft);
    const key = deviceTickets("store")[0].identity.key;
    localStorage.setItem(reviewKey(scope), key);
    localStorage.setItem(markerKey, claim("unverified"));
    if (completed) {
      localStorage.setItem(completionKey(scope), key);
      localStorage.removeItem(acceptedKey(scope));
    }
    const before = { ...localStorage };
    expect(() => reviewedCash(scope)).toThrow();
    expect(() => clearReviewedCash(scope, key)).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect(unresolvedCount("store")).toBe(1);
    expect({ ...localStorage }).toEqual(before);
  });

  it("recovers a legacy review without a linked return and does not touch an independent marker", () => {
    saveDraft(scope, draft);
    const key = deviceTickets("store")[0].identity.key;
    localStorage.setItem(reviewKey(scope), key);
    const other = cashReturnKey(ticketScope("store", "someone-else"), draft.commandId);
    localStorage.setItem(other, "independent");
    expect(reviewedCash(scope)?.key).toBe(key);
    expect(deviceTickets("store")[0].identity.key).toBe(key);
    expect(clearReviewedCash(scope, key)).toBe(true);
    expect(localStorage.getItem(other)).toBe("independent");
    expect(unresolvedCount("store")).toBe(0);
  });

  it.each(["removed", "replaced", "appeared"])("keeps a %s claim unresolved after accepted cleanup interrupted the review", change => {
    saveDraft(scope, draft);
    if (change !== "appeared") localStorage.setItem(markerKey, claim("original"));
    const [ticket] = deviceTickets("store");
    ticket.beginReview();
    localStorage.setItem(completionKey(scope), ticket.identity.key);
    localStorage.removeItem(acceptedKey(scope));
    if (change === "removed") localStorage.removeItem(markerKey);
    else localStorage.setItem(markerKey, claim("different"));
    const saved = { ...localStorage };
    expect(() => reviewedCash(scope)).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect(unresolvedCount("store")).toBe(1);
    expect({ ...localStorage }).toEqual(saved);
  });

  it("does not infer missing claim evidence as a reviewed absence", () => {
    saveDraft(scope, draft);
    const [ticket] = deviceTickets("store");
    ticket.beginReview();
    const key = ticket.identity.key;
    localStorage.setItem(reviewKey(scope), JSON.stringify({ key, commandId: draft.commandId }));
    const saved = { ...localStorage };
    expect(() => reviewedCash(scope)).toThrow();
    expect(() => clearReviewedCash(scope, key)).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect({ ...localStorage }).toEqual(saved);
  });

  it("blocks a late ordinary checkout response from clearing an unexpected return", () => {
    saveDraft(scope, draft);
    const pending = startCheckout(scope, input);
    localStorage.setItem(markerKey, claim("late"));
    const saved = { ...localStorage };
    expect(() => finishCheckout(scope, pending.idempotencyKey, true, pending)).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect({ ...localStorage }).toEqual(saved);
  });

  it.each(["device", "cashier"])("resumes confirmed %s cleanup after each interrupted removal", actor => {
    const ticketId = "replacement";
    for (const marked of [false, true]) for (const stop of [
      acceptedKey(scope), openTicketKey(scope, ticketId), ...(marked ? [markerKey] : []), reviewKey(scope),
    ]) {
      localStorage.clear();
      saveDraft(scope, { ...draft, ticketId }, undefined, true);
      retireCheckout(scope, startCheckout(scope, input, ticketId));
      if (marked) localStorage.setItem(markerKey, claim("original"));
      const [ticket] = deviceTickets("store");
      const { key } = ticket.identity;
      ticket.beginReview();
      const remove = Storage.prototype.removeItem;
      const failure = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, item) {
        if (item === stop) throw new Error("Interrupted");
        remove.call(this, item);
      });
      try {
        expect(() => actor === "device" ? ticket.finish("confirmed") : clearReviewedCash(scope, key)).toThrow("Interrupted");
      } finally { failure.mockRestore(); }
      sessionStorage.clear();
      expect(localStorage.getItem(completionKey(scope))).toBe(key);
      if (actor === "cashier") {
        const remaining = reviewedCash(scope);
        if (remaining) expect(clearReviewedCash(scope, remaining.key)).toBe(true);
      } else {
        const [remaining] = deviceTickets("store");
        if (remaining) remaining.finish("confirmed");
      }
      expect(localStorage.getItem(reviewKey(scope))).toBeNull();
      expect(reviewedCash(scope)).toBeNull();
      expect(localStorage.getItem(markerKey)).toBeNull();
      expect(deviceTickets("store")).toEqual([]);
      expect(unsettledTicket(scope)).toBe(false);
      expect(ticketClosed(scope, ticketId)).toBe(true);
      expect(() => startCheckout(scope, { ...input, idempotencyKey: "independent" })).not.toThrow();
    }
  });

  it.each(["missing", "different completion", "changed device", "pending checkout"])("preserves review evidence with %s after losing the accepted record", change => {
    saveDraft(scope, draft);
    const [ticket] = deviceTickets("store");
    ticket.beginReview();
    localStorage.removeItem(acceptedKey(scope));
    if (change !== "missing") localStorage.setItem(completionKey(scope), ticket.identity.key);
    if (change === "different completion") localStorage.setItem(completionKey(scope), deviceId() + ".another");
    if (change === "changed device") localStorage.setItem("pos.v2.device", "changed");
    if (change === "pending checkout") localStorage.setItem(pendingKey(scope), JSON.stringify(input));
    expect(() => reviewedCash(scope)).toThrow();
    expect(() => deviceTickets("store")).toThrow();
    expect(unresolvedCount("store")).toBe(1);
    expect(unsettledTicket(scope)).toBe(true);
    expect(() => startCheckout(scope, { ...input, idempotencyKey: "independent" })).toThrow();
    expect(JSON.parse(localStorage.getItem(reviewKey(scope))!)).toEqual({ key: ticket.identity.key, commandId: draft.commandId, claim: null });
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
    const split = { ...draft, payments: [payment], changeDue: 0.55 };
    saveDraft(scope, split);
    const pending = startCheckout(scope, buildPosOrderInput(split, "cashier", "morning", split.commandId));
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

  it.each(["accepted", "pending"])("can resume cleanup of a corrected receipt after interruption before removing %s", step => {
    const ticketId = "basket";
    saveDraft(scope, { ...draft, ticketId }, undefined, true);
    const original = startCheckout(scope, input, ticketId);
    retireCheckout(scope, original);
    const corrected = startCheckout(scope, input, ticketId);
    const { idempotencyKey } = corrected;
    expect(idempotencyKey).not.toBe(original.idempotencyKey);
    const remove = Storage.prototype.removeItem;
    const interrupted = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
      if (key === scope + "." + step) throw new Error("Tab closed");
      remove.call(this, key);
    });
    try {
      expect(() => finishCheckout(scope, idempotencyKey, true, corrected)).toThrow("Tab closed");
    } finally { interrupted.mockRestore(); }
    expect(localStorage.getItem(acceptedKey(scope)) !== null).toBe(step === "accepted");
    expect(pendingCheckout(scope, "cashier")).toEqual(corrected);
    sessionStorage.clear();
    expect(ticketClosed(scope, ticketId)).toBe(true);
    expect(pendingCheckout(scope, "cashier")).toEqual(corrected);
    expect(deviceTickets("store")[0].identity.key).toBe(idempotencyKey);
    expect(loadDraft(scope)).toBeNull();
    expect(finishCheckout(scope, idempotencyKey, true, corrected)).toEqual({ original: false, clear: true });
    expect(unsettledTicket(scope)).toBe(false);
    expect(localStorage.getItem(openTicketKey(scope, ticketId))).toBeNull();
    expect(() => saveDraft(scope, { ...draft, ticketId })).toThrow();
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
