import { afterEach, expect, it, vi } from "vitest";
import type { CreateRefundInput } from "@/services/api/orders";
import { SESSION_KEYS } from "@/services/session";

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

it("fixes the demo reporting zone after an expense even when reversed", async () => {
  const { storeApi } = await import("@/services/api/store");
  const { stores, expenses } = await import("@/services/api/mockData");
  stores.push({ ...structuredClone(stores[0]), id: "fresh" });
  localStorage.setItem(SESSION_KEYS.store, "fresh");
  const form = await storeApi.getStoreSettings();
  expect(form.timezoneLocked).toBe(false);
  form.settings.localization.timezone = "UTC";
  const saved = await storeApi.updateStoreSettings(form.settings, form.revision);
  expenses.push({ ...expenses[0], storeId: "fresh", reversedAt: new Date().toISOString() });
  expect(await storeApi.getStoreSettings()).toMatchObject({ currencyLocked: true, timezoneLocked: true });
  saved.settings.localization.timezone = "Asia/Hebron";
  expect(() => storeApi.updateStoreSettings(saved.settings, saved.revision)).toThrow("settings.localization.timezone");
  expect(() => storeApi.updateStore({ settings: saved.settings })).toThrow("settings.localization.timezone");
  expect((await storeApi.getStoreSettings()).settings.localization.timezone).toBe("UTC");
});

it("protects only the demo refund settings required by an active branch reservation", async () => {
  const cashierId = "u_ak_owner";
  localStorage.setItem(SESSION_KEYS.user, cashierId);
  const { storeApi } = await import("@/services/api/store");
  const { ordersApi } = await import("@/services/api/orders");
  const { cashSessionsApi } = await import("@/services/api/cashSessions");
  const { orders, customers } = await import("@/services/api/mockData");
  const session = await cashSessionsApi.open({ openingFloat: 0, openedByUserId: cashierId });
  const sale = { ...orders[0], id: "mixed", cashSessionId: session.id, total: 10, subtotal: 10, customerId: customers[1].id,
    items: [{ ...orders[0].items[0], unitPrice: 10, quantity: 1, lineTotal: 10 }],
    payments: [{ id: "card", method: "card" as const, amount: 6 }, { id: "credit", method: "store_credit" as const, amount: 4 }] };
  orders.unshift(sale);
  const input: CreateRefundInput = { cashierId, cashSessionId: session.id, originalOrderId: sale.id,
    lines: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "restock" }],
    mode: "refund", reasonCode: "changed_mind", refundMethod: "original", expectedRegisterId: null };
  const form = await storeApi.getStoreSettings();
  const body = { ...input, quoteId: (await ordersApi.quoteRefund(input)).quoteId };
  await ordersApi.reserveCardReturn(sale.id, "refund", body, "credit");
  expect((await storeApi.getStoreSettings()).paymentLocks).toMatchObject({ storeCreditEnabled: true, cashEnabled: false });
  form.settings.payments.storeCreditEnabled = false;
  expect(() => storeApi.updateStoreSettings(form.settings, form.revision)).toThrow("settings.payments.storeCreditEnabled");
  expect(() => storeApi.updateStore({ settings: form.settings })).toThrow("settings.payments.storeCreditEnabled");
  localStorage.setItem(SESSION_KEYS.store, "s_ak_market");
  expect((await storeApi.getStoreSettings()).paymentLocks.storeCreditEnabled).toBe(false);
  localStorage.setItem(SESSION_KEYS.store, "store_1");
  const post = { ...body, idempotencyKey: "credit", terminalConfirmed: true };
  const refund = await ordersApi.refund(post);
  expect((await ordersApi.refund(post)).id).toBe(refund.id);
  expect((await storeApi.updateStoreSettings(form.settings, form.revision)).paymentLocks.storeCreditEnabled).toBe(false);
  orders.unshift({ ...sale, id: "another", status: "completed", refundedAmount: 0 });
  expect(() => ordersApi.quoteRefund({ ...input, originalOrderId: "another" })).toThrow();
});
