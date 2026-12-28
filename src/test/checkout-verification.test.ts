import { afterEach, expect, it, vi } from "vitest";
import * as http from "@/services/http";
import { remoteOrdersApi as orders } from "@/services/api/orders.remote";
import { orderBody } from "@/services/approvalOperation";

const command = {
  cashierId: "cashier", cashSessionId: "drawer", idempotencyKey: "browser.sale", expectedRegisterId: null,
  items: [{ productId: "coffee", name: "Coffee", unitPrice: 10, quantity: 1, modifiers: [] }],
  payments: [{ method: "cash" as const, amount: 10, tenderedAmount: 15, changeAmount: 5 }],
  approvalToken: "expired-grant",
};
const result = { data: { id: "receipt" }, stock: [] };
const lookup = () => orders.recoverCheckout(command.idempotencyKey, command.cashSessionId, command);

afterEach(() => { vi.restoreAllMocks(); });

it("verifies an existing receipt with the original order body and key without resending a grant or posting a sale", async () => {
  const request = vi.spyOn(http, "apiRequest").mockResolvedValueOnce(result).mockResolvedValueOnce({ matchedOrderId: "receipt" });
  await expect(lookup()).resolves.toEqual(result);
  expect(request.mock.calls.map(([path]) => path)).toEqual(["orders/checkout-result?cashSessionId=drawer", "orders/checkout-result"]);
  expect(request.mock.calls[1][1]).toEqual({
    method: "POST", auth: "merchant", cache: "no-store", headers: { "Idempotency-Key": command.idempotencyKey }, body: orderBody(command),
  });
  expect(JSON.stringify(request.mock.calls)).not.toContain(command.approvalToken);
});

it("keeps an unsupported, conflicting or unverified recovery pending", async () => {
  const request = vi.spyOn(http, "apiRequest");
  for (const status of [405, 422]) {
    request.mockResolvedValueOnce(result).mockRejectedValueOnce(new http.ApiError(status, "conflict", "Unknown"));
    await expect(lookup()).rejects.toMatchObject({ status });
  }
  for (const unverified of [null, result, { matchedOrderId: "another" }]) {
    request.mockResolvedValueOnce(result).mockResolvedValueOnce(unverified);
    await expect(lookup()).rejects.toThrow("Unverified checkout");
  }
  request.mockResolvedValueOnce({ data: null });
  await expect(lookup()).resolves.toEqual({ data: null });
  expect(request).toHaveBeenCalledTimes(11);
});
