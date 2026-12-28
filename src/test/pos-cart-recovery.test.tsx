import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { useHoldTicket } from "@/features/pos/hooks/useHoldTicket";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { authTokens } from "@/services/authTokens";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { toast } from "sonner";
import { ApiError } from "@/services/http";
import { deviceTickets } from "@/services/deviceTickets";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import {
  openTicketKey,
  acceptedKey, cashReturnKey, completionKey, deviceId, draftKey, finishAssignment, finishCheckout, holdKey, loadDraft, pendingCheckout, pendingKey,
  prepareAssignment, retireCheckout, saveDraft, startCheckout, terminalKey, tenderTab, ticketScope, unsettledTicket, type TicketDraft,
} from "@/services/ticketStorage";

const auth = vi.hoisted(() => ({ register: undefined as { id: string } | undefined }));
const orders = vi.hoisted(() => ({ recoverCheckout: vi.fn(), checkout: vi.fn() }));
const heldOrders = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders, heldOrders } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" }, ...auth }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

beforeEach(() => authTokens.set("merchant", "cashier-login"));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  auth.register = undefined;
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const draft: TicketDraft = {
  commandId: "original", cashSessionId: "drawer", paymentMethod: "cash", payments: [],
  cashText: "10", cashReceived: 10, changeDue: 0,
  lines: [{ key: "line", quantity: 1, modifiers: [], product: {
    id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
  } }],
};

const counter = ticketScope("shop", "cashier");
const card = { method: "card" as const, amount: 2, terminalConfirmed: true, terminalReference: "TERMINAL-2" };

function openTicket(scope = counter) {
  const client = new QueryClient();
  return renderHook(() => {
    const cart = usePosCart(scope, "drawer", { cashEnabled: true, cardEnabled: true, debtEnabled: false, storeCreditEnabled: false });
    return { cart, handback: useCashReturn(counter, cart, false, false), hold: useHoldTicket(scope, cart, vi.fn()) };
  }, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

function duplicateAtCheckpoint() {
  const original = openTicket();
  act(() => original.result.current.cart.addProduct({ ...draft.lines[0].product, price: 7 }));
  const command = original.result.current.cart.commandId;
  const duplicate = sessionStorage.getItem(draftKey(counter))!;
  const peer = openTicket();
  localStorage.setItem(terminalKey(counter), tenderTab);
  act(() => { expect(original.result.current.cart.addSplitPayment(card, true)).toBe(true); });
  localStorage.removeItem(terminalKey(counter));
  const journal = localStorage.getItem(acceptedKey(counter))!;
  expect(JSON.parse(journal)).toMatchObject({ commandId: command, payments: [card] });
  // A duplicated tab inherited the unpaid basket before the terminal was approved.
  sessionStorage.setItem(draftKey(counter), duplicate);
  return { original, peer, command, journal };
}

it.each([false, true])("restores a duplicate from the card checkpoint after terminal release (blank return %s)", async marked => {
  const { command, journal } = duplicateAtCheckpoint();
  const key = cashReturnKey(counter, command);
  if (marked) localStorage.setItem(key, JSON.stringify([deviceId(), ""]));
  const { result } = openTicket();
  expect(localStorage.getItem(acceptedKey(counter))).toBe(journal);
  expect(unsettledTicket(counter)).toBe(true);
  expect(result.current.cart.payments).toEqual([card]);
  expect(result.current.cart.remainingDue).toBe(5);
  if (marked) {
    expect(result.current.handback.action).toBe("check");
    await act(async () => { await result.current.handback.decide("clear"); });
    expect(localStorage.getItem(key)).toBeNull();
    expect(loadDraft(counter)?.payments).toEqual([card]);
  }
  act(() => result.current.cart.setCashReceived(5));
  const sale = result.current.cart;
  expect(sale.canComplete).toBe(true);
  const posted = startCheckout(counter, buildPosOrderInput(sale.snapshot, "cashier", "drawer", sale.commandId));
  expect(posted.payments).toEqual([card, { method: "cash", amount: 5, tenderedAmount: 5, changeAmount: 0 }]);
  finishCheckout(counter, posted.idempotencyKey, true);
  expect(unsettledTicket(counter)).toBe(false);
});

it.each([false, true])("transfers the checkpoint from a duplicate to the register (blank return %s)", marked => {
  const { command } = duplicateAtCheckpoint();
  const key = cashReturnKey(counter, command);
  if (marked) localStorage.setItem(key, JSON.stringify([deviceId(), ""]));
  const register = ticketScope("shop", "cashier", "till");
  prepareAssignment("shop", "cashier", "till", command);
  finishAssignment("shop", "cashier", "till");
  expect(loadDraft(register)).toMatchObject({ commandId: command, payments: [card] });
  expect(unsettledTicket(register)).toBe(true);
  expect(loadDraft(counter)).toBeNull();
  expect(unsettledTicket(counter)).toBe(false);
  expect(openTicket(register).result.current.handback.action).toBe(marked ? "check" : "normal");
});

it("blocks stale cash before a storage event but lets the terminal owner apply the checkpoint once", () => {
  const { original, peer, journal } = duplicateAtCheckpoint();
  act(() => peer.result.current.cart.setCashReceived(7));
  expect(peer.result.current.cart.stale).toBe(true);
  expect(peer.result.current.cart.failedCash).toBeUndefined();
  expect(peer.result.current.cart.storageFailed).toBe(false);
  expect(localStorage.getItem(acceptedKey(counter))).toBe(journal);
  act(() => { expect(original.result.current.cart.addSplitPayment(card)).toBe(true); });
  expect(loadDraft(counter)?.payments).toEqual([card]);
  act(() => { expect(original.result.current.cart.beginRemoval(0)).toBe(true); });
  act(() => { expect(original.result.current.cart.finishRemoval(true)).toBe(true); });
  expect(unsettledTicket(counter)).toBe(false);
});

it("does not let an unpaid peer hold or clear a checkpoint before the storage event", () => {
  const { peer, journal, command } = duplicateAtCheckpoint();
  act(() => peer.result.current.hold.submit());
  expect(localStorage.getItem(holdKey(counter))).toBeNull();
  act(() => peer.result.current.cart.clearCart());
  expect(peer.result.current.cart.commandId).toBe(command);
  expect(peer.result.current.cart.stale).toBe(true);
  expect(localStorage.getItem(acceptedKey(counter))).toBe(journal);
});

it("preserves a second card checkpoint when an older split is still open", () => {
  const { original } = duplicateAtCheckpoint();
  act(() => { expect(original.result.current.cart.addSplitPayment(card)).toBe(true); });
  const stale = openTicket();
  const second = { ...card, amount: 3, terminalReference: "TERMINAL-3" };
  act(() => { expect(original.result.current.cart.addSplitPayment(second, true)).toBe(true); });
  const journal = localStorage.getItem(acceptedKey(counter));
  act(() => stale.result.current.cart.setCashReceived(5));
  expect(localStorage.getItem(acceptedKey(counter))).toBe(journal);
  act(() => { expect(original.result.current.cart.addSplitPayment(second)).toBe(true); });
  expect(loadDraft(counter)?.payments).toEqual([card, second]);
  act(() => { expect(original.result.current.cart.beginRemoval(0)).toBe(true); });
  const recovered = openTicket();
  act(() => { expect(recovered.result.current.cart.finishRemoval(true)).toBe(true); });
  expect(loadDraft(counter)?.payments).toEqual([second]);
  expect(recovered.result.current.cart.remainingDue).toBe(4);
});

it("marks an unpaid duplicate stale when another tab checkpoints its command", () => {
  const { peer, journal } = duplicateAtCheckpoint();
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: acceptedKey(counter), newValue: journal })); });
  expect(peer.result.current.cart.stale).toBe(true);
});

// Browser tabs share localStorage but duplicate sessionStorage only at creation.
const { JSDOM } = await vi.importActual<{
  JSDOM: new (html: string, options: { url: string }) => { window: Window };
}>("jsdom");

function tabStorage(copy?: Storage): Storage {
  const { window } = new JSDOM("", { url: location.href });
  onTestFinished(() => window.close());
  const session = window.sessionStorage;
  if (copy) for (let i = 0; i < copy.length; i++) {
    const key = copy.key(i)!;
    session.setItem(key, copy.getItem(key)!);
  }
  return session;
}

it.each(["duplicate", "independent", "review"])("retires the edited basket after lost hold response recovery via %s", async recovery => {
  const source = tabStorage();
  vi.stubGlobal("sessionStorage", source);
  const original = openTicket();
  act(() => original.result.current.cart.addProduct(draft.lines[0].product));
  const duplicate = tabStorage(source);
  const away = tabStorage(source);
  act(() => original.result.current.cart.setNote("collect later"));
  const command = original.result.current.cart.commandId;
  heldOrders.create.mockRejectedValueOnce(new Error("Lost response")).mockResolvedValueOnce({ status: "active" });
  act(() => original.result.current.hold.submit("single-use"));
  await waitFor(() => expect(original.result.current.hold.unresolved).toBe(true));
  original.unmount();
  if (recovery === "review") {
    vi.stubGlobal("sessionStorage", tabStorage());
    deviceTickets("shop")[0].finish("resolved");
  } else {
    const peer = recovery === "duplicate" ? duplicate : tabStorage();
    if (recovery === "independent") peer.setItem(draftKey(counter), JSON.stringify({ ...draft, cashText: "", cashReceived: 0 }));
    vi.stubGlobal("sessionStorage", peer);
    const recovered = openTicket();
    await waitFor(() => expect(localStorage.getItem(holdKey(counter))).toBeNull());
    const [submitted, replay] = heldOrders.create.mock.calls.map(call => call[0]);
    expect(replay).toEqual({ ...submitted, idempotencyKey: command, note: "collect later", approvalToken: undefined });
    expect(replay).not.toHaveProperty("ticketId");
    if (recovery === "independent") expect(recovered.result.current.cart.commandId).toBe(draft.commandId);
    else expect(recovered.result.current.cart.lines).toHaveLength(0);
    recovered.unmount();
  }
  localStorage.setItem(completionKey(counter), "device.another");
  for (const session of [source, duplicate, away]) {
    vi.stubGlobal("sessionStorage", session);
    expect(loadDraft(counter)).toBeNull();
  }
});

it("preserves a legacy return across a cold restore with a replacement device and recovers in place", () => {
  const device = deviceId();
  const marker = cashReturnKey(counter, draft.commandId);
  const claim = JSON.stringify([device, draft.cashText]);
  const saved = JSON.stringify(draft);
  localStorage.setItem(acceptedKey(counter), saved);
  localStorage.setItem(marker, claim);
  localStorage.setItem("pos.v2.device", "replacement");
  const till = openTicket();
  expect(localStorage.getItem(acceptedKey(counter))).toBe(saved);
  expect(till.result.current.cart).toMatchObject({ otherPayment: false, storageFailed: true, canComplete: false });
  expect(till.result.current.handback.action).toBe("wait");
  expect(() => deviceTickets("shop")).toThrow();
  expect(localStorage.getItem(marker)).toBe(claim);
  localStorage.setItem("pos.v2.device", device);
  act(() => { window.dispatchEvent(new Event("pos:payment-access")); });
  expect(till.result.current.cart).toMatchObject({ otherPayment: false, storageFailed: false });
  expect(till.result.current.handback.action).toBe("confirm");
  expect(deviceTickets("shop")[0].identity.key).toBe(device + "." + draft.commandId);
  expect(localStorage.getItem(marker)).toBe(claim);
  expect(loadDraft(counter)?.acceptedDeviceId).toBe(device);
});

it.each(["missing", "replaced", "peer"])("distinguishes a peer from live device failure (%s)", change => {
  saveDraft(counter, draft);
  const device = deviceId();
  const till = openTicket();
  if (change === "peer") localStorage.setItem(terminalKey(counter), "peer");
  else if (change === "missing") localStorage.removeItem("pos.v2.device");
  else localStorage.setItem("pos.v2.device", "replacement");
  act(() => { window.dispatchEvent(new StorageEvent("storage", {
    key: change === "peer" ? terminalKey(counter) : "pos.v2.device",
  })); });
  expect(till.result.current.cart.otherPayment).toBe(change === "peer");
  expect(till.result.current.cart.storageFailed).toBe(change !== "peer");
  if (change !== "peer") expect(till.result.current.cart.canComplete).toBe(false);
  localStorage.setItem("pos.v2.device", device);
  localStorage.removeItem(terminalKey(counter));
  act(() => { window.dispatchEvent(new Event("pos:payment-access")); });
  expect(till.result.current.cart).toMatchObject({ otherPayment: false, storageFailed: false, canComplete: true });
});

it.each([false, true])("does not adopt a legacy accepted payment on cart restore without its device (return marker %s)", marked => {
  const device = deviceId();
  const original = JSON.stringify(draft);
  const marker = cashReturnKey(counter, draft.commandId);
  const claim = marked ? JSON.stringify([device, draft.cashText]) : null;
  if (claim) localStorage.setItem(marker, claim);
  localStorage.setItem(acceptedKey(counter), original);
  localStorage.removeItem("pos.v2.device");
  expect(() => deviceTickets("shop")).toThrow();
  const till = openTicket();
  expect(localStorage.getItem("pos.v2.device")).toBeNull();
  expect(till.result.current.cart.storageFailed).toBe(true);
  expect(till.result.current.cart.otherPayment).toBe(false);
  expect(till.result.current.cart.canComplete).toBe(false);
  act(() => till.result.current.cart.setCashReceived(12));
  expect(localStorage.getItem(acceptedKey(counter))).toBe(original);
  expect(localStorage.getItem(marker)).toBe(claim);
  expect(() => deviceTickets("shop")).toThrow();
  till.unmount();
  localStorage.setItem("pos.v2.device", device);
  const recovered = openTicket();
  expect(recovered.result.current.cart.storageFailed).toBe(false);
  expect(deviceTickets("shop")[0].identity.key).toBe(device + "." + draft.commandId);
  expect(JSON.parse(localStorage.getItem(acceptedKey(counter))!)).toMatchObject({ ...draft, acceptedDeviceId: device });
  expect(localStorage.getItem(marker)).toBe(claim);
});

// Before ticketId, applying a checkpoint rotated the command once. Only the
// recorded predecessor connects the unpaid tab to this accepted card.
function preUpgradeSplit() {
  const unpaid = { ...draft, commandId: "unpaid", cashText: "", cashReceived: 0,
    lines: [{ ...draft.lines[0], product: { ...draft.lines[0].product, price: 7 } }] };
  const duplicate = tabStorage();
  duplicate.setItem(draftKey(counter), JSON.stringify(unpaid));
  const applied = { ...unpaid, commandId: "applied", previousCommandId: unpaid.commandId, payments: [card] };
  deviceId(); // This pre-upgrade fixture still has its original browser identity.
  localStorage.setItem(acceptedKey(counter), JSON.stringify(applied));
  vi.stubGlobal("sessionStorage", tabStorage());
  return { duplicate, applied, unpaid };
}

it.each(["cash", "register", "retry"])("retires the proven pre-upgrade predecessor through %s without grouping identical sales", path => {
  const { duplicate, unpaid, applied } = preUpgradeSplit();
  let scope = counter;
  if (path === "register") {
    prepareAssignment("shop", "cashier", "till", applied.commandId);
    finishAssignment("shop", "cashier", "till");
    scope = ticketScope("shop", "cashier", "till");
  }
  if (path === "retry") {
    const accepted = { ...applied, cashText: "5", cashReceived: 5 };
    const key = deviceId() + "." + applied.commandId;
    const pending = buildPosOrderInput(accepted, "cashier", "drawer", key);
    localStorage.setItem(acceptedKey(scope), JSON.stringify(accepted));
    localStorage.setItem(pendingKey(scope), JSON.stringify(pending));
    const recovery = openTicket(scope);
    expect(pendingCheckout(scope)?.idempotencyKey).toBe(key);
    expect(localStorage.getItem(pendingKey(scope))).toBe(JSON.stringify(pending));
    finishCheckout(scope, key, true);
    recovery.unmount();
  } else {
    const recovery = openTicket(scope);
    act(() => recovery.result.current.cart.setCashReceived(5));
    const sale = recovery.result.current.cart;
    expect(sale.canComplete).toBe(true);
    const posted = startCheckout(scope, buildPosOrderInput(sale.snapshot, "cashier", "drawer", sale.commandId), sale.ticketId);
    expect(posted.payments.map(p => [p.method, p.amount])).toEqual([["card", 2], ["cash", 5]]);
    finishCheckout(scope, posted.idempotencyKey, true);
    recovery.unmount();
  }
  localStorage.setItem(completionKey(counter), "device.another");
  vi.stubGlobal("sessionStorage", duplicate);
  expect(loadDraft(counter)).toBeNull();
  const stale = { ...unpaid, cashText: "7", cashReceived: 7 };
  expect(() => startCheckout(counter, buildPosOrderInput(stale, "cashier", "drawer", stale.commandId))).toThrow();
  expect(() => saveDraft(counter, stale)).toThrow();
  sessionStorage.setItem(draftKey(counter), JSON.stringify({ ...unpaid, commandId: "independent" }));
  const other = openTicket();
  act(() => other.result.current.cart.setCashReceived(7));
  expect(other.result.current.cart.canComplete).toBe(true);
});

it("restores the accepted card when the pre-upgrade duplicate opens first", () => {
  const { duplicate } = preUpgradeSplit();
  vi.stubGlobal("sessionStorage", duplicate);
  const recovery = openTicket();
  expect(recovery.result.current.cart.payments).toEqual([card]);
  expect(recovery.result.current.cart.remainingDue).toBe(5);
  expect(sessionStorage.getItem(draftKey(counter))).toBeNull();
});

function advanceSplit() {
  const source = tabStorage();
  vi.stubGlobal("sessionStorage", source);
  const original = openTicket();
  act(() => original.result.current.cart.addProduct({ ...draft.lines[0].product, price: 7 }));
  const duplicate = tabStorage(source);
  expect(duplicate).not.toBe(source);
  const unpaid = loadDraft(counter)!;
  act(() => { expect(original.result.current.cart.addSplitPayment(card, true)).toBe(true); });
  act(() => { expect(original.result.current.cart.addSplitPayment(card)).toBe(true); });
  const applied = original.result.current.cart.commandId;
  expect(applied).not.toBe(unpaid.commandId);
  expect(duplicate.getItem(draftKey(counter))).not.toBeNull();
  original.unmount();
  const finish = () => {
    vi.stubGlobal("sessionStorage", source);
    const active = openTicket();
    act(() => active.result.current.cart.setCashReceived(5));
    const sale = active.result.current.cart;
    expect(sale.commandId).not.toBe(applied);
    const posted = startCheckout(counter, buildPosOrderInput(sale.snapshot, "cashier", "drawer", sale.commandId));
    expect(posted.payments.map(p => [p.method, p.amount])).toEqual([["card", 2], ["cash", 5]]);
    finishCheckout(counter, posted.idempotencyKey, true);
    active.unmount();
    return posted.idempotencyKey;
  };
  return { source, duplicate, unpaid, finish };
}

it.each(["early", "late", "missing"])("cannot sell a duplicate after card and cash advance the command (%s events)", async timing => {
  const { duplicate, unpaid, finish } = advanceSplit();
  vi.stubGlobal("sessionStorage", duplicate);
  const peer = openTicket();
  const applied = localStorage.getItem(acceptedKey(counter));
  const notify = (key: string, newValue: string | null) => act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
  if (timing === "early") notify(acceptedKey(counter), applied);
  const receipt = finish();
  vi.stubGlobal("sessionStorage", duplicate);
  if (timing === "late") notify(acceptedKey(counter), applied);
  if (timing !== "missing") {
    notify(completionKey(counter), receipt);
    notify(acceptedKey(counter), null);
  }
  await act(async () => { peer.result.current.cart.setCashReceived(7); });
  expect(peer.result.current.cart.canComplete).toBe(false);
  const replay = buildPosOrderInput({ ...unpaid, cashReceived: 7 }, "cashier", "drawer", "another-command");
  expect(() => startCheckout(counter, replay, unpaid.ticketId)).toThrow();
  expect(localStorage.getItem(acceptedKey(counter))).toBeNull();
  expect(loadDraft(counter)).toBeNull();
  expect(localStorage.getItem(pendingKey(counter))).toBeNull();
});

it("restores the latest split instead of the inherited unpaid basket after the command advances", () => {
  const { duplicate } = advanceSplit();
  vi.stubGlobal("sessionStorage", duplicate);
  const { cart } = openTicket().result.current;
  expect(cart.payments).toEqual([card]);
  expect(cart.remainingDue).toBe(5);
});

it("rejects an untouched duplicate on reload even after another receipt replaces the latest completion", () => {
  const { duplicate, unpaid, finish } = advanceSplit();
  finish();
  localStorage.setItem(completionKey(counter), "another.receipt");
  vi.stubGlobal("sessionStorage", duplicate);
  expect(loadDraft(counter)).toBeNull();
  expect(() => saveDraft(counter, { ...unpaid, commandId: "stale", previousCommandId: unpaid.commandId, cashText: "7" })).toThrow();
  const fresh = openTicket();
  expect(fresh.result.current.cart.lines).toHaveLength(0);
  act(() => fresh.result.current.cart.addProduct(unpaid.lines[0].product));
  act(() => fresh.result.current.cart.setCashReceived(7));
  expect(fresh.result.current.cart.canComplete).toBe(true);
});

it("preserves an independent unpaid basket with identical items through another tab’s split sale", () => {
  const independent = tabStorage();
  vi.stubGlobal("sessionStorage", independent);
  const own = openTicket();
  act(() => own.result.current.cart.addProduct({ ...draft.lines[0].product, price: 7 }));
  const command = own.result.current.cart.commandId;
  const { finish } = advanceSplit();
  const receipt = finish();
  vi.stubGlobal("sessionStorage", independent);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: completionKey(counter), newValue: receipt })); });
  expect(loadDraft(counter)?.commandId).toBe(command);
  act(() => own.result.current.cart.setCashReceived(7));
  expect(own.result.current.cart.canComplete).toBe(true);
});

it.each([false, true])("blocks an already-open duplicate that missed every storage event (legacy %s)", legacy => {
  const source = tabStorage();
  vi.stubGlobal("sessionStorage", source);
  if (legacy) source.setItem(draftKey(counter), JSON.stringify({ ...draft, cashText: "", cashReceived: 0 }));
  const original = openTicket();
  if (!legacy) act(() => original.result.current.cart.addProduct(draft.lines[0].product));
  const duplicate = tabStorage(source);
  vi.stubGlobal("sessionStorage", duplicate);
  const peer = openTicket();
  vi.stubGlobal("sessionStorage", source);
  act(() => original.result.current.cart.setNote("Later edit"));
  act(() => original.result.current.cart.setCashReceived(10));
  const sale = original.result.current.cart;
  const command = startCheckout(counter, buildPosOrderInput(sale.snapshot, "cashier", "drawer", sale.commandId), sale.ticketId);
  finishCheckout(counter, command.idempotencyKey, true);
  vi.stubGlobal("sessionStorage", duplicate);
  act(() => peer.result.current.cart.setCashReceived(10));
  expect(peer.result.current.cart.stale).toBe(true);
  expect(peer.result.current.cart.canComplete).toBe(false);
  expect(loadDraft(counter)).toBeNull();
});

it("keeps the same sale key through a rejected attempt, a new cash entry and register transfer", () => {
  const { duplicate, unpaid } = advanceSplit();
  vi.stubGlobal("sessionStorage", duplicate);
  const first = openTicket();
  const [review] = deviceTickets("shop");
  const key = review.identity.key;
  act(() => first.result.current.cart.setCashReceived(5));
  const before = first.result.current.cart;
  const attempt = startCheckout(counter, buildPosOrderInput(before.snapshot, "cashier", "drawer", before.commandId));
  expect(attempt.idempotencyKey).toBe(key);
  finishCheckout(counter, key, false);
  act(() => first.result.current.cart.setCashReceived(10));
  const after = first.result.current.cart;
  expect(after.commandId).not.toBe(before.commandId);
  prepareAssignment("shop", "cashier", "till", after.commandId);
  finishAssignment("shop", "cashier", "till");
  const register = ticketScope("shop", "cashier", "till");
  const current = openTicket(register).result.current.cart;
  expect(current.payments).toEqual([card]);
  expect(current.changeDue).toBe(5);
  const final = startCheckout(register, buildPosOrderInput(current.snapshot, "cashier", "drawer", current.commandId));
  expect(final.idempotencyKey).toBe(key);
  expect(deviceTickets("shop")[0].identity.key).toBe(key);
  finishCheckout(register, key, true);
  expect(unsettledTicket(register)).toBe(false);
  expect(() => saveDraft(counter, { ...unpaid, cashText: "7" })).toThrow();
});

it.each(["debt", "store_credit"] as const)("requires server rejection before releasing a saved %s sale", async method => {
  const account = { ...draft, cashText: "", cashReceived: 0, customerId: "buyer", payments: [{ method, amount: 10, customerId: "buyer" }] };
  saveDraft(counter, account);
  const command = startCheckout(counter, buildPosOrderInput(account, "cashier", "drawer", account.commandId));
  const proof = [command.idempotencyKey, "shop", "cashier", "", "drawer"];
  const accepted = localStorage.getItem(acceptedKey(counter));
  orders.recoverCheckout.mockResolvedValue({ data: null });
  orders.checkout.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Stock", { delta: ["Stock"] }))
    .mockRejectedValueOnce(new ApiError(422, "checkout_rejected", "Stock", { delta: ["Stock"], rejectedCheckout: proof }));
  const client = new QueryClient();
  const { result } = renderHook(() => usePosCheckout(counter, "cashier", "drawer", vi.fn(), vi.fn(), false),
    { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await waitFor(() => expect(result.current.unposted).toBe(true));
  act(() => result.current.retry());
  await waitFor(() => expect(orders.checkout).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: command.idempotencyKey }), "shop"));
  await waitFor(() => expect(result.current.unposted).toBe(true));
  expect(pendingCheckout(counter)?.idempotencyKey).toBe(command.idempotencyKey);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.pending).toBeNull());
  expect(localStorage.getItem(acceptedKey(counter))).toBe(accepted);
  expect(deviceTickets("shop")[0].identity.key).not.toBe(command.idempotencyKey);
});

it("keeps the split tender through loss, a durable rejection, correction, register transfer and duplicate reload", async () => {
  const { duplicate, unpaid } = advanceSplit();
  authTokens.set("merchant", "cashier-login");
  const till = openTicket();
  act(() => till.result.current.cart.setCashReceived(5));
  const cart = till.result.current.cart;
  const original = startCheckout(counter, buildPosOrderInput(cart.snapshot, "cashier", "drawer", cart.commandId), cart.ticketId);
  const key = original.idempotencyKey;
  const proof = [key, "shop", "cashier", "", "drawer"];
  const accepted = localStorage.getItem(acceptedKey(counter));
  const pending = localStorage.getItem(pendingKey(counter));
  const rejected = (identity: string[]) => new ApiError(422, "checkout_rejected", "Stock", { delta: ["Stock"], rejectedCheckout: identity });
  orders.recoverCheckout.mockResolvedValue({ data: null });
  orders.checkout.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Stock", { delta: ["Stock"] }))
    .mockRejectedValueOnce(rejected(["other", ...proof.slice(1)]))
    .mockRejectedValueOnce(rejected([key, "shop", "other", "", "drawer"]))
    .mockRejectedValueOnce(rejected(proof));
  const client = new QueryClient();
  const checkout = renderHook(() => usePosCheckout(counter, "cashier", "drawer", vi.fn(), vi.fn(), false),
    { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await waitFor(() => expect(checkout.result.current.unposted).toBe(true));
  for (let attempt = 1; attempt <= 3; attempt++) {
    act(() => checkout.result.current.retry());
    await waitFor(() => expect(orders.checkout).toHaveBeenCalledTimes(attempt));
    await waitFor(() => expect(checkout.result.current.unposted).toBe(true));
    expect(localStorage.getItem(pendingKey(counter))).toBe(pending);
    expect(localStorage.getItem(acceptedKey(counter))).toBe(accepted);
    expect(deviceTickets("shop")[0].identity.key).toBe(key);
  }

  act(() => checkout.result.current.retry());
  await waitFor(() => expect(checkout.result.current.pending).toBeNull());
  expect(localStorage.getItem(acceptedKey(counter))).toBe(accepted);
  const replacement = deviceTickets("shop")[0].identity.key;
  expect(replacement).not.toBe(key);
  act(() => till.result.current.cart.setCashReceived(10));
  const after = till.result.current.cart;
  prepareAssignment("shop", "cashier", "till", after.commandId);
  finishAssignment("shop", "cashier", "till");
  const register = ticketScope("shop", "cashier", "till");
  const current = openTicket(register).result.current.cart;
  expect(current.payments).toEqual([card]);
  expect(current.changeDue).toBe(5);
  const corrected = startCheckout(register, buildPosOrderInput(current.snapshot, "cashier", "drawer", current.commandId));
  expect(corrected.idempotencyKey).toBe(replacement);
  expect(() => retireCheckout(register, original)).toThrow();
  finishCheckout(register, key, false);
  expect(pendingCheckout(register)?.idempotencyKey).toBe(replacement);
  finishCheckout(register, replacement, true);
  expect(unsettledTicket(register)).toBe(false);
  vi.stubGlobal("sessionStorage", duplicate);
  expect(loadDraft(counter)).toBeNull();
  expect(() => saveDraft(counter, { ...unpaid, cashText: "7" })).toThrow();
});

it("recovers the same decision if the tab disappears during replacement key storage", () => {
  saveDraft(counter, draft);
  const original = startCheckout(counter, buildPosOrderInput(draft, "cashier", "drawer", draft.commandId));
  const pending = localStorage.getItem(pendingKey(counter))!;
  retireCheckout(counter, pendingCheckout(counter)!);
  // Simulate a crash before the pending key could be removed.
  localStorage.setItem(pendingKey(counter), pending);
  expect(pendingCheckout(counter)?.idempotencyKey).toBe(original.idempotencyKey);
  expect(deviceTickets("shop")[0].identity.key).toBe(original.idempotencyKey);
  retireCheckout(counter, pendingCheckout(counter)!);
  const next = startCheckout(counter, buildPosOrderInput(draft, "cashier", "drawer", draft.commandId));
  expect(next.idempotencyKey).not.toBe(original.idempotencyKey);
  expect(pendingCheckout(counter)?.idempotencyKey).toBe(next.idempotencyKey);
});

it("gives an independent sale a new key even with identical items and tenders", () => {
  const first = advanceSplit().finish();
  const second = advanceSplit().finish();
  expect(second).not.toBe(first);
  expect(Object.keys(localStorage).filter(k => k.includes(".open."))).toEqual([]);
});

it.each(["handback", "checkout"])("admits only the first tab when %s queues first on a register", async first => {
  auth.register = { id: "till" };
  const scope = ticketScope("shop", "cashier", auth.register.id);
  const cashier = ticketScope("shop", "cashier");
  saveDraft(scope, draft);
  const accepted = localStorage.getItem(acceptedKey(scope));
  const marker = cashier + ".cash-return." + draft.commandId;
  // Delay both tabs before admission. No storage event reaches either tab.
  let release!: () => void;
  let queue = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((name: string, enter: () => void | Promise<void>) => {
    queue = queue.then(enter);
    return queue;
  });
  vi.stubGlobal("navigator", { locks: { request } });
  orders.checkout.mockRejectedValue(new Error("Lost response"));
  orders.recoverCheckout.mockResolvedValue({ data: null });
  const client = new QueryClient();
  const wrapper = ({ children }: React.PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const posting = renderHook(() => usePosCheckout(scope, "cashier", "drawer", vi.fn(), vi.fn(), false), { wrapper });
  const submit = () => act(() => posting.result.current.submit(draft));
  if (first === "checkout") submit();
  const returning = renderHook(() => {
    const cart = usePosCart(scope, "drawer", { cashEnabled: true, cardEnabled: false, debtEnabled: false, storeCreditEnabled: false });
    return useCashReturn(cashier, cart, false, true);
  }, { wrapper });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(first === "handback" ? 1 : 2));
  if (first === "handback") submit();
  const before = returning.result.current.action;
  await act(async () => { release(); await queue; });

  expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
  if (first === "handback") {
    expect(orders.checkout).not.toHaveBeenCalled();
    expect(localStorage.getItem(pendingKey(scope))).toBeNull();
    expect(localStorage.getItem(marker)).not.toBeNull();
    expect(returning.result.current.action).toBe("return");
  } else {
    expect(orders.checkout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(pendingKey(scope))).not.toBeNull();
    expect(localStorage.getItem(marker)).toBeNull();
    expect(returning.result.current.action).toBe("wait");
  }
  expect(before).toBe("wait");
  expect(request.mock.calls.map(([name]) => name)).toEqual([pendingKey(scope), pendingKey(scope)]);
});

it("keeps a repaired tender locked until receipt recovery, then saves and completes the next sale without a reload", async () => {
  const scope = ticketScope("shop", "cashier");
  saveDraft(scope, draft);
  const command = startCheckout(scope, buildPosOrderInput(draft, "cashier", "drawer", draft.commandId));
  const original = localStorage.getItem(acceptedKey(scope))!;
  const broken = JSON.stringify({ ...draft, lines: [{ ...draft.lines[0], modifiers: [null] }] });
  localStorage.setItem(acceptedKey(scope), broken);
  const receipt = { id: "order", storeId: "shop", cashSessionId: "drawer", cashierId: "cashier", receiptNumber: "R1", items: command.items, payments: command.payments };
  orders.recoverCheckout.mockResolvedValueOnce({ data: { ...receipt, cashSessionId: "other" } })
    .mockResolvedValueOnce({ data: receipt, stock: [] });
  const client = new QueryClient();
  const { result } = renderHook(() => {
    const cart = usePosCart(scope, "drawer", { cashEnabled: true, cardEnabled: false, debtEnabled: false, storeCreditEnabled: false });
    const checkout = usePosCheckout(scope, "cashier", "drawer", (_, clear) => {
      if (clear) cart.clearCart();
    }, cart.clearCart, false);
    return { cart, checkout };
  }, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });

  expect(result.current.cart.storageFailed).toBe(true);
  act(() => { expect(result.current.checkout.retryRead()).toBe(false); });
  expect(localStorage.getItem(acceptedKey(scope))).toBe(broken);
  expect(orders.recoverCheckout).not.toHaveBeenCalled();

  localStorage.setItem(acceptedKey(scope), original);
  act(() => { expect(result.current.checkout.retryRead()).toBe(true); });
  await waitFor(() => expect(result.current.checkout.busy).toBe(false));
  expect(orders.recoverCheckout).toHaveBeenCalledExactlyOnceWith(command.idempotencyKey, "drawer", command);
  act(() => result.current.cart.clearCart());
  expect(result.current.cart.storageFailed).toBe(true);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(original);

  act(() => result.current.checkout.check());
  await waitFor(() => expect(result.current.checkout.pending).toBeNull());
  expect(localStorage.getItem(completionKey(scope))).toBe(command.idempotencyKey);
  expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
  expect(orders.checkout).not.toHaveBeenCalled();
  expect(result.current.cart.storageFailed).toBe(false);

  act(() => result.current.cart.addProduct(draft.lines[0].product));
  expect(loadDraft(scope)?.lines).toHaveLength(1);
  act(() => result.current.cart.setCashReceived(10));
  expect(result.current.cart.canComplete).toBe(true);
  const nextKey = deviceId() + "." + result.current.cart.ticketId;
  expect(nextKey).not.toBe(command.idempotencyKey);
  orders.checkout.mockResolvedValueOnce({ data: { ...receipt, id: "next", receiptNumber: "R2" }, stock: [] });
  act(() => result.current.checkout.submit(result.current.cart.snapshot));
  await waitFor(() => expect(result.current.cart.lines).toHaveLength(0));
  expect(orders.checkout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ idempotencyKey: nextKey }));
  expect(localStorage.getItem(completionKey(scope))).toBe(nextKey);
  expect(localStorage.getItem(pendingKey(scope))).toBeNull();
  expect(loadDraft(scope)).toBeNull();
});

it("keeps the split and original checkout key when an uncertain edit is corrected in another tab", () => {
  const till = openTicket();
  act(() => till.result.current.cart.addProduct(draft.lines[0].product));
  act(() => { expect(till.result.current.cart.addSplitPayment(card)).toBe(true); });
  act(() => till.result.current.cart.setCashReceived("10.00"));
  const id = till.result.current.cart.ticketId;
  act(() => till.result.current.cart.setCashReceived("10.009"));
  const { cart, handback, hold } = till.result.current;
  act(() => {
    expect(cart.beginRemoval(0)).toBe(false);
    expect(cart.addSplitPayment(card)).toBe(false);
    hold.submit();
  });
  expect(localStorage.getItem(holdKey(counter))).toBeNull();
  const peer = openTicket();
  act(() => peer.result.current.handback.correctEntry("۱۰٫۰۰"));
  const corrected = peer.result.current.cart;
  expect(corrected.canComplete).toBe(true);
  expect(corrected.payments).toEqual([card]);
  expect(corrected.changeDue).toBe(2);
  const command = startCheckout(counter, buildPosOrderInput(corrected.snapshot, "cashier", "drawer", corrected.commandId), id);
  expect(command.idempotencyKey).toBe(deviceId() + "." + id);
  const original = localStorage.getItem(acceptedKey(counter));
  // Simulate delayed storage events while the peer awaits the receipt.
  act(() => {
    handback.correctEntry("");
    handback.correctEntry("20.00");
    cart.setCashReceived("0");
  });
  expect(localStorage.getItem(acceptedKey(counter))).toBe(original);
  expect(pendingCheckout(counter)).toEqual(command);
  finishCheckout(counter, command.idempotencyKey, true);
  expect(unsettledTicket(counter)).toBe(false);
});

it("rechecks the ticket and pending sale before retrying an unsaved cash decision", () => {
  const till = openTicket();
  act(() => till.result.current.cart.addProduct(draft.lines[0].product));
  act(() => till.result.current.cart.setCashReceived("10.00"));
  act(() => till.result.current.cart.setCashReceived("10.009"));
  const saved = localStorage.getItem(acceptedKey(counter));
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  act(() => till.result.current.handback.correctEntry("12.00"));
  write.mockRestore();
  const { cart, handback, hold } = till.result.current;
  expect(cart.locked).toBe(true);
  expect(handback.failedCorrection).toBe("12.00");
  act(() => {
    cart.setNote("must not replace the decision");
    cart.clearCart();
    cart.setCashReceived("20");
    handback.correctEntry("");
    handback.correctEntry("25.00");
    hold.submit();
  });
  expect(localStorage.getItem(acceptedKey(counter))).toBe(saved);
  expect(localStorage.getItem(holdKey(counter))).toBeNull();
  const marker = cashReturnKey(counter, cart.commandId);
  localStorage.setItem(marker, JSON.stringify([deviceId(), cart.cashText]));
  act(() => handback.correctEntry("12.00"));
  expect(localStorage.getItem(acceptedKey(counter))).toBe(saved);
  localStorage.removeItem(marker);

  // No storage event has reached the original tab.
  const peer = openTicket();
  act(() => peer.result.current.handback.correctEntry("15.00"));
  const sale = peer.result.current.cart;
  const command = startCheckout(counter, buildPosOrderInput(sale.snapshot, "cashier", "drawer", sale.commandId), sale.ticketId);
  const accepted = localStorage.getItem(acceptedKey(counter));
  act(() => handback.correctEntry("12.00"));
  expect(localStorage.getItem(acceptedKey(counter))).toBe(accepted);
  expect(pendingCheckout(counter)).toEqual(command);
  expect(loadDraft(counter)?.cashText).toBe("15.00");
});

function openHandback(needsReturn = () => true) {
  const client = new QueryClient();
  return renderHook(() => {
    const cart = usePosCart(counter, "drawer", { cashEnabled: true, cardEnabled: false, debtEnabled: false, storeCreditEnabled: false });
    return { ...useCashReturn(counter, cart, false, needsReturn()), cart };
  }, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

it.each(["held", "clear"] as const)("blocks a peer's %s while a handback instruction is visible, even without storage events", async choice => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  const first = openHandback();
  await waitFor(() => expect(first.result.current.action).toBe("return"));
  const original = localStorage.getItem(key)!;
  const probe = vi.spyOn(indexedDB, "deleteDatabase");
  const peer = openHandback();
  const request = probe.mock.results[0].value as IDBOpenDBRequest;
  probe.mockRestore();
  await new Promise<void>(resolve => request.addEventListener("blocked", () => resolve(), { once: true }));
  expect(peer.result.current.awaitingOwner).toBe(true);
  const dispatch = window.dispatchEvent.bind(window);
  const isolated = vi.spyOn(window, "dispatchEvent").mockImplementation(event =>
    event.type === "pos:payment-access" ? true : dispatch(event));
  try {
    await act(async () => { await peer.result.current.decide(choice); });
    peer.rerender();
    expect.soft(first.result.current.action).toBe("return");
    expect.soft(peer.result.current.action).toBe("confirm");
    expect.soft(localStorage.getItem(key)).toBe(original);
    expect.soft(loadDraft(counter)?.cashText).toBe("10");
    first.unmount();
    await waitFor(() => expect(peer.result.current.awaitingOwner).toBe(false));
    expect(peer.result.current.action).toBe("confirm");
    expect(localStorage.getItem(key)).toBe(original);
    await act(async () => { await peer.result.current.decide(choice); });
    expect(peer.result.current.action).toBe(choice === "held" ? "return" : "normal");
    expect(loadDraft(counter)?.cashText).toBe(choice === "held" ? "10" : "");
  } finally { isolated.mockRestore(); }
});

function failRead(target = acceptedKey(counter)) {
  const get = Storage.prototype.getItem;
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    if (key === target) {
      read.mockRestore();
      throw new Error("blocked");
    }
    return get.call(this, key);
  });
  return read;
}

it.each(["10.00", ""] as const)("keeps the correction %j locked on a handback read fault", amount => {
  saveDraft(counter, { ...draft, cashText: "10.009", cashReceived: 0 });
  const till = openHandback();
  expect(till.result.current.canCorrectEntry).toBe(true);
  const queued = till.result.current;
  failRead(cashReturnKey(counter, draft.commandId));
  act(() => {
    queued.correctEntry(amount);
    queued.cart.clearCart();
    queued.correctEntry("12.00");
  });
  expect(till.result.current.cart.failedCash).toMatchObject({ kind: "correction", cashText: amount });
  expect(till.result.current.cart.locked).toBe(true);
  expect(till.result.current.canRetry).toBe(true);
  act(() => {
    till.result.current.cart.removeLine("line");
    till.result.current.cart.clearCart();
    till.result.current.correctEntry("11.00");
  });
  expect(loadDraft(counter)?.cashText).toBe("10.009");
  expect(till.result.current.action).not.toBe("return");
  act(() => till.result.current.correctEntry(amount));
  expect(loadDraft(counter)?.cashText).toBe(amount);
  expect(till.result.current.cart.failedCash).toBeUndefined();
});

it.each(["admission", "claim", "accepted", "draft", "retire"] as const)(
  "allows only the returned-cash decision after a fault during %s", async fault => {
    saveDraft(counter, draft);
    const till = openHandback();
    await waitFor(() => expect(till.result.current.action).toBe("return"));
    act(() => till.result.current.show());
    const original = till.result.current.claim;
    const queued = till.result.current.decide;
    const key = cashReturnKey(counter, draft.commandId);
    const fail = () => { throw new Error("storage unavailable"); };
    const inject = fault === "admission" ? vi.spyOn(indexedDB, "open").mockImplementationOnce(fail)
      : fault === "claim" ? failRead(key)
      : fault === "accepted" ? failRead(acceptedKey(counter))
      : fault === "draft" ? vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(fail)
      : vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(fail);
    try {
      await act(async () => { await till.result.current.decide("clear"); });
    } finally { inject.mockRestore(); }
    expect(till.result.current.action).toBe("confirm");
    expect(till.result.current.canRetry).toBe(true);
    expect(till.result.current.cart.failedCash).toMatchObject({ kind: "return", claim: original, cashText: "" });
    await act(async () => { await till.result.current.decide("held"); });
    await act(async () => { await queued("held"); });
    expect(till.result.current.action).toBe("confirm");
    expect(localStorage.getItem(key)).toBe(original);
    expect(loadDraft(counter)?.cashText).toBe("10");
    await act(async () => { await till.result.current.decide("clear"); });
    expect(localStorage.getItem(key)).toBeNull();
    expect(loadDraft(counter)?.cashText).toBe("");
    expect(till.result.current.cart.failedCash).toBeUndefined();
  });

it("cannot reverse a held-cash decision after failed offer reservation", async () => {
  saveDraft(counter, draft);
  const till = openHandback();
  await waitFor(() => expect(till.result.current.action).toBe("return"));
  act(() => till.result.current.show());
  const original = till.result.current.claim;
  const fault = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => { throw new Error("blocked"); });
  try {
    await act(async () => { await till.result.current.decide("held"); });
  } finally { fault.mockRestore(); }
  expect(till.result.current.cart.failedCash).toMatchObject({ kind: "held", claim: original });
  await act(async () => { await till.result.current.decide("clear"); });
  expect(till.result.current.claim).toBe(original);
  expect(loadDraft(counter)?.cashText).toBe("10");
  await act(async () => { await till.result.current.decide("held"); });
  expect(till.result.current.action).toBe("return");
  expect(till.result.current.claim).not.toBe(original);
  expect(till.result.current.cart.storageFailed).toBe(false);
});

it("does not invalidate the committed return if obsolete marker removal fails", async () => {
  saveDraft(counter, draft);
  const till = openHandback();
  await waitFor(() => expect(till.result.current.action).toBe("return"));
  act(() => till.result.current.show());
  const remove = Storage.prototype.removeItem;
  const fault = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (key === cashReturnKey(counter, draft.commandId)) throw new Error("blocked");
    remove.call(this, key);
  });
  try {
    await act(async () => { await till.result.current.decide("clear"); });
  } finally { fault.mockRestore(); }
  expect(loadDraft(counter)?.cashText).toBe("");
  expect(till.result.current.cart.storageFailed).toBe(false);
  expect(till.result.current.cart.failedCash).toBeUndefined();
  expect(till.result.current.action).toBe("normal");
  expect(openHandback().result.current.action).toBe("normal");
});

function delayCashAdmission() {
  let grant!: () => Promise<void>;
  const request = vi.fn((_name: string, enter: () => Promise<void>) =>
    new Promise<void>((resolve, reject) => {
      grant = async () => { await enter().then(resolve, reject); };
    }));
  vi.stubGlobal("navigator", { locks: { request } });
  return { request, grant: () => act(async () => { await grant(); }) };
}

for (const phase of ["initial", "retry"]) {
  it.each(["lost device", "replaced device", "retired basket", "another basket", "changed cash"])(
    `refuses the ${phase} cash offer under lock (%s)`, async change => {
      const sale = { ...draft, ticketId: "basket" };
      saveDraft(counter, sale, undefined, true);
      const marker = cashReturnKey(counter, sale.commandId);
      const { request, grant } = delayCashAdmission();
      const till = openHandback();
      await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      if (phase === "retry") {
        const read = Storage.prototype.getItem;
        const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
          if (key === marker) throw new Error("blocked");
          return read.call(this, key);
        });
        try { await grant(); } finally { blocked.mockRestore(); }
        act(() => { till.result.current.retryRead!(); });
        await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      }

      const device = deviceId();
      const journal = localStorage.getItem(acceptedKey(counter))!;
      const basket = openTicketKey(counter, sale.ticketId);
      if (change === "lost device") localStorage.removeItem("pos.v2.device");
      if (change === "replaced device") localStorage.setItem("pos.v2.device", "replacement");
      if (change === "retired basket") localStorage.removeItem(basket);
      if (change === "another basket") {
        localStorage.setItem(openTicketKey(counter, "peer"), "open");
        localStorage.setItem(acceptedKey(counter), JSON.stringify({ ...JSON.parse(journal), ticketId: "peer" }));
      }
      if (change === "changed cash") localStorage.setItem(acceptedKey(counter), JSON.stringify({ ...JSON.parse(journal), cashText: "5" }));
      const before = { ...localStorage };
      await grant();
      expect({ ...localStorage }).toEqual(before);
      expect(till.result.current.action).toBe("wait");
      expect(till.result.current.canReturn).toBe(false);
      expect(till.result.current.retryRead).toBeDefined();

      // Recovery without an intervening storage event still needs new admission.
      localStorage.setItem("pos.v2.device", device);
      localStorage.setItem(basket, "open");
      localStorage.setItem(acceptedKey(counter), journal);
      const count = request.mock.calls.length;
      act(() => { till.result.current.retryRead!(); });
      await waitFor(() => expect(request).toHaveBeenCalledTimes(count + 1));
      expect(till.result.current.action).toBe("wait");
      expect(localStorage.getItem(marker)).toBeNull();
      await grant();
      expect(till.result.current.action).toBe("return");
      expect(JSON.parse(localStorage.getItem(marker)!)).toEqual([device, sale.cashText, expect.any(String)]);
    });
}

it.each(["unchanged", "peer claim", "peer payment", "written marker"] as const)(
  "readmits a failed initial offer under the register lock after reads recover (%s)", async scenario => {
    saveDraft(counter, draft);
    const marker = cashReturnKey(counter, draft.commandId);
    const { request, grant } = delayCashAdmission();
    const till = openHandback();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const get = Storage.prototype.getItem;
    const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      const value = get.call(this, key);
      if (key === marker && (scenario !== "written marker" || value !== null)) throw new Error("blocked");
      return value;
    });
    try {
      await grant();
      expect(till.result.current.failed).toBe(true);
      expect(till.result.current.action).toBe("wait");
      expect(till.result.current.retryRead).toBeDefined();
    } finally { blocked.mockRestore(); }
    act(() => { till.result.current.retryRead!(); });
    if (scenario === "written marker") {
      await waitFor(() => expect(till.result.current.canReturn).toBe(true));
      expect(till.result.current.action).toBe("confirm");
      expect(till.result.current.claim).toBe(localStorage.getItem(marker));
      expect(request).toHaveBeenCalledTimes(1);
      return;
    }
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(till.result.current.action).toBe("wait");
    expect(localStorage.getItem(marker)).toBeNull();
    const peer = JSON.stringify([deviceId(), draft.cashText, "peer"]);
    if (scenario === "peer claim") localStorage.setItem(marker, peer);
    if (scenario === "peer payment") localStorage.setItem(acceptedKey(counter), JSON.stringify({ ...draft, commandId: "other" }));
    await grant();
    if (scenario === "unchanged") {
      expect(till.result.current.action).toBe("return");
      expect(till.result.current.claim).toBe(localStorage.getItem(marker));
      expect(till.result.current.failed).toBe(false);
    } else {
      expect(till.result.current.action).toBe(scenario === "peer claim" ? "confirm" : "wait");
      expect(localStorage.getItem(marker)).toBe(scenario === "peer claim" ? peer : null);
      expect(loadDraft(counter)?.commandId).toBe(scenario === "peer claim" ? draft.commandId : "other");
    }
  });

it("keeps a paid owner and peer neutral during delayed admission after customer revalidation", async () => {
  saveDraft(counter, draft);
  let needsReturn = true;
  const owner = openHandback(() => needsReturn);
  await waitFor(() => expect(owner.result.current.action).toBe("return"));
  const peer = openHandback();
  const original = owner.result.current.claim;
  needsReturn = false;
  owner.rerender();
  expect(owner.result.current.action).toBe("confirm");

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((_name: string, enter: () => Promise<void>) => gate.then(enter));
  vi.stubGlobal("navigator", { locks: { request } });
  let decision!: Promise<void>;
  act(() => { decision = owner.result.current.decide("clear"); });
  expect(request).toHaveBeenCalledTimes(1);
  needsReturn = true;
  owner.rerender();
  expect.soft(owner.result.current.action).toBe("confirm");
  expect.soft(owner.result.current.canReturn).toBe(false);
  expect.soft(owner.result.current.canKeep).toBe(false);
  expect(peer.result.current.awaitingOwner).toBe(true);
  await act(async () => { await peer.result.current.decide("held"); });
  expect(peer.result.current.claim).toBe(original);
  expect(loadDraft(counter)?.cashText).toBe("10");
  await act(async () => { release(); await decision; });
  expect(loadDraft(counter)?.cashText).toBe("");
  expect(owner.result.current.action).toBe("normal");
  expect(peer.result.current.action).not.toBe("return");
  expect(localStorage.getItem(cashReturnKey(counter, draft.commandId))).toBeNull();
});

it("keeps the owner confirmation usable after revalidation and a failed return", async () => {
  saveDraft(counter, draft);
  let needsReturn = true;
  const till = openHandback(() => needsReturn);
  await waitFor(() => expect(till.result.current.action).toBe("return"));
  const peer = openHandback();
  needsReturn = false;
  till.rerender();
  expect(till.result.current.action).toBe("confirm");
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  try {
    await act(async () => { await till.result.current.decide("clear"); });
  } finally { write.mockRestore(); }
  expect(till.result.current.canRetry).toBe(true);
  expect(till.result.current.action).toBe("confirm");
  expect(peer.result.current.action).not.toBe("return");
  needsReturn = true;
  till.rerender();
  expect(till.result.current.action).toBe("confirm");
  await act(async () => { await till.result.current.decide("clear"); });
  expect(loadDraft(counter)?.cashText).toBe("");
});

it("can retry a failed owner probe after the owner closes without repeating the instruction", async () => {
  saveDraft(counter, draft);
  const till = openHandback();
  await waitFor(() => expect(till.result.current.action).toBe("return"));
  const marker = till.result.current.claim;
  till.unmount();
  const probe = vi.spyOn(indexedDB, "deleteDatabase").mockImplementationOnce(() => { throw new Error("blocked"); });
  const peer = openHandback();
  probe.mockRestore();
  expect(peer.result.current.failed).toBe(true);
  expect(peer.result.current.awaitingOwner).toBe(true);
  await act(async () => { await peer.result.current.decide("held"); });
  expect(peer.result.current.claim).toBe(marker);
  act(() => { window.dispatchEvent(new Event("pos:payment-access")); });
  await waitFor(() => expect(peer.result.current.awaitingOwner).toBe(false));
  expect(peer.result.current.failed).toBe(false);
  expect(peer.result.current.action).toBe("confirm");
  await act(async () => { await peer.result.current.decide("clear"); });
  expect(loadDraft(counter)?.cashText).toBe("");
});

it.each(["entry", "correction"] as const)("locks the exact cash %s when the accepted preflight read throws", kind => {
  saveDraft(counter, { ...draft, cashText: "10.009", cashReceived: 0 });
  const { result } = openTicket();
  failRead();
  act(() => {
    if (kind === "entry") result.current.cart.setCashReceived("10.00");
    else result.current.cart.resolveCash("10.00");
  });
  expect(result.current.cart.failedCash).toMatchObject({ kind, cashText: "10.00" });
  expect(result.current.cart.locked).toBe(true);
  expect(result.current.cart.stale).toBe(false);
  act(() => result.current.cart.removeLine("line"));
  expect(loadDraft(counter)?.cashText).toBe("10.009");
  act(() => {
    if (kind === "entry") result.current.cart.retryCashEdit();
    else result.current.cart.resolveCash("10.00");
  });
  expect(loadDraft(counter)?.cashText).toBe("10.00");
  expect(result.current.cart.failedCash).toBeUndefined();
});

it("retains a returned-cash decision if the accepted preflight read fails", async () => {
  saveDraft(counter, draft);
  const owner = openHandback();
  await waitFor(() => expect(owner.result.current.action).toBe("return"));
  act(() => owner.result.current.show());
  const claim = owner.result.current.claim;
  const read = failRead();
  try {
    await act(async () => { await owner.result.current.decide("clear"); });
    expect(owner.result.current.canRetry).toBe(true);
    await act(async () => { await owner.result.current.decide("held"); });
    expect(owner.result.current.action).toBe("confirm");
    expect(owner.result.current.claim).toBe(claim);
    await act(async () => { await owner.result.current.decide("clear"); });
    expect(loadDraft(counter)?.cashText).toBe("");
  } finally { read.mockRestore(); }
});

it("recognizes the exact committed cash correction after session cleanup fails", () => {
  saveDraft(counter, { ...draft, cashText: "10.009", cashReceived: 0 });
  const { result } = openTicket();
  const remove = Storage.prototype.removeItem;
  const failure = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (key === draftKey(counter)) throw new Error("blocked");
    remove.call(this, key);
  });
  try {
    act(() => { result.current.cart.resolveCash("10.00"); });
    expect(JSON.parse(sessionStorage.getItem(draftKey(counter))!)).toMatchObject({ cashText: "10.009" });
    expect(loadDraft(counter)?.cashText).toBe("10.00");
  } finally { failure.mockRestore(); }
  expect(result.current.cart.otherPayment).toBe(false);
  expect(result.current.cart.failedCash).toBeUndefined();
  expect(result.current.cart.cashText).toBe("10.00");
  expect(result.current.cart.canComplete).toBe(true);
});

it("never reopens a handback instruction after page restoration without confirmation", async () => {
  saveDraft(counter, draft);
  const owner = openHandback();
  await waitFor(() => expect(owner.result.current.action).toBe("return"));
  const original = owner.result.current.claim;
  act(() => window.dispatchEvent(new Event("pagehide")));
  act(() => window.dispatchEvent(new Event("pageshow")));
  await waitFor(() => expect(owner.result.current.awaitingOwner).toBe(false));
  expect(owner.result.current.action).toBe("confirm");
  expect(owner.result.current.claim).toBe(original);
  expect(loadDraft(counter)?.cashText).toBe("10");
});

it("rejects a different accepted command after session cleanup fails", () => {
  saveDraft(counter, { ...draft, cashText: "10.009", cashReceived: 0 });
  const remove = Storage.prototype.removeItem;
  const failure = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (key === draftKey(counter)) {
      localStorage.setItem(acceptedKey(counter), JSON.stringify({ ...draft, commandId: "peer" }));
      throw new Error("blocked");
    }
    remove.call(this, key);
  });
  try {
    expect(() => saveDraft(counter, draft)).toThrow("blocked");
    expect(JSON.parse(localStorage.getItem(acceptedKey(counter))!).commandId).toBe("peer");
  } finally { failure.mockRestore(); }
});

it("retires an offer when a peer reclaims the same handback before either storage event arrives", async () => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  const first = openHandback();
  await waitFor(() => expect(first.result.current.action).toBe("return"));
  const original = localStorage.getItem(key)!;
  const peer = openHandback();
  expect(peer.result.current.action).toBe("confirm");
  act(() => first.result.current.show());
  await waitFor(() => expect(peer.result.current.awaitingOwner).toBe(false));
  const staleConfirm = peer.result.current.decide;
  // A real tab does not receive another tab's same-window notification.
  const dispatch = window.dispatchEvent.bind(window);
  const isolated = vi.spyOn(window, "dispatchEvent").mockImplementation(event =>
    event.type === "pos:payment-access" ? true : dispatch(event));
  try {
    await act(async () => { await peer.result.current.decide("held"); });
    peer.rerender();
    await waitFor(() => expect(peer.result.current.action).toBe("return"));
  } finally { isolated.mockRestore(); }
  const replacement = localStorage.getItem(key)!;
  expect.soft(replacement).not.toBe(original);
  // Both queued events describe the same key. The current value wins, even for a late removal.
  act(() => window.dispatchEvent(new StorageEvent("storage", { key, oldValue: original, newValue: null })));
  act(() => window.dispatchEvent(new StorageEvent("storage", { key, newValue: replacement })));
  expect.soft(first.result.current.action).toBe("confirm");
  expect(peer.result.current.action).toBe("return");
  await act(async () => { await staleConfirm("clear"); });
  expect(localStorage.getItem(key)).toBe(replacement);
  expect(loadDraft(counter)?.cashText).toBe("10");
  act(() => peer.result.current.show());
  await act(async () => { await peer.result.current.decide("clear"); });
  expect(localStorage.getItem(key)).toBeNull();
  expect(loadDraft(counter)?.cashText).toBe("");
});

it.each(["held", "clear"] as const)("rejects a stale legacy confirmation (%s) after the peer replaces its claim", async choice => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  localStorage.setItem(key, JSON.stringify([deviceId(), draft.cashText]));
  const owner = openHandback();
  expect(owner.result.current.action).toBe("confirm");
  const stale = owner.result.current.decide;
  const peer = openHandback();
  await act(async () => { await peer.result.current.decide("held"); });
  await waitFor(() => expect(localStorage.getItem(key)).not.toBeNull());
  const replacement = localStorage.getItem(key);
  await act(async () => { await stale(choice); });
  expect(localStorage.getItem(key)).toBe(replacement);
  expect(loadDraft(counter)?.cashText).toBe("10");
  peer.unmount();
  const recovered = openHandback();
  await waitFor(() => expect(recovered.result.current.awaitingOwner).toBe(false));
  expect(recovered.result.current.action).toBe("confirm");
  await act(async () => { await recovered.result.current.decide("clear"); });
  expect(localStorage.getItem(key)).toBeNull();
  expect(loadDraft(counter)?.cashText).toBe("");
});

it("checks a remembered return against the live claim when marker reads recover", async () => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  const owner = openHandback();
  await waitFor(() => expect(owner.result.current.action).toBe("return"));
  act(() => owner.result.current.show());
  const original = owner.result.current.claim;
  const get = Storage.prototype.getItem;
  const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, name) {
    if (name === key) throw new Error("blocked");
    return get.call(this, name);
  });
  try {
    await act(async () => { await owner.result.current.decide("clear"); });
    expect(owner.result.current.failed).toBe(true);
    expect(owner.result.current.claim).toBe(original);
    expect(owner.result.current.canReturn).toBe(true);
    expect(owner.result.current.canKeep).toBe(false);
  } finally { blocked.mockRestore(); }
  // No focus, storage or access event before the cashier presses the same button.
  const replacement = JSON.stringify([deviceId(), draft.cashText, "peer"]);
  localStorage.setItem(key, replacement);
  await act(async () => { await owner.result.current.decide("clear"); });
  expect(owner.result.current.claimChanged).toBe(true);
  expect(owner.result.current.canRetry).toBe(false);
  expect(localStorage.getItem(key)).toBe(replacement);
  expect(loadDraft(counter)?.cashText).toBe("10");
});

it("will not retry a failed handback against a new claim for the same ticket and amount", async () => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  const owner = openHandback();
  await waitFor(() => expect(owner.result.current.action).toBe("return"));
  const original = localStorage.getItem(key)!;
  act(() => owner.result.current.show());
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  await act(async () => { await owner.result.current.decide("clear"); });
  write.mockRestore();
  expect(owner.result.current.canRetry).toBe(true);
  const failed = owner.result.current.decide;
  const peer = openHandback();
  await waitFor(() => expect(peer.result.current.awaitingOwner).toBe(false));
  await act(async () => { await peer.result.current.decide("held"); });
  const replacement = localStorage.getItem(key)!;
  expect(replacement).not.toBe(original);
  expect(owner.result.current.claimChanged).toBe(true);
  expect(owner.result.current.action).toBe("wait");
  expect(owner.result.current.canRetry).toBe(false);
  await act(async () => { await failed("clear"); });
  expect(localStorage.getItem(key)).toBe(replacement);
  expect(loadDraft(counter)?.cashText).toBe("10");
});

it.each(["", "   ", null, 42])("keeps a malformed handback claim %j locked for review", id => {
  saveDraft(counter, draft);
  const key = cashReturnKey(counter, draft.commandId);
  const marker = JSON.stringify([deviceId(), draft.cashText, id]);
  localStorage.setItem(key, marker);
  const till = openHandback();
  expect(till.result.current.failed).toBe(true);
  expect(till.result.current.action).toBe("wait");
  expect(till.result.current.canProceed()).toBe(false);
  expect(localStorage.getItem(key)).toBe(marker);
});

it("refuses oversized holds locally and recognizes an old pending hold rejected for row count", async () => {
  const lines = Array.from({ length: 201 }, (_, i) => ({ ...draft.lines[0], key: String(i) }));
  saveDraft(counter, { ...draft, lines, cashText: "", cashReceived: 0 });
  const till = openTicket();
  act(() => till.result.current.hold.submit());
  expect(localStorage.getItem(holdKey(counter))).toBeNull();
  expect(heldOrders.create).not.toHaveBeenCalled();
  const pending = till.result.current.hold.draft();
  till.unmount();
  localStorage.setItem(holdKey(counter), JSON.stringify(pending));
  const error = vi.spyOn(toast, "error");
  onTestFinished(() => { error.mockRestore(); });
  heldOrders.create.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Invalid items", { items: ["Too many"] }));
  const restored = openTicket();
  await waitFor(() => expect(restored.result.current.hold.unresolved).toBe(false));
  expect(heldOrders.create).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledWith(expect.stringMatching(/not held.*200/));
  expect(loadDraft(counter)?.lines).toHaveLength(201);
});
