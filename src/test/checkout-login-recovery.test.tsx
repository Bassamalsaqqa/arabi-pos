import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/app/AuthProvider";
import { ProtectedRoute } from "@/app/ProtectedRoute";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { authTokens } from "@/services/authTokens";
import { setPreferenceScope } from "@/services/preferences";
import { acceptedKey, pendingKey, saveDraft, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const calls = vi.hoisted(() => ({ current: vi.fn(), checkout: vi.fn(), completed: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: { auth: calls, orders: calls } }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ retry: async () => {} }) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const draft: TicketDraft = {
  commandId: "sale", cashSessionId: "drawer", cashText: "10", cashReceived: 10, changeDue: 0,
  paymentMethod: "cash", payments: [], lines: [{ key: "line", quantity: 1, modifiers: [], product: {
    id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
  } }],
};

function Till() {
  const { user } = useAuth();
  const checkout = usePosCheckout(ticketScope("shop", user!.id), user!.id, "drawer", calls.completed, calls.completed, false);
  return <button onClick={() => checkout.submit(draft)}>Sell as {user!.id}</button>;
}

afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("remounts only after a verified session and permits a stable refresh while checkout is queued", async () => {
  vi.stubGlobal("React", React);
  const scope = ticketScope("shop", "A");
  authTokens.set("merchant", "login-A");
  saveDraft(scope, draft);
  const accepted = localStorage.getItem(acceptedKey(scope));
  const session = (id: string) => ({ user: { id, role: "cashier", tenantId: "tenant" },
    tenant: { id: "tenant" }, selectedStore: { id: "shop" }, abilities: ["pos.sell"] });
  calls.current.mockResolvedValueOnce(session("A")).mockResolvedValueOnce(session("B"))
    .mockImplementation(async () => session("A"));
  vi.spyOn(authTokens, "get").mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
  render(<MemoryRouter><AuthProvider><ProtectedRoute ability="pos.sell"><Till /></ProtectedRoute></AuthProvider></MemoryRouter>);
  const retry = await screen.findByText("common.retry");
  expect(screen.queryByText("Sell as A")).toBeNull();
  authTokens.set("merchant", "login-B");
  fireEvent.click(retry);
  await screen.findByText("Sell as B");
  expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
  expect(localStorage.getItem(pendingKey(scope))).toBeNull();
  expect(calls.checkout).not.toHaveBeenCalled();

  authTokens.set("merchant", "new-login-A");
  fireEvent(window, new Event("focus"));
  const sell = await screen.findByText("Sell as A");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const request = vi.fn((key: string, enter: () => Promise<void>) => gate.then(enter));
  vi.stubGlobal("navigator", { onLine: true, locks: { request } });
  calls.checkout.mockImplementation(async input => ({ data: {
    ...input, id: "order", storeId: "shop", receiptNumber: "R1",
  }, stock: [] }));
  fireEvent.click(sell);
  expect(request).toHaveBeenCalledWith(pendingKey(scope), expect.any(Function));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(calls.current).toHaveBeenCalledTimes(4);
  expect(calls.checkout).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(calls.completed).toHaveBeenCalledOnce());
  expect(calls.checkout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cashierId: "A" }));
  expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
  expect(localStorage.getItem(pendingKey(scope))).toBeNull();
});
