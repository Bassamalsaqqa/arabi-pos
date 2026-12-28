import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReceiptActions } from "@/features/orders/components/ReceiptActions";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { authTokens } from "@/services/authTokens";
import { ApiError } from "@/services/http";
import { readTender, tenderSnapshot } from "@/services/savedTender";
import { ticketScope } from "@/services/ticketStorage";
import type { Order, RefundQuote } from "@/types";

const abilities = vi.hoisted(() => [] as string[]);
const requireSessionCheck = vi.hoisted(() => vi.fn());
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" }, user: { id: "c" }, abilities, requireSessionCheck }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/tenderLock", () => ({ openTender: (_scope: string, _id: string, ready: (value: boolean) => void) => ready(true) }));
vi.mock("@/services/api", () => ({ api: {
  orders: { getById: vi.fn(), refundedByItem: vi.fn(), quoteRefund: vi.fn(), refund: vi.fn(), voidCompleted: vi.fn() },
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
async function approve(kind: "refund" | "void" = "refund") {
  fireEvent.click(button("Request approval"));
  const pin = await screen.findByLabelText("PIN");
  change(pin, "1234");
  fireEvent.click(button("Approve this action"));
  await waitFor(() => expect(kind === "refund" ? orders.refund : orders.voidCompleted).toHaveBeenCalled());
}

beforeEach(() => {
  authTokens.set("merchant", "cashier-login");
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
  orders.getById.mockResolvedValue(order);
  orders.refundedByItem.mockResolvedValue({});
  orders.quoteRefund.mockResolvedValue(quote);
});
afterEach(() => {
  cleanup();
  expect(requireSessionCheck).not.toHaveBeenCalled();
  abilities.length = 0;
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
  const scope = ticketScope("s", "c");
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
