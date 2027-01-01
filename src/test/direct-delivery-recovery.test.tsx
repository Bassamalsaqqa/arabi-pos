import * as React from "react";
import { webcrypto } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PurchaseOrdersPage from "@/features/purchase-orders/PurchaseOrdersPage";
import { I18nProvider } from "@/i18n/I18nProvider";
import { remotePurchaseOrdersApi as orders } from "@/services/api/purchaseOrders.remote";
import { authTokens } from "@/services/authTokens";
import * as http from "@/services/http";
import { documentScope, setPreferenceScope } from "@/services/preferences";
import type { AuthSession, PurchaseOrder, PurchaseReceiptInput } from "@/types";

const session = { tenant: { id: "tenant" }, selectedStore: { id: "shop" }, user: { id: "owner" }, register: { id: "till" } } as AuthSession;
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => session }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: session.selectedStore }), useCurrency: () => "ILS" }));
vi.mock("@/services/api", async () => ({ api: {
  purchaseOrders: (await import("@/services/api/purchaseOrders.remote")).remotePurchaseOrdersApi,
  supplierBills: { pendingPayment: () => null },
} }));

const row = { itemId: "original", acceptedQuantity: 2, damagedQuantity: 1, rejectedQuantity: 0, backorderedQuantity: 0, unitCost: 4 };
const delivery: PurchaseReceiptInput = { directDelivery: true, items: [row], expectedRevision: 1, createBill: true,
  billTotal: 7, discountAmount: 1, supplierInvoiceNumber: "INV-01", billDueDate: "2027-04-01", note: "Box 3" };
const changed: PurchaseOrder = { id: "po", storeId: "shop", orderNumber: "PO-01", revision: 2, status: "draft",
  supplierId: "other", supplierName: "New supplier", estimatedTotal: 30, createdAt: "2027-01-01", receipts: [], returns: [],
  items: [{ id: "replacement", productId: "tea", productName: "New tea", unit: "piece", orderedQuantity: 5,
    estimatedUnitCost: 6, acceptedQuantity: 0, rejectedQuantity: 0, damagedQuantity: 0, returnedQuantity: 0 }] };
const original = { ...changed, revision: 1, items: [{ ...changed.items[0], id: row.itemId, orderedQuantity: 3 }] };
const received: PurchaseOrder = { ...original, status: "received", revision: 3,
  items: [{ ...original.items[0], acceptedQuantity: 2, damagedQuantity: 1 }],
  receipts: [{ id: "receipt", receivedAt: "2027-01-01", netAmount: 8, discountAmount: 0,
    items: [{ ...row, id: "source", netAmount: 8, discountAmount: 0, returnableQuantity: 2 }] }] };
const conflict = new http.ApiError(409, "validation_failed", "Changed", { expectedRevision: ["Changed"] });

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("crypto", webcrypto);
  localStorage.setItem("pos.locale", "en");
  setPreferenceScope(session);
});
afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

async function interrupt(body = delivery) {
  const post = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("Disconnected"));
  await expect(orders.receive("po", body)).rejects.toThrow("Disconnected");
  sessionStorage.clear();
  authTokens.set("merchant", "test-owner");
  return post;
}

function reopen(order = changed, cached?: PurchaseOrder) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  if (cached) client.setQueryData(["purchase-orders", "shop", "po"], cached);
  vi.spyOn(orders, "get").mockResolvedValue(order);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/purchase-orders?purchase=po"]}>
    <I18nProvider><PurchaseOrdersPage /></I18nProvider>
  </MemoryRouter></QueryClientProvider>);
}

const retry = () => screen.findByRole("button", { name: "Retry original delivery" });

it.each([false, true])("retries the original direct delivery only on request, then reviews the edited order (cached %s)", async cached => {
  const post = await interrupt();
  const saved = orders.pendingReceipt("po");
  post.mockRejectedValueOnce(conflict);
  reopen(changed, cached ? original : undefined);
  const button = await retry();
  expect(document.body).toHaveTextContent("PO-01");
  expect(document.body).toHaveTextContent("INV-01");
  expect(document.body).toHaveTextContent("7.00");
  expect(document.body).not.toHaveTextContent(/New tea|New supplier/);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(orders.pendingReceipt("po")).toEqual(saved);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  expect(await screen.findByRole("status")).toHaveTextContent(/wasn’t recorded/);
  expect(orders.pendingReceipt("po")).toBeNull();
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
  expect(screen.queryByRole("button", { name: "Retry original delivery" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Review updated order" }));
  expect(await screen.findByRole("button", { name: "Review delivery" })).toBeEnabled();
  expect(document.body).toHaveTextContent("New tea");
  expect(post).toHaveBeenCalledTimes(2);
});

it("keeps the attempt when leaving, and stops an old retry after another tab resolves it", async () => {
  const post = await interrupt();
  const saved = orders.pendingReceipt("po");
  vi.spyOn(orders, "page").mockResolvedValue({ rows: [changed], nextCursor: null });
  reopen();
  await retry();
  fireEvent.click(screen.getByRole("button", { name: "All purchases" }));
  fireEvent.click(await screen.findByRole("button", { name: /PO-01/ }));
  const button = await retry();
  expect(orders.pendingReceipt("po")).toEqual(saved);
  localStorage.removeItem("pos.unconfirmed." + documentScope() + ".purchase-orders/po/receipts");
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t read");
  expect(screen.queryByRole("button", { name: /Retry|Review/ })).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it("keeps an ambiguous Arabic retry locked until the exact stock-only posting is acknowledged", async () => {
  localStorage.setItem("pos.locale", "ar");
  const post = await interrupt({ directDelivery: true, expectedRevision: 1, items: [row] });
  const saved = orders.pendingReceipt("po");
  const key = new Headers(post.mock.calls[0][1]?.headers).get("Idempotency-Key");
  const result = { ...received, posting: { key, receiptId: "receipt" } };
  post.mockRejectedValueOnce(new http.ApiError(403, "forbidden", "Denied"))
    .mockRejectedValueOnce(new http.ApiError(409, "validation_failed", "Conflict", { idempotencyKey: ["Conflict"] }))
    .mockResolvedValueOnce(received)
    .mockResolvedValueOnce({ ...result, storeId: "elsewhere" })
    .mockResolvedValueOnce(result);
  reopen();
  const button = await screen.findByRole("button", { name: "إعادة إرسال الاستلام الأصلي" });
  expect(document.body.dir).toBe("rtl");
  expect(document.body).toHaveTextContent("8.00");
  for (let attempt = 2; attempt <= 5; attempt++) {
    fireEvent.click(button);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(attempt));
    expect(await screen.findByRole("alert")).toHaveTextContent("تعذّر تأكيد");
    expect(orders.pendingReceipt("po")).toEqual(saved);
    expect(screen.queryByRole("textbox")).toBeNull();
  }
  fireEvent.click(button);
  expect(await screen.findByRole("button", { name: "إرجاع للمورد" })).toBeEnabled();
  expect(orders.pendingReceipt("po")).toBeNull();
  expect(post.mock.calls).toEqual(Array(6).fill(post.mock.calls[0]));
});

it.each(["changed login", "changed register", "newer reservation"])("preserves the original context on a late rejection with a %s", async change => {
  const post = await interrupt();
  const slot = "pos.unconfirmed." + documentScope() + ".purchase-orders/po/receipts";
  const next = { key: "another-attempt", body: { ...delivery, note: "Other" } };
  const expected = change === "newer reservation" ? next : orders.pendingReceipt("po");
  post.mockImplementationOnce(async () => {
    if (change === "changed login") authTokens.set("merchant", "test-login");
    if (change === "changed register") setPreferenceScope({ ...session, register: { ...session.register!, id: "other" } });
    if (change === "newer reservation") localStorage.setItem(slot, JSON.stringify(next));
    throw conflict;
  });
  reopen();
  fireEvent.click(await retry());
  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t read");
  expect(document.body).not.toHaveTextContent("INV-01");
  expect(screen.queryByRole("button", { name: /Retry|Review/ })).toBeNull();
  setPreferenceScope(session);
  expect(orders.pendingReceipt("po")).toEqual(expected);
  expect(post).toHaveBeenCalledTimes(2);
});

it.each([
  { order: { ...changed, storeId: "elsewhere" }, body: delivery },
  { order: { ...changed, id: "elsewhere" }, body: delivery },
  { order: { ...changed, revision: 1 }, body: delivery },
  { order: changed, body: { expectedRevision: 1, items: [row] } },
])("blocks inconsistent details and unrelated missing lines ($order.id, $order.storeId, revision $order.revision)", async ({ order, body }) => {
  const post = await interrupt(body);
  const saved = orders.pendingReceipt("po");
  reopen(order);
  expect(await screen.findByRole("alert")).toHaveTextContent("Can’t read");
  expect(document.body).not.toHaveTextContent(/INV-01|New supplier/);
  expect(screen.queryByRole("button", { name: /Retry|Review/ })).toBeNull();
  expect(orders.pendingReceipt("po")).toEqual(saved);
  expect(post).toHaveBeenCalledTimes(1);
});

it("leaves an ordinary delivery with matching lines in the locked receipt preview", async () => {
  const post = await interrupt({ expectedRevision: 1, items: [row] });
  reopen({ ...original, status: "sent" });
  expect(await screen.findByRole("button", { name: "Try again" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: /Accepted.*New tea/ })).toBeDisabled();
  expect(post).toHaveBeenCalledTimes(1);
});

it("still finds a pending return by its source receipt", async () => {
  const post = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("Disconnected"));
  await expect(orders.createReturn("po", { expectedRevision: 3, expectedAmount: 4, reason: "Damaged",
    items: [{ itemId: row.itemId, receiptItemId: "source", quantity: 1 }] })).rejects.toThrow("Disconnected");
  reopen(received);
  expect(await screen.findByRole("button", { name: "Try again" })).toBeEnabled();
  expect(screen.getByRole("textbox", { name: /Return quantity.*New tea/ })).toBeDisabled();
  expect(post).toHaveBeenCalledTimes(1);
});
