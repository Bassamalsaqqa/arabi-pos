import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { remotePurchaseOrdersApi as orders } from "@/services/api/purchaseOrders.remote";
import { reserveDocument } from "@/services/documentPost";
import * as http from "@/services/http";
import { documentScope, setPreferenceScope } from "@/services/preferences";
import type { AuthSession } from "@/types";

const scope = (tenant = "tenant", store = "shop", user = "owner", register = "till") =>
  setPreferenceScope({ tenant: { id: tenant }, selectedStore: { id: store }, user: { id: user }, register: { id: register } } as AuthSession);
const row = { itemId: "line", acceptedQuantity: 2, damagedQuantity: 1, rejectedQuantity: 0, backorderedQuantity: 1, unitCost: 4 };
const delivery = { items: [row], createBill: true, expectedRevision: 2, discountAmount: 1, billTotal: 7,
  supplierInvoiceNumber: "NB-01", billDueDate: "2027-03-01", note: "Lot 31" };
const credit = { items: [{ itemId: "line", receiptItemId: "source", quantity: 1 }], reason: "Quality",
  expectedRevision: 3, expectedAmount: 3.5, expectedRemainingAmount: 0 };
const receipt = { id: "first", items: [{ ...row, id: "source" }], note: delivery.note, supplierInvoiceNumber: "NB-01",
  netAmount: 7, discountAmount: 1, bill: { id: "bill", totalAmount: 7, paidAmount: 7, remainingAmount: 0 } };
const order = { id: "po", storeId: "shop", revision: 5, items: [{ id: "line" }], receipts: [receipt], returns: [] };
const rejected = (field: string, status = 422) => new http.ApiError(status, "validation_failed", "Rejected", { [field]: ["Changed"] });

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  scope();
});
afterEach(() => {
  setPreferenceScope(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("adopts a prior tab reservation, isolates it and requires the exact posting before releasing it", async () => {
  const { key } = await reserveDocument("purchase-orders/po/receipts", delivery);
  const confirmed = { ...order, posting: { key, receiptId: "first" } };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(order)
    .mockResolvedValueOnce({ ...confirmed, posting: { key: "other", receiptId: "first" } })
    .mockResolvedValueOnce({ ...confirmed, posting: { key, receiptId: "other" } })
    .mockResolvedValueOnce({ ...confirmed, receipts: [{ ...receipt, items: [{ ...row, acceptedQuantity: 1 }] }] })
    .mockResolvedValueOnce({ ...confirmed, storeId: "other" })
    .mockResolvedValue(confirmed);
  await expect(orders.receive("po", delivery)).rejects.toThrow("lost");
  expect(send).toHaveBeenCalledWith("purchase-orders/po/receipts", expect.objectContaining({ body: delivery, headers: { "Idempotency-Key": key } }));
  sessionStorage.clear();
  expect(orders.pendingReceipt("po")).toEqual({ key, body: delivery });
  expect(orders.pendingReceipt("different")).toBeNull();
  expect(orders.pendingReturn("po")).toBeNull();
  await expect(orders.receive("po", { ...delivery, expectedRevision: 5 })).rejects.toThrow();
  for (const args of [["other"], ["tenant", "other"], ["tenant", "shop", "other"], ["tenant", "shop", "owner", "other"]]) {
    scope(...args);
    expect(orders.pendingReceipt("po")).toBeNull();
    await expect(orders.receive("po", delivery, key)).rejects.toThrow();
  }
  scope();
  expect(send).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 5; i++) {
    await expect(orders.receive("po", delivery, key)).rejects.toThrow();
    expect(orders.pendingReceipt("po")).toEqual({ key, body: delivery });
  }
  const result = await orders.receive("po", delivery, key);
  expect(result).not.toHaveProperty("posting");
  expect(orders.pendingReceipt("po")).toBeNull();
  await expect(orders.receive("po", delivery, key)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(7);
});

it("retains a paid-bill return through ambiguous errors, then requires fresh review after a conclusive rejection", async () => {
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new http.ApiError(403, "forbidden", "Forbidden"))
    .mockRejectedValueOnce(new http.ApiError(409, "http_error", "Conflict"))
    .mockRejectedValueOnce(new http.ApiError(422, "NON_JSON_RESPONSE", "Proxy error"))
    .mockRejectedValueOnce(rejected("idempotencyKey"))
    .mockRejectedValueOnce(rejected("expectedRemainingAmount"));
  await expect(orders.createReturn("po", credit)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  sessionStorage.clear();
  await expect(orders.createReturn("po", { ...credit, expectedRemainingAmount: 7 })).rejects.toThrow();
  for (let i = 0; i < 4; i++) {
    await expect(orders.createReturn("po", credit, key)).rejects.toThrow();
    expect(orders.pendingReturn("po")).toEqual({ key, body: credit });
  }
  await expect(orders.createReturn("po", credit, key)).rejects.toThrow("Rejected");
  expect(send).toHaveBeenLastCalledWith("purchase-orders/po/returns", expect.objectContaining({ body: credit, headers: { "Idempotency-Key": key } }));
  expect(orders.pendingReturn("po")).toBeNull();
  send.mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce(rejected("expectedRevision", 409));
  const reviewed = { ...credit, expectedRemainingAmount: 7 };
  await expect(orders.createReturn("po", reviewed)).rejects.toThrow("lost");
  const next = new Headers(send.mock.lastCall?.[1]?.headers).get("Idempotency-Key")!;
  expect(next).not.toBe(key);
  await expect(orders.createReturn("po", reviewed, next)).rejects.toThrow("Rejected");
  expect(orders.pendingReturn("po")).toBeNull();
});

it("fails closed on an anonymous write, extra fields, malformed data and inaccessible storage", async () => {
  const send = vi.spyOn(http, "apiRequest");
  setPreferenceScope(null);
  await expect(orders.receive("po", delivery)).rejects.toThrow();
  scope();
  const unsafe = { ...delivery, approvalToken: "forbidden-field" };
  await expect(orders.receive("po", unsafe)).rejects.toThrow();
  expect(localStorage.length).toBe(0);
  const slot = "pos.unconfirmed." + documentScope() + ".purchase-orders/po/returns";
  for (const body of [{ ...credit, items: [] }, { ...credit, expectedRemainingAmount: null },
    { ...credit, items: [{ ...credit.items[0], receiptItemId: "" }] }, { ...credit, expectedRevision: 0 }]) {
    const raw = JSON.stringify({ key: "invalid", body });
    localStorage.setItem(slot, raw);
    expect(orders.pendingReturn("po")).toBe("unavailable");
    await expect(orders.createReturn("po", credit)).rejects.toThrow();
    expect(localStorage.getItem(slot)).toBe(raw);
  }
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage blocked"); });
  await expect(orders.receive("po", delivery)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

it("keeps an adopted key on access denial and rejects a late acknowledgement after switching operators", async () => {
  const { key } = await reserveDocument("purchase-orders/po/receipts", delivery);
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new http.ApiError(403, "forbidden", "Denied"))
    .mockImplementationOnce(async () => {
      scope("tenant", "shop", "manager");
      return { ...order, posting: { key, receiptId: "first" } };
    });
  await expect(orders.receive("po", delivery)).rejects.toThrow("Denied");
  expect(orders.pendingReceipt("po")).toEqual({ key, body: delivery });
  await expect(orders.receive("po", { ...delivery, billTotal: 8 }, key)).rejects.toThrow();
  await expect(orders.receive("po", delivery, key)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
  expect(orders.pendingReceipt("po")).toBeNull();
  scope();
  expect(orders.pendingReceipt("po")).toEqual({ key, body: delivery });
});

it("keeps a stock-only receipt with no optional bill fields byte-for-byte", async () => {
  const body = { items: [row], expectedRevision: 2 };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost"));
  await expect(orders.receive("po", body)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  expect(orders.pendingReceipt("po")).toEqual({ key, body });
  send.mockResolvedValueOnce({ ...order, posting: { key, receiptId: "first" },
    receipts: [{ id: "first", items: [row], netAmount: 8, discountAmount: 0 }] });
  await orders.receive("po", body, key);
  expect(send.mock.lastCall?.[1]?.body).toEqual(body);
  expect(orders.pendingReceipt("po")).toBeNull();
});

it("never erases a newer operation after a delayed success", async () => {
  const slot = "pos.unconfirmed." + documentScope() + ".purchase-orders/po/receipts";
  const next = { key: "new", body: { ...delivery, expectedRevision: 5 } };
  vi.spyOn(http, "apiRequest").mockImplementationOnce(async (_path, options) => {
    const key = new Headers(options?.headers).get("Idempotency-Key");
    localStorage.setItem(slot, JSON.stringify(next));
    return { ...order, posting: { key, receiptId: "first" } };
  });
  await orders.receive("po", delivery);
  expect(orders.pendingReceipt("po")).toEqual(next);
});

it("binds a deliberate supplier quote to the retry and unlocks a stale estimate only after rejection", async () => {
  const quoted = { ...delivery, items: [{ ...row, supplierCostEntered: true as const }] };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce(rejected("supplierCost"));
  await expect(orders.receive("po", delivery)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  await expect(orders.receive("po", quoted, key)).rejects.toThrow("Document changed");
  expect(orders.pendingReceipt("po")).toEqual({ key, body: delivery });
  await expect(orders.receive("po", delivery, key)).rejects.toThrow("Rejected");
  expect(orders.pendingReceipt("po")).toBeNull();
  send.mockRejectedValueOnce(new Error("lost"));
  await expect(orders.receive("po", quoted)).rejects.toThrow("lost");
  const next = new Headers(send.mock.lastCall?.[1]?.headers).get("Idempotency-Key")!;
  expect(next).not.toBe(key);
  expect(orders.pendingReceipt("po")).toEqual({ key: next, body: quoted });
  await expect(orders.receive("po", delivery, next)).rejects.toThrow("Document changed");
  expect(send).toHaveBeenCalledTimes(3);
});

it("replays both scanned identifiers after an interruption and releases only the rejected receipt", async () => {
  const scanned = { ...delivery, items: [{ ...row, scannedCodes: ["001204", "w-01"] }] };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("interrupted"))
    .mockRejectedValueOnce(rejected("items"));
  await expect(orders.receive("po", scanned)).rejects.toThrow("interrupted");
  sessionStorage.clear();
  const pending = orders.pendingReceipt("po");
  if (!pending || pending === "unavailable") throw new Error("Missing scan reservation");
  expect(pending.body).toEqual(scanned);
  await expect(orders.receive("po", delivery, pending.key)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  await expect(orders.receive("po", pending.body, pending.key)).rejects.toThrow("Rejected");
  expect(send).toHaveBeenLastCalledWith("purchase-orders/po/receipts", expect.objectContaining({
    body: scanned, headers: { "Idempotency-Key": pending.key },
  }));
  expect(orders.pendingReceipt("po")).toBeNull();
});
