import type { CreateOrderInput, CreateRefundInput } from "./api/orders";
import type { CreateHeldOrderInput } from "./api/heldOrders";

// Approval and posting must describe the same operation, with credentials carried separately.
export function orderBody({ idempotencyKey: _key, approvalToken: _grant, cashierId: _cashier, ...body }: CreateOrderInput) {
  return {
    ...body,
    items: body.items.map(({ productId, unitPrice, unit, scannedCodes, chosenCodes, quantity, modifiers, discount }) => ({
      productId, expectedUnitPrice: unitPrice, expectedUnit: unit, scannedCodes, chosenCodes, quantity, discount,
      modifiers: modifiers.map(({ optionId, groupId, priceDelta }) => ({ optionId, groupId, expectedDelta: priceDelta })),
    })),
  };
}

export function refundBody({ idempotencyKey: _key, approvalToken: _grant, cashierId: _cashier, ...body }: CreateRefundInput) {
  return body;
}

export function holdBody({ idempotencyKey: _key, approvalToken: _grant, ...body }: CreateHeldOrderInput) {
  return body;
}
