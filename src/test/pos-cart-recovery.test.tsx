import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { acceptedKey, completionKey, deviceId, loadDraft, pendingKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const orders = vi.hoisted(() => ({ recoverCheckout: vi.fn(), checkout: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { orders } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.resetAllMocks();
});

it("keeps a repaired tender locked until receipt recovery, then saves and completes the next sale without a reload", async () => {
  const scope = ticketScope("shop", "cashier");
  const draft: TicketDraft = {
    commandId: "original", cashSessionId: "drawer", paymentMethod: "cash", payments: [],
    cashText: "10", cashReceived: 10, changeDue: 0,
    lines: [{ key: "line", quantity: 1, modifiers: [], product: {
      id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
    } }],
  };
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
