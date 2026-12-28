import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { acceptedKey, completionKey, deviceId, loadDraft, pendingKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const auth = vi.hoisted(() => ({ register: undefined as { id: string } | undefined }));
const orders = vi.hoisted(() => ({ recoverCheckout: vi.fn(), checkout: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders } }));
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
