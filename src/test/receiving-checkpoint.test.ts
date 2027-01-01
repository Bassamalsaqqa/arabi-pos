import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDelivery, readReceipt, useCheckpoint } from "@/features/purchase-orders/scanRecovery";
import { remotePurchaseOrdersApi } from "@/services/api/purchaseOrders.remote";
import * as http from "@/services/http";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession, PurchaseOrder } from "@/types";
import { quantityDraft } from "@/utils/numbers";

function scope(tenant = "company", store = "branch", register = "till", user = "user") {
  setPreferenceScope({ tenant: { id: tenant }, selectedStore: { id: store }, register: { id: register }, user: { id: user } } as AuthSession);
}
beforeEach(() => { scope(); vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPreferenceScope(null);
  localStorage.clear();
  sessionStorage.clear();
});

const empty = { supplier: "", note: "", each: false, date: "", lines: [] };
function delivery() {
  const recovery = readDelivery(true);
  return renderHook(data => useCheckpoint(recovery, data), { initialProps: recovery.saved ?? empty });
}

it("saves from the first edit, batches bursts and drains on page hide and unmount", () => {
  const writes = vi.spyOn(Storage.prototype, "setItem");
  const form = delivery();
  form.rerender({ ...empty, each: true });
  expect(writes).not.toHaveBeenCalled();
  form.rerender({ ...empty, supplier: "s" });
  expect(readDelivery(true).saved?.supplier).toBe("s");
  const first = readDelivery(true).attempt;
  for (let i = 1; i <= 50; i++) form.rerender({ ...empty, note: String(i) });
  expect(writes).toHaveBeenCalledTimes(1);
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(readDelivery(true).saved?.note).toBe("50");
  expect(readDelivery(true).attempt).not.toBe(first);
  expect(writes).toHaveBeenCalledTimes(2);
  form.rerender({ ...empty, note: "51" });
  act(() => vi.advanceTimersByTime(150));
  expect(readDelivery(true).saved?.note).toBe("51");
  form.rerender({ ...empty, note: "52" });
  form.unmount();
  sessionStorage.clear();
  const reopened = delivery();
  expect(reopened.result.current.restored).toBe(true);
  expect(readDelivery(true).saved?.note).toBe("52");
  expect(reopened.result.current.attempt()).toBe(readDelivery(true).attempt);
  expect(writes).toHaveBeenCalledTimes(4);
});

it("keeps successful direct scans separate across every identity and prevents stale tab cleanup", () => {
  const first = delivery();
  first.rerender({ ...empty, lines: [{ productId: "p", unit: "piece", quantity: quantityDraft("piece", 4), scannedCodes: ["001"] }] });
  for (const identity of [["other"], [undefined, "other"], [undefined, undefined, "other"], [undefined, undefined, undefined, "other"]]) {
    scope(...identity);
    expect(readDelivery(true).saved).toBeUndefined();
    expect(first.result.current.prepare()).toBe(false);
  }
  scope();
  expect(readDelivery(true).saved?.lines[0].scannedCodes).toEqual(["001"]);
  const second = delivery();
  second.rerender({ ...empty, supplier: "new" });
  second.unmount();
  act(() => { expect(first.result.current.clear()).toBe(false); });
  expect(readDelivery(true).saved?.supplier).toBe("new");
});

it("keeps failed writes retryable and never resurrects a discarded draft", () => {
  const form = delivery();
  const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
  form.rerender({ ...empty, note: "offline" });
  expect(form.result.current.failed).toBe(true);
  act(() => { expect(form.result.current.prepare()).toBe(false); });
  writes.mockRestore();
  act(() => { expect(form.result.current.retry()).toBe(true); });
  expect(readDelivery(true).saved?.note).toBe("offline");
  form.rerender({ ...empty, note: "later" });
  act(() => { expect(form.result.current.clear()).toBe(true); });
  form.unmount();
  vi.runAllTimers();
  expect(readDelivery(true).saved).toBeUndefined();
});

it("checks PO identity, units and availability and gives exact pending submissions priority", () => {
  const item = { id: "line", productId: "p", unit: "piece", orderedQuantity: 9, acceptedQuantity: 1, rejectedQuantity: 0, damagedQuantity: 0 };
  const order = { id: "po", storeId: "branch", revision: 5, items: [item] } as PurchaseOrder;
  const q = quantityDraft("piece");
  const initialProps = { invoice: "", discount: "", dueDate: "", createBill: false, each: true, note: "",
    rows: [{ item: order.items[0], accepted: q, damaged: q, rejected: q, backordered: q }] };
  const recovery = readReceipt(order);
  const form = renderHook(data => useCheckpoint(recovery, data), { initialProps });
  const counted = { ...initialProps.rows[0], accepted: quantityDraft("piece", 2), scannedCodes: ["001"] };
  form.rerender({ ...initialProps, rows: [counted], invoice: "bill", createBill: true });
  form.unmount();
  expect(readReceipt(order).saved?.rows[0]).toEqual(counted);
  expect(readReceipt({ ...order, revision: 6 }).saved).toBeUndefined();
  for (const patch of [{ id: "other" }, { productId: "other" }, { unit: "kg" as const }, { acceptedQuantity: 3 }]) {
    expect(readReceipt({ ...order, items: [{ ...order.items[0], ...patch }] }).unreadable).toBe(true);
  }
  const replay = readReceipt({ ...order, revision: 6 }, 5);
  expect(replay.saved).toBeUndefined();
  const retry = renderHook(() => useCheckpoint(replay, initialProps));
  expect(readReceipt(order).saved?.invoice).toBe("bill");
  act(() => { retry.result.current.clear(); });
  expect(readReceipt(order).saved).toBeUndefined();
});


it("reuses a direct count's key after a lost draft response and refuses a late cross-user reply", async () => {
  vi.useRealTimers();
  const form = delivery();
  form.rerender({ ...empty, supplier: "supplier", lines: [{ productId: "p", unit: "piece", quantity: quantityDraft("piece", 2) }] });
  const body = { supplierId: "supplier", items: [{ productId: "p", quantity: 2, unitCost: 3 }] };
  const post = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("interrupted"))
    .mockImplementationOnce(async () => {
      scope("company", "branch", "till", "different");
      return { id: "po", storeId: "branch" };
    });
  await expect(remotePurchaseOrdersApi.create(body, form.result.current.attempt())).rejects.toThrow("interrupted");
  form.unmount();
  sessionStorage.clear();
  const reopened = delivery();
  await expect(remotePurchaseOrdersApi.create(body, reopened.result.current.attempt())).rejects.toThrow("Session changed");
  expect(post.mock.calls[0][1]?.headers).toEqual({ "Idempotency-Key": expect.any(String) });
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
});

it("reserves before posting and blocks late edits, discard and another create until success", async () => {
  const first = delivery();
  const count = { ...empty, supplier: "s", lines: [{ productId: "p", unit: "piece" as const,
    quantity: quantityDraft("piece", 1), estimate: 5 }] };
  first.rerender(count);
  const peer = delivery();
  peer.rerender({ ...count, note: "queued" });
  const body = { supplierId: "s", items: [{ productId: "p", quantity: 1, unitCost: 5, expectedSaleUnit: "piece" as const }] };
  const key = readDelivery(true).attempt;
  let finish!: (order: PurchaseOrder) => void;
  const post = vi.fn(() => {
    expect(readDelivery(true).command).toEqual({ key, body });
    return new Promise<PurchaseOrder>(resolve => { finish = resolve; });
  });
  let saving!: Promise<PurchaseOrder>;
  act(() => { saving = first.result.current.create(body, post); });
  first.rerender({ ...count, each: true });
  act(() => vi.advanceTimersByTime(200));
  expect(peer.result.current.conflict).toBe(true);
  expect(peer.result.current.clear()).toBe(false);
  expect(first.result.current.clear()).toBe(false);
  await act(async () => { await expect(peer.result.current.create(body, post)).rejects.toThrow(); });
  expect(post).toHaveBeenCalledTimes(1);
  expect(readDelivery(true).saved?.each).toBe(false);
  await act(async () => { finish({ id: "po", storeId: "branch", items: [], revision: 1 } as unknown as PurchaseOrder); await saving; });
  peer.unmount();
  expect(readDelivery(true).saved).toBeUndefined();
  expect(readDelivery(true).command).toBeUndefined();
});
