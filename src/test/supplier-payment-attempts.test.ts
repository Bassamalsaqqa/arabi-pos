import { afterEach, expect, it, vi } from "vitest";
import { remoteSupplierBillsApi as bills } from "@/services/api/supplierBills.remote";
import { documentScope } from "@/services/preferences";
import * as http from "@/services/http";
import type { SupplierBillPaymentInput } from "@/types";

const path = "supplier-bills/test-bill/payments";
const slot = `pos.unconfirmed.${documentScope()}.${path}`;
const payment = { amount: 10, method: "card" as const };

afterEach(() => {
  localStorage.removeItem(slot);
  vi.restoreAllMocks();
});

const savedBodies: SupplierBillPaymentInput[] = [payment, { ...payment, expectedRemainingAmount: 30.25 }];
it.each(savedBodies)("replays the original supplier payment body and key for %j", async body => {
  const key = "saved-payment";
  localStorage.setItem(slot, JSON.stringify({ key, body }));
  const send = vi.spyOn(http, "apiRequest").mockResolvedValue({
    id: "test-bill", payments: [{ ...payment, billId: "test-bill" }],
  });
  await bills.pay("test-bill", { ...payment, expectedRemainingAmount: 20.25 }, key);
  expect(send).toHaveBeenCalledWith(path, expect.objectContaining({ body, headers: { "Idempotency-Key": key } }));
  expect(bills.pendingPayment("test-bill")).toBeNull();
});

it("releases a saved attempt on a definitive stale-balance rejection", async () => {
  const body = { ...payment, expectedRemainingAmount: 30.25 };
  const key = "stale-payment";
  localStorage.setItem(slot, JSON.stringify({ key, body }));
  const stale = new http.ApiError(422, "validation_failed", "Changed", { amount: ["Balance changed"] });
  vi.spyOn(http, "apiRequest").mockRejectedValue(stale);
  await expect(bills.pay("test-bill", body, key)).rejects.toBe(stale);
  expect(bills.pendingPayment("test-bill")).toBeNull();
});

it.each([null, "30", -1, 30.001])("blocks a malformed saved balance of %j", expectedRemainingAmount => {
  localStorage.setItem(slot, JSON.stringify({ key: "saved-payment", body: { ...payment, expectedRemainingAmount } }));
  expect(bills.pendingPayment("test-bill")).toBe("unavailable");
});
