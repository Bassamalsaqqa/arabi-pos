import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { useHoldTicket } from "@/features/pos/hooks/useHoldTicket";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import {
  acceptedKey, cashReturnKey, completionKey, deviceId, draftKey, finishAssignment, finishCheckout, holdKey, loadDraft, pendingKey,
  prepareAssignment, saveDraft, startCheckout, terminalKey, tenderTab, ticketScope, unsettledTicket, type TicketDraft,
} from "@/services/ticketStorage";

const auth = vi.hoisted(() => ({ register: undefined as { id: string } | undefined }));
const orders = vi.hoisted(() => ({ recoverCheckout: vi.fn(), checkout: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders, heldOrders: { create: vi.fn(() => new Promise(() => {})) } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" }, ...auth }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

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

it.each([false, true])("restores a duplicate from the card checkpoint after terminal release (blank return %s)", marked => {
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
    act(() => result.current.handback.decide("clear"));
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
  const receipt = { id: "order", storeId: "shop", cashSessionId: "drawer", cashierId: "cashier", receiptNumber: "R1", items: command.items };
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
  expect(orders.recoverCheckout).toHaveBeenCalledExactlyOnceWith(command.idempotencyKey, "drawer");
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
  const nextKey = deviceId() + "." + result.current.cart.commandId;
  expect(nextKey).not.toBe(command.idempotencyKey);
  orders.checkout.mockResolvedValueOnce({ data: { ...receipt, id: "next", receiptNumber: "R2" }, stock: [] });
  act(() => result.current.checkout.submit(result.current.cart.snapshot));
  await waitFor(() => expect(result.current.cart.lines).toHaveLength(0));
  expect(orders.checkout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ idempotencyKey: nextKey }));
  expect(localStorage.getItem(completionKey(scope))).toBe(nextKey);
  expect(localStorage.getItem(pendingKey(scope))).toBeNull();
  expect(loadDraft(scope)).toBeNull();
});
