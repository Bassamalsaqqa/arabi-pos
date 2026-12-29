import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePosCheckout } from "@/features/pos/hooks/usePosCheckout";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { toast } from "sonner";
import { authTokens } from "@/services/authTokens";
import { acceptedKey, completionKey, draftKey, loadDraft, pendingCheckout, pendingKey, reviewKey, saveDraft, startCheckout, ticketScope, type TicketDraft } from "@/services/ticketStorage";

const requireSessionCheck = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api" } }));
vi.mock("@/services/api", async () => ({ api: { orders: (await import("@/services/api/orders.remote")).remoteOrdersApi } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ requireSessionCheck, user: { id: "A", role: "cashier" }, selectedStore: { id: "shop" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

const scope = ticketScope("shop", "A");
const draft: TicketDraft = {
  commandId: "sale", cashSessionId: "drawer", cashText: "10", cashReceived: 10, changeDue: 0,
  paymentMethod: "cash", payments: [], lines: [{ key: "line", quantity: 1, modifiers: [], product: {
    id: "p", storeId: "shop", categoryId: "c", name: "Coffee", active: true, modifierGroupIds: [], price: 10, unit: "piece",
  } }],
};
const command = { ...buildPosOrderInput(draft, "A", "drawer", draft.commandId), expectedRegisterId: null };
const receipt = { id: "order", storeId: "shop", cashSessionId: "drawer", cashierId: "A", receiptNumber: "R1",
  items: command.items, payments: command.payments };
const journal = () => [sessionStorage.getItem(draftKey(scope)), localStorage.getItem(acceptedKey(scope)),
  localStorage.getItem(pendingKey(scope)), localStorage.getItem(completionKey(scope))];
const completed = vi.fn();
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

function openTill() {
  const client = new QueryClient();
  return renderHook(() => usePosCheckout(scope, "A", "drawer", completed, completed, false),
    { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

beforeEach(() => {
  authTokens.set("merchant", "login-A");
  saveDraft(scope, draft);
  request.mockImplementation(async () => Response.json({ data: null }));
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["Web Locks", "first"], ["Web Locks", "retry"], ["IndexedDB", "first"], ["IndexedDB", "retry"],
])("drops a queued %s %s submission when the shared drawer changes cashier", async (gate, action) => {
  let release!: () => void;
  let queue = new Promise<void>(resolve => { release = resolve; });
  const locks = gate === "Web Locks" ? {
    request(name: string, enter: () => Promise<void>) {
      if (name !== pendingKey(scope)) return enter();
      queue = queue.then(enter);
      return queue;
    },
  } : undefined;
  vi.stubGlobal("navigator", { onLine: true, locks });
  if (action === "retry") startCheckout(scope, command);
  const saved = journal();
  const till = openTill();
  if (action === "retry") await waitFor(() => expect(till.result.current.unposted).toBe(true));
  request.mockClear();
  request.mockResolvedValueOnce(Response.json({ data: { ...receipt, cashierId: "B" }, stock: [] }));
  act(() => action === "retry" ? till.result.current.retry() : till.result.current.submit(draft));
  expect(till.result.current.busy).toBe(true);
  authTokens.clear("merchant");
  if (locks) till.unmount();
  authTokens.set("merchant", "login-B");
  await act(async () => { release(); await queue; });
  if (!locks) await waitFor(() => expect(till.result.current.busy).toBe(false));
  expect(request).not.toHaveBeenCalled();
  expect(journal()).toEqual(saved);
  expect(completed).not.toHaveBeenCalled();
});

it.each(["delta", "items.0.expectedPrice", "items.0.scannedCodes", "payments"])(
  "keeps the tender and only toasts failures outside ticket review (%s)", async field => {
    request.mockResolvedValueOnce(Response.json({
      error: { code: "validation_failed", fields: { [field]: ["Check"] } },
    }, { status: 422 }));
    const till = openTill();
    act(() => till.result.current.submit(draft));
    await waitFor(() => expect(till.result.current.busy).toBe(false));
    expect(request).toHaveBeenCalledTimes(1);
    expect(till.result.current.pending).toBeNull();
    expect(completed).not.toHaveBeenCalled();
    expect(loadDraft(scope)).toMatchObject({ cashText: "10" });
    if (field === "payments") expect(toast.error).toHaveBeenCalledWith("pos.checkPayment");
    else expect(toast.error).not.toHaveBeenCalled();
  },
);

it.each(["success", "rejection"])("leaves a late %s for the original cashier to recover with the same key", async outcome => {
  let reply!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
  const till = openTill();
  act(() => till.result.current.submit(draft, "grant"));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const saved = journal();
  const key = pendingCheckout(scope)!.idempotencyKey;
  const [, first] = request.mock.calls[0];
  const headers = new Headers(first.headers);
  expect(headers.get("Authorization")).toBe("Bearer login-A");
  expect(headers.get("Idempotency-Key")).toBe(key);
  expect(headers.has("X-Checkout-Recovery")).toBe(false);
  expect(headers.get("X-Approval-Token")).toBe("grant");
  expect(JSON.stringify(saved)).not.toMatch(/grant|login-A/);
  expect(JSON.parse(String(first.body))).not.toHaveProperty("cashierId");

  authTokens.set("merchant", "login-B");
  reply(outcome === "success" ? Response.json({ data: receipt, stock: [] })
    : Response.json({ error: { code: "validation_failed", fields: { payments: ["Check"] } } }, { status: 422 }));
  await waitFor(() => expect(till.result.current.busy).toBe(false));
  expect(journal()).toEqual(saved);
  expect(completed).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
  till.unmount();

  authTokens.set("merchant", "new-login-A");
  const result = { data: receipt, stock: [] };
  request.mockResolvedValueOnce(Response.json(outcome === "success" ? result : { data: null }))
    .mockResolvedValueOnce(Response.json(outcome === "success" ? { matchedOrderId: receipt.id } : result));
  const resumed = openTill();
  if (outcome === "rejection") {
    await waitFor(() => expect(resumed.result.current.unposted).toBe(true));
    act(() => resumed.result.current.retry());
  }
  await waitFor(() => expect(completed).toHaveBeenCalledExactlyOnceWith(receipt, true));
  expect(request).toHaveBeenCalledTimes(3);
  const [path, last] = request.mock.calls[2];
  expect(path).toBe(outcome === "success" ? "/api/orders/checkout-result" : "/api/orders");
  expect(last.body).toBe(first.body);
  const retry = new Headers(last.headers);
  expect(retry.get("Idempotency-Key")).toBe(key);
  expect(retry.get("Authorization")).toBe("Bearer new-login-A");
  expect(retry.has("X-Approval-Token")).toBe(false);
  expect(retry.get("X-Checkout-Recovery")).toBe(outcome === "success" ? null : "shop/A");
  expect(journal()).toEqual([null, null, null, key]);
});

it("keeps a first response for another cashier pending until verified", async () => {
  request.mockResolvedValueOnce(Response.json({ data: { ...receipt, cashierId: "B" }, stock: [] }));
  const till = openTill();
  act(() => till.result.current.submit(draft));
  await waitFor(() => expect(till.result.current.unposted).toBe(true));
  expect(pendingCheckout(scope)?.cashierId).toBe("A");
  expect(localStorage.getItem(acceptedKey(scope))).not.toBeNull();
  expect(completed).not.toHaveBeenCalled();
});

it("does not submit a proof under another login after a delayed lookup", async () => {
  startCheckout(scope, command);
  const saved = journal();
  request.mockImplementationOnce(async () => {
    authTokens.set("merchant", "login-B");
    return Response.json({ data: receipt });
  });
  const till = openTill();
  await waitFor(() => expect(till.result.current.busy).toBe(false));
  expect(request).toHaveBeenCalledTimes(1);
  expect(journal()).toEqual(saved);
  expect(completed).not.toHaveBeenCalled();
});

it("does not claim a valid receipt after the login changes inside the receipt lock queue", async () => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const lock = vi.fn((name: string, enter: () => Promise<void>) =>
    name.endsWith(".receipt") ? blocked.then(enter) : enter());
  vi.stubGlobal("navigator", { onLine: true, locks: { request: lock } });
  request.mockResolvedValueOnce(Response.json({ data: receipt, stock: [] }));
  const till = openTill();
  act(() => till.result.current.submit(draft));
  await waitFor(() => expect(lock).toHaveBeenCalledWith(pendingKey(scope) + ".receipt", expect.any(Function)));
  const saved = journal();
  authTokens.set("merchant", "new-login-A");
  release();
  await waitFor(() => expect(till.result.current.busy).toBe(false));
  expect(journal()).toEqual(saved);
  expect(completed).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("keeps reviewed cash and suppresses stale reconciliation when the login changes without unmount", async () => {
  const { idempotencyKey } = startCheckout(scope, command);
  localStorage.removeItem(pendingKey(scope));
  localStorage.setItem(reviewKey(scope), idempotencyKey);
  const saved = { ...localStorage };
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  request.mockImplementationOnce(async () => {
    await paused;
    return Response.json({ error: { fields: { reconciled: ["Confirmed"] } } }, { status: 422 });
  });
  openTill();
  expect(request).toHaveBeenCalledTimes(1);
  authTokens.set("merchant", "login-B");
  await act(async () => { release(); await paused; });
  window.dispatchEvent(new Event("online"));
  expect(request).toHaveBeenCalledTimes(1);
  expect({ ...localStorage }).toEqual(saved);
  expect(completed).not.toHaveBeenCalled();
  expect(toast.info).not.toHaveBeenCalled();
  expect(toast.error).not.toHaveBeenCalled();
});

it("requires session recovery after an unreadable login and never adopts another token on the same till", async () => {
  const saved = journal();
  vi.spyOn(authTokens, "get").mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
  const till = openTill();
  expect(requireSessionCheck).toHaveBeenCalledOnce();
  authTokens.set("merchant", "login-B");
  till.rerender();
  act(() => till.result.current.submit(draft));
  await waitFor(() => expect(till.result.current.busy).toBe(false));
  expect(journal()).toEqual(saved);
  expect(request).not.toHaveBeenCalled();
  till.unmount();

  authTokens.set("merchant", "login-A");
  const recovered = openTill();
  request.mockResolvedValueOnce(Response.json({ data: receipt, stock: [] }));
  act(() => recovered.result.current.submit(draft));
  recovered.rerender();
  await waitFor(() => expect(completed).toHaveBeenCalledExactlyOnceWith(receipt, true));
  expect(request).toHaveBeenCalledTimes(1);
});
