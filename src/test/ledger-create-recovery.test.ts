import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { remoteExpensesApi as expenses } from "@/services/api/expenses.remote";
import { remoteSupplierBillsApi as bills } from "@/services/api/supplierBills.remote";
import * as http from "@/services/http";
import { documentScope, setPreferenceScope } from "@/services/preferences";
import type { AuthSession } from "@/types";

const scope = (store = "shop", user = "owner", register = "till") => setPreferenceScope({
  tenant: { id: "tenant" }, selectedStore: { id: store }, user: { id: user }, register: { id: register },
} as AuthSession);
const expense = { category: "Electricity", amount: 7, paymentMethod: "cash" as const, reference: "E-7",
  cashSessionId: "morning", createdByUserId: "owner" };
const bill = { supplierId: "s", supplierName: "S", totalAmount: 40, dueDate: "2027-01-10", note: "delivery" };
const rejection = (field: string) => new http.ApiError(422, "validation_failed", "Rejected", { [field]: ["Changed"] });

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

it("locks a lost expense to its original operator, branch, register and drawer until confirmed", async () => {
  const result = { ...expense, id: "expense", storeId: "shop", note: null };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce({ ...result, cashSessionId: "evening" }).mockResolvedValue(result);
  await expect(expenses.create(expense)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  expect(key).toBeTruthy();
  const edit = { ...expense, note: "meter", cashSessionId: "evening" };
  await expect(expenses.create(edit)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  scope("other");
  expect(expenses.pendingCreate()).toBeNull();
  scope("shop", "manager");
  expect(expenses.pendingCreate()).toBeNull();
  scope("shop", "owner", "other");
  await expect(expenses.create(edit, key)).rejects.toThrow();
  scope();
  await expect(expenses.create(edit, key)).rejects.toThrow();
  expect(expenses.pendingCreate()).toEqual({ key, body: expense });
  await expenses.create(edit, key);
  expect(send).toHaveBeenLastCalledWith("expenses", expect.objectContaining({ body: expense, headers: { "Idempotency-Key": key } }));
  expect(expenses.pendingCreate()).toBeNull();
  await expenses.create(expense);
  expect(new Headers(send.mock.lastCall?.[1]?.headers).get("Idempotency-Key")).not.toBe(key);
});

it("retains uncertain bills on access errors, mismatches and key conflicts, but releases a rejected invoice", async () => {
  const original = { ...bill, invoiceNumber: "19" };
  const result = { ...original, id: "bill", storeId: "shop" };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new http.ApiError(403, "forbidden", "Forbidden"))
    .mockResolvedValueOnce({ ...result, storeId: "other" })
    .mockRejectedValueOnce(rejection("idempotencyKey"))
    .mockRejectedValueOnce(rejection("invoiceNumber"));
  await expect(bills.create(original)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  await expect(bills.create({ ...bill, note: "edited" })).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 3; i++) {
    await expect(bills.create(bill, key)).rejects.toThrow();
    expect(bills.pendingCreate()).toEqual({ key, body: original });
  }
  await expect(bills.create(bill, key)).rejects.toThrow("Rejected");
  expect(send).toHaveBeenLastCalledWith("supplier-bills", expect.objectContaining({ body: original, headers: { "Idempotency-Key": key } }));
  expect(bills.pendingCreate()).toBeNull();
});

it("releases a conclusively rejected old shift, and never overwrites an unreadable reservation", async () => {
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost")).mockRejectedValueOnce(rejection("cashSessionId"));
  await expect(expenses.create(expense)).rejects.toThrow("lost");
  const key = new Headers(send.mock.calls[0][1]?.headers).get("Idempotency-Key")!;
  await expect(expenses.create(expense, key)).rejects.toThrow("Rejected");
  expect(expenses.pendingCreate()).toBeNull();
  localStorage.setItem(`pos.unconfirmed.${documentScope()}.expenses`, JSON.stringify({ key, body: { ...expense, cashSessionId: null } }));
  expect(expenses.pendingCreate()).toBe("unavailable");
  await expect(expenses.create(expense)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});
