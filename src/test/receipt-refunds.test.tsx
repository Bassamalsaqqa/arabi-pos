import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReceiptActions } from "@/features/orders/components/ReceiptActions";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { remoteOrdersApi } from "@/services/api/orders.remote";
import { authTokens } from "@/services/authTokens";
import { ApiError } from "@/services/http";
import { readTender, tenderSnapshot } from "@/services/savedTender";
import { ticketScope } from "@/services/ticketStorage";
import type { Order, RefundQuote } from "@/types";

const abilities = vi.hoisted(() => [] as string[]);
const recheck = vi.hoisted(() => vi.fn());
const network = vi.hoisted(() => ({ status: "online", retry: vi.fn() }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api" } }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" }, user: { id: "c" }, abilities, requireSessionCheck: recheck }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => network }));
vi.mock("@/services/tenderLock", () => ({ openTender: (_scope: string, _id: string, ready: (value: boolean) => void) => ready(true) }));
vi.mock("@/services/api", () => ({ api: {
  orders: { getById: vi.fn(), refundedByItem: vi.fn(), quoteRefund: vi.fn(), refund: vi.fn(), voidCompleted: vi.fn(),
    reserveCardReturn: vi.fn(), checkCardReturn: vi.fn() },
  staffAccess: {
    listPinUsers: async () => [{ role: "manager", id: "m", name: "Manager", username: "manager" }],
    approve: vi.fn(async () => ({ token: "approved", expiresAt: new Date(Date.now() + 60000).toISOString() })),
  },
} }));

const item = { id: "i", productId: "p", name: "Cheese", unit: "kg", quantity: 2, unitPrice: 20, lineTotal: 40, modifiers: [] } as const;
const order: Order = { id: "sale", receiptNumber: "002", storeId: "s", cashierId: "c", cashSessionId: "drawer", status: "completed",
  createdAt: "2026-12-01", subtotal: 40, discount: 0, total: 40, payments: [{ id: "cash", method: "cash", amount: 40 }],
  items: [{ ...item, modifiers: [] }] };
const line = { orderItemId: "i", quantity: 0.5, disposition: "restock" as const, amountCents: 1000, creditedCents: 0,
  remainingCents: 3000, remainingQuantity: 1.5 };
const quote: RefundQuote = { quoteId: "original", amountCents: 1000, lines: [line], sources: { cash: 1000 },
  payments: [{ method: "cash", amountCents: 1000 }], fullyReturned: false, alternate: false };
const scope = ticketScope("s", "c");
const orders = vi.mocked(api.orders, true);
const change = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });
function mount(kind: "refund" | "void" = "refund", onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider>
    <ReceiptActions selection={{ kind, id: "sale" }} sessionId="drawer" onClose={onClose} />
  </I18nProvider></QueryClientProvider>);
  return client;
}
async function enterGrams(action = "Request approval") {
  change(await screen.findByRole("combobox", { name: /Cheese/ }), "small");
  change(screen.getByRole("textbox", { name: /Cheese.* g$/ }), "500");
  await waitFor(() => expect(button(action)).toBeEnabled());
}
async function enterApproval() {
  fireEvent.click(button("Request approval"));
  const pin = await screen.findByLabelText("PIN");
  change(pin, "1234");
  await act(async () => { fireEvent.click(button("Approve this action")); });
}
async function approve(kind: "refund" | "void" = "refund") {
  await enterApproval();
  await waitFor(() => expect(kind === "refund" ? orders.refund : orders.voidCompleted).toHaveBeenCalled());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  authTokens.set("merchant", "login-A");
  network.status = "online";
  localStorage.setItem("pos.locale", "en");
  orders.getById.mockResolvedValue(order);
  orders.refundedByItem.mockResolvedValue({});
  orders.quoteRefund.mockResolvedValue(quote);
});
afterEach(() => {
  cleanup();
  if (authTokens.get("merchant") !== "login-B") expect(recheck).not.toHaveBeenCalled();
  abilities.length = 0;
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps the cashier's grams through a failed receipt refresh and blocks approval until retry succeeds", async () => {
  const client = mount();
  await enterGrams();
  let reject!: (error: Error) => void;
  const pending = new Promise<Order>((_, fail) => { reject = fail; });
  orders.getById.mockReturnValueOnce(pending);
  void client.invalidateQueries({ queryKey: ["receipt", order.id] });
  await screen.findByRole("status");
  expect(screen.queryByRole("button", { name: "Request approval" })).toBeNull();
  reject(new Error("Offline"));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("textbox", { name: /Cheese.* g$/ })).toHaveValue("500");
  await waitFor(() => expect(button("Request approval")).toBeEnabled());
  expect(orders.refund).not.toHaveBeenCalled();
});

it.each([{ id: "other" }, { storeId: "other" }])("refuses a mismatched receipt on refresh · %j", async change => {
  const client = mount();
  await enterGrams();
  orders.getById.mockResolvedValueOnce({ ...order, ...change });
  await act(async () => { await client.invalidateQueries({ queryKey: ["receipt", order.id] }); });
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Request approval" })).toBeNull();
  expect(orders.refund).not.toHaveBeenCalled();
});

it("dismisses a refused cash approval, refreshes the remaining quantity and requires a new quote and approval", async () => {
  mount();
  await enterGrams();
  orders.refundedByItem.mockResolvedValue({ i: 1.25 });
  orders.quoteRefund.mockResolvedValue({ ...quote, quoteId: "fresh", lines: [
    { ...line, creditedCents: 2500, remainingCents: 500, remainingQuantity: 0.25 },
  ] });
  orders.refund.mockRejectedValueOnce(new ApiError(422, "validation", "Changed", { quoteId: ["Changed"] }));
  await approve();
  expect(await screen.findByRole("dialog", { name: /Record refund/ })).toHaveTextContent("The return changed");
  expect(await screen.findByText("750 g")).toBeVisible();
  expect(screen.getByRole("textbox", { name: /Cheese.* g$/ })).toHaveValue("500");
  await waitFor(() => expect(button("Request approval")).toBeEnabled());
  expect(orders.refund).toHaveBeenCalledTimes(1);
  orders.refund.mockRejectedValueOnce(new Error("Reply lost"));
  await approve();
  await waitFor(() => expect(orders.refund).toHaveBeenCalledTimes(2));
  expect(orders.refund.mock.calls[1][0].quoteId).toBe("fresh");
  expect(orders.refund.mock.calls[1][0].idempotencyKey).not.toBe(orders.refund.mock.calls[0][0].idempotencyKey);
  expect(api.staffAccess.approve).toHaveBeenCalledTimes(2);
});

it("retries an unknown payout only with its original request and key", async () => {
  mount();
  await enterGrams();
  orders.refund.mockRejectedValueOnce(new Error("Lost reply")).mockRejectedValueOnce(new Error("Still offline"));
  await approve();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(orders.refund).toHaveBeenCalledTimes(2));
  expect(orders.refund.mock.calls[0][0].idempotencyKey).toBeTruthy();
  expect(orders.refund.mock.calls[1]).toEqual(orders.refund.mock.calls[0]);
  expect(api.staffAccess.approve).toHaveBeenCalledTimes(1);
});

it.each([
  { kind: "refund", manager: true }, { kind: "refund", manager: false }, { kind: "void", manager: true },
] as const)("keeps an unconfirmed cash $kind through 429 and 422 until replay succeeds · manager=$manager", async ({ kind, manager }) => {
  if (!manager) abilities.push("pos.refund");
  const onClose = vi.fn();
  const client = mount(kind, onClose);
  const refund = kind === "refund";
  if (refund) await enterGrams(manager ? "Request approval" : "Confirm refund");
  else change(await screen.findByLabelText("Void reason"), "Duplicate");
  const post = refund ? orders.refund : orders.voidCompleted;
  const posted: Order = refund ? {
    ...order, id: "credit", receiptNumber: "RF-002", refundOfOrderId: order.id, subtotal: -10, total: -10,
    payments: [{ id: "returned", method: "cash", amount: -10 }], items: [{ ...order.items[0], quantity: -0.5, lineTotal: -10 }],
  } : { ...order, status: "voided" };
  post.mockRejectedValueOnce(new Error("Lost reply"))
    .mockRejectedValueOnce(new ApiError(429, "throttled", "Try later"))
    .mockRejectedValueOnce(new ApiError(422, "validation", "Changed", refund ? { quoteId: ["Changed"] } : { orderId: ["Changed"] }))
    .mockResolvedValueOnce(posted);

  if (manager) await approve(kind);
  else fireEvent.click(button("Confirm refund"));
  await screen.findByRole("button", { name: "Try again" });
  const original = post.mock.calls[0][0];
  const saved = tenderSnapshot(scope);
  expect(original.idempotencyKey).toBeTruthy();
  expect(readTender(scope)).toMatchObject({ submitted: true, identity: { kind, key: original.idempotencyKey, subjectId: order.id },
    parts: [{ method: "cash", amount: refund ? 10 : 40 }] });
  for (const attempt of [2, 3, 4]) {
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry.closest('[role="dialog"]')).toHaveTextContent("retry with the same details");
    fireEvent.click(retry);
    await waitFor(() => {
      expect(post).toHaveBeenCalledTimes(attempt);
      expect(client.isMutating()).toBe(0);
    });
    expect(post.mock.calls[attempt - 1][0]).toEqual(original);
    if (attempt < 4) expect(tenderSnapshot(scope)).toBe(saved);
  }
  if (refund) expect(await screen.findByRole("dialog", { name: "Refund recorded" })).toHaveTextContent("RF-002");
  else expect(onClose).toHaveBeenCalledTimes(1);
  expect(readTender(scope)).toBeNull();
  expect(api.staffAccess.approve).toHaveBeenCalledTimes(manager ? 1 : 0);
});

it.each(["ar", "en"])("labels boxes in both reviews of a mixed measured refund · %s", async locale => {
  const ar = locale === "ar";
  localStorage.setItem("pos.locale", locale);
  const tea = { ...order.items[0], id: "tea", productId: "tea", name: "Tea", unit: "box" as const };
  orders.getById.mockResolvedValue({ ...order, items: [...order.items, tea], subtotal: 80, total: 80,
    payments: [{ id: "cash", method: "cash", amount: 80 }] });
  orders.quoteRefund.mockResolvedValue({ ...quote, amountCents: 6000, sources: { cash: 6000 }, payments: [{ method: "cash", amountCents: 6000 }],
    lines: [{ ...line, quantity: 1, amountCents: 2000, remainingQuantity: 1, remainingCents: 2000 },
      { ...line, orderItemId: "tea", quantity: 2, amountCents: 4000, remainingQuantity: 0, remainingCents: 0 }] });
  mount();
  change(await screen.findByRole("textbox", { name: /Cheese/ }), "1");
  change(screen.getByRole("textbox", { name: /Tea/ }), "2");
  const request = button(ar ? "طلب موافقة المدير" : "Request approval");
  await waitFor(() => expect(request).toBeEnabled());
  const box = ar ? "Tea · 2 علبة" : "Tea · 2 Box";
  expect(screen.getByRole("dialog").querySelector('[aria-live="polite"]')).toHaveTextContent(box);
  fireEvent.click(request);
  expect(await screen.findByRole("dialog", { name: ar ? "موافقة المدير" : "Manager approval" })).toHaveTextContent(box);
});

async function prepare(kind: "refund" | "void", onClose = vi.fn()) {
  const client = mount(kind, onClose);
  if (kind === "refund") await enterGrams();
  else change(await screen.findByLabelText("Void reason"), "Duplicate");
  return client;
}

it.each(["refund", "void"] as const)("never sends a saved %s with a replacement login after reconnect", async kind => {
  network.status = "offline";
  const request = vi.fn().mockResolvedValue(Response.json({ data: order }));
  vi.stubGlobal("fetch", request);
  orders.refund.mockImplementation(remoteOrdersApi.refund);
  orders.voidCompleted.mockImplementation(remoteOrdersApi.voidCompleted);
  let saved: string | null = null;
  network.retry.mockImplementation(async () => {
    // The approval dialog reconnects first. Replace the login only after saving the approved command.
    saved = tenderSnapshot(scope);
    if (saved) authTokens.set("merchant", "login-B");
  });
  const client = await prepare(kind);
  await enterApproval();
  await waitFor(() => {
    expect(saved).toBeTruthy();
    expect(client.isMutating()).toBe(0);
  });
  expect(request).not.toHaveBeenCalled();
  expect(recheck).toHaveBeenCalledOnce();
  expect(tenderSnapshot(scope)).toBe(saved);
  expect(readTender(scope)).toMatchObject({ submitted: true, identity: { kind, subjectId: order.id } });
});

it.each([
  { kind: "refund", result: "posted" }, { kind: "refund", result: "rejected" },
  { kind: "void", result: "posted" }, { kind: "void", result: "rejected" },
] as const)("keeps the original $kind journal on a late $result reply after another login", async ({ kind, result }) => {
  const onClose = vi.fn();
  const client = await prepare(kind, onClose);
  const post = kind === "refund" ? orders.refund : orders.voidCompleted;
  const posted: Order = kind === "void" ? { ...order, status: "voided" }
    : { ...order, id: "credit", receiptNumber: "RF-002", refundOfOrderId: order.id, total: -10 };
  let reply!: () => void;
  post.mockReturnValueOnce(new Promise<Order>((resolve, reject) => {
    reply = () => result === "posted" ? resolve(posted) : reject(new ApiError(422, "validation", "Changed"));
  }));
  await approve(kind);
  const saved = tenderSnapshot(scope);
  expect(saved).toBeTruthy();
  expect(post.mock.calls[0][0]).toMatchObject({ approvalToken: "approved", idempotencyKey: readTender(scope)?.identity.key });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  authTokens.set("merchant", "login-B");
  reply();
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(tenderSnapshot(scope)).toBe(saved);
  expect(recheck).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  expect(invalidate).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Refund recorded" })).toBeNull();
});

it.each(["refund", "void"] as const)("requires a verified session before retrying a lost %s after another login", async kind => {
  const client = await prepare(kind);
  const post = kind === "refund" ? orders.refund : orders.voidCompleted;
  post.mockRejectedValue(new Error("Lost reply"));
  await approve(kind);
  const retry = await screen.findByRole("button", { name: "Try again" });
  const saved = tenderSnapshot(scope);
  authTokens.set("merchant", "login-B");
  fireEvent.click(retry);
  await waitFor(() => expect(recheck).toHaveBeenCalledOnce());
  expect(client.isMutating()).toBe(0);
  expect(post).toHaveBeenCalledOnce();
  expect(tenderSnapshot(scope)).toBe(saved);
});

function cardReceipt(kind: "refund" | "void") {
  const cardCents = kind === "refund" ? 1000 : 4000;
  const payments = [{ method: "card" as const, amountCents: cardCents }];
  orders.getById.mockResolvedValue({ ...order, payments: [{ id: "card", method: "card", amount: 40 }] });
  orders.quoteRefund.mockResolvedValue({ ...quote, sources: { card: 1000 }, payments });
  return { id: "reserved", kind, orderId: order.id, number: order.receiptNumber, operator: "Cashier", currency: "ILS",
    cashSessionId: "drawer", registerId: null, reservedAt: "2026-12-01", payments, cardCents, cashCents: 0 };
}

it.each(["refund", "void"] as const)("blocks direct card %s reservation if reconnect replaces the login", async kind => {
  abilities.push("*");
  network.status = "offline";
  network.retry.mockImplementationOnce(async () => authTokens.set("merchant", "login-B"));
  cardReceipt(kind);
  const client = mount(kind);
  if (kind === "refund") await enterGrams("Review card return");
  else change(await screen.findByLabelText("Void reason"), "Duplicate");
  fireEvent.click(button("Review card return"));
  await waitFor(() => expect(recheck).toHaveBeenCalledOnce());
  expect(client.isMutating()).toBe(0);
  expect(orders.reserveCardReturn).not.toHaveBeenCalled();
});

it("does not advance a manager-approved card refund when a reservation arrives under another login", async () => {
  const claim = cardReceipt("refund");
  const client = await prepare("refund");
  let reply!: () => void;
  orders.reserveCardReturn.mockReturnValueOnce(new Promise(resolve => { reply = () => resolve(claim); }));
  await enterApproval();
  await waitFor(() => expect(orders.reserveCardReturn).toHaveBeenCalledWith(order.id, "refund", expect.anything(), expect.any(String), "approved"));
  const invalidate = vi.spyOn(client, "invalidateQueries");
  authTokens.set("merchant", "login-B");
  reply();
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(recheck).toHaveBeenCalledOnce();
  expect(invalidate).not.toHaveBeenCalled();
  expect(orders.checkCardReturn).not.toHaveBeenCalled();
  expect(orders.refund).not.toHaveBeenCalled();
});

async function verifiedCardRefund() {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const claim = cardReceipt("refund");
  orders.reserveCardReturn.mockResolvedValue(claim);
  orders.checkCardReturn.mockResolvedValue({ ...claim, replayed: true, storeId: "s", operatorId: "c" });
  await prepare("refund");
  await enterApproval();
  return screen.findByRole("checkbox", { name: /verified the refund/ });
}

it("does not recheck a reserved card refund with a different login after waking", async () => {
  await verifiedCardRefund();
  fireEvent.blur(window);
  authTokens.set("merchant", "login-B");
  fireEvent.focus(window);
  await waitFor(() => expect(recheck).toHaveBeenCalledOnce());
  expect(orders.checkCardReturn).toHaveBeenCalledOnce();
  expect(screen.queryByRole("checkbox", { name: /verified the refund/ })).toBeNull();
});

it("retains confirmed terminal proof when the login changes before saving a card refund", async () => {
  fireEvent.click(await verifiedCardRefund());
  const saved = tenderSnapshot(scope);
  expect(readTender(scope)).toMatchObject({ submitted: false, parts: [{ method: "card", terminalConfirmed: true, amount: 10 }] });
  authTokens.set("merchant", "login-B");
  fireEvent.click(button("Confirm refund"));
  expect(recheck).toHaveBeenCalledOnce();
  expect(orders.refund).not.toHaveBeenCalled();
  expect(tenderSnapshot(scope)).toBe(saved);
});
