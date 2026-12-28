import { signInCatalogManager } from "./demoCatalog";
import { beforeEach, expect, it } from "vitest";
import { modifiersApi } from "@/services/api/modifiers";
import { heldOrdersApi } from "@/services/api/heldOrders";
import { ordersApi } from "@/services/api/orders";

beforeEach(signInCatalogManager);

it("keeps modifier editing inside the selected branch", async () => {
  expect(await modifiersApi.byIds(["mg_dc_size"])).toHaveLength(0);
  expect(() => modifiersApi.updateGroup("mg_dc_size", { name: "Wrong branch" })).toThrow("Modifier unavailable");
});

it("rejects missing or repriced options before posting a hold or sale", () => {
  const coffee = { productId: "p_ak_1", quantity: 1, modifiers: [] };
  expect(() => heldOrdersApi.create({ idempotencyKey: "missing", paymentMethod: "cash", items: [coffee] })).toThrow();
  expect(() => ordersApi.create({ cashierId: "u", cashSessionId: "s", items: [
    { ...coffee, name: "Coffee", unitPrice: 8, modifiers: [{ optionId: "mo_ak_s3", groupId: "mg_ak_size", name: "Large", priceDelta: 0 }] },
  ], payments: [{ method: "cash", amount: 8 }] })).toThrow();
});
