import { selectedOptions } from "./modifiers";
import { scanStillMatches } from "./stock.mock";
import { fitsUnit } from "@/utils/numbers";
import type { DiscountInput, HeldOrder, OrderItem, PageResult, PaymentMethod, Register } from "@/types";
import { heldOrders, products } from "./mockData";
import { cents, discountAmount, extendedPrice } from "@/features/pos/utils/cart";
import { getCurrentUser, getCurrentStoreId, getCurrentUserId, ok, uid } from "./_utils";

export interface ReleaseClaimInput {
  claimId: string;
  claimKey?: string;
  reason?: string;
  expectedRegisterId: string | null;
  confirmedUnpaid: true;
}

export interface CreateHeldOrderInput {
  expectedRegisterId?: string | null;
  approvalToken?: string;
  idempotencyKey: string;
  items: Array<{
    productId: string;
    expectedUnitPrice?: number;
    expectedUnit?: string;
    scannedCodes?: string[];
    chosenCodes?: string[];
    quantity: number;
    modifiers: Array<{ groupId: string; optionId: string; expectedDelta?: number }>;
    discount?: DiscountInput;
  }>;
  orderDiscount?: DiscountInput;
  paymentMethod: PaymentMethod;
  customerId?: string;
  note?: string;
}

function clone(order: HeldOrder): HeldOrder {
  return {
    ...order,
    items: order.items.map((item) => ({
      ...item,
      modifiers: item.modifiers.map((modifier) => ({ ...modifier })),
    })),
  };
}

const heldKeys = new Map<string, { id: string; payload: string }>();

export function heldByKey(key: string) {
  const prior = heldKeys.get(getCurrentStoreId() + "/" + key);
  return prior && heldOrders.find(h => h.storeId === getCurrentStoreId() && h.id === prior.id);
}

const claims = new Map<string, { id: string; user: string | null; register: string | null }>();

function activeOrder(id: string) {
  const order = heldOrders.find(order => order.storeId === getCurrentStoreId() && order.id === id && order.status === "active");
  if (!order) throw new Error("This held order is no longer available");
  return order;
}

export function verifyHeldClaim(order: HeldOrder, key: string | undefined, register: string | null) {
  const claim = key && claims.get(key);
  if (!claim || order.claim?.id !== claim.id || claim.user !== getCurrentUserId() || claim.register !== register) {
    throw new Error("This ticket is already in use");
  }
}

export function assignHeldClaim(id: string, key: string | undefined, register: Register) {
  const order = activeOrder(id);
  const claim = key && claims.get(key);
  if (!claim) throw new Error("Select the original claim");
  verifyHeldClaim(order, key, claim.register === register.id ? register.id : null);
  claim.register = register.id;
  order.claim!.register = register.name;
}

export const heldOrdersApi = {
  page: (cursor?: string): Promise<PageResult<HeldOrder>> => {
    const active = heldOrders.filter(o => o.storeId === getCurrentStoreId() && o.status === "active");
    const start = cursor ? active.findIndex(o => o.id === cursor) + 1 : 0;
    const rows = active.slice(start, start + 25).map(clone);
    return ok({ rows, nextCursor: active.length > start + 25 ? rows[24].id : null });
  },
  claim: (id: string, key: string, register: string | null) => {
    const order = activeOrder(id);
    if (order.claim || claims.has(key)) verifyHeldClaim(order, key, register);
    else {
      order.claim = { id: uid("claim"), operator: getCurrentUser()?.name ?? "", claimedAt: new Date().toISOString() };
      claims.set(key, { id: order.claim.id, user: getCurrentUserId(), register });
    }
    return ok(clone(order));
  },
  release: (id: string, input: ReleaseClaimInput) => {
    const order = activeOrder(id);
    if (!input.confirmedUnpaid || input.claimId !== order.claim?.id) throw new Error("Verify the ticket");
    if (input.claimKey) verifyHeldClaim(order, input.claimKey, input.expectedRegisterId);
    else if (!input.reason?.trim() || !["owner", "manager"].includes(getCurrentUser()?.role ?? "")) throw new Error("Approval required");
    order.claim = null;
    return ok(clone(order));
  },
  count: () => ok(heldOrders.filter(order => order.storeId === getCurrentStoreId() && order.status === "active").length),
  list: () => ok(heldOrders.filter((order) =>
    order.storeId === getCurrentStoreId() && order.status === "active",
  ).map(clone)),

  create: (input: CreateHeldOrderInput) => {
    const key = getCurrentStoreId() + "/" + input.idempotencyKey;
    const payload = JSON.stringify({ ...input, approvalToken: undefined });
    const prior = heldKeys.get(key);
    if (prior) {
      const held = heldOrders.find(h => h.storeId === getCurrentStoreId() && h.id === prior.id);
      if (!held || held.heldByUserId !== getCurrentUserId() || prior.payload !== payload) throw new Error("This key is in use");
      return ok(clone(held));
    }
    const items: OrderItem[] = input.items.map((line) => {
      const product = products.find((candidate) =>
        candidate.id === line.productId &&
        candidate.storeId === getCurrentStoreId() &&
        candidate.active,
      );
      if (!product || product.soldOut || (line.expectedUnitPrice != null && product.price !== line.expectedUnitPrice)) throw new Error("Product is unavailable");
      if (!scanStillMatches(product, line.scannedCodes, line.chosenCodes) || (line.expectedUnit && product.unit !== line.expectedUnit)) throw new Error("Scan again");
      if (line.quantity <= 0 || !fitsUnit(line.quantity, product.unit)) throw new Error("Check quantity");
      const modifiers = selectedOptions(product, line.modifiers);
      const lineTotal = extendedPrice(modifiers.reduce((sum, m) => sum + cents(m.priceDelta), cents(product.price)) / 100, line.quantity);
      const lineDiscount = discountAmount(lineTotal, line.discount);
      return {
        id: uid("hoi"),
        productId: product.id, chosenCodes: line.chosenCodes, scannedCodes: line.scannedCodes,
        name: product.name, nameAr: product.nameAr, unit: product.unit, sku: product.sku, barcode: product.barcode,
        unitPrice: product.price,
        quantity: line.quantity,
        modifiers,
        lineTotal,
        lineDiscount,
        discount: line.discount,
      };
    });
    const subtotal = items.reduce((sum, item) => sum + cents(item.lineTotal), 0) / 100;
    const lines = items.reduce((sum, item) => sum + cents(item.lineDiscount ?? 0), 0);
    const discount = (lines + cents(discountAmount((cents(subtotal) - lines) / 100, input.orderDiscount))) / 100;
    const order: HeldOrder = {
      id: uid("ho"),
      storeId: getCurrentStoreId(),
      ticketLabel: `H-${String(heldOrders.length + 1).padStart(6, "0")}`,
      heldByUserId: getCurrentUserId() ?? "",
      customerId: input.customerId,
      paymentMethod: input.paymentMethod,
      items,
      subtotal,
      discount,
      orderDiscount: input.orderDiscount,
      total: (cents(subtotal) - cents(discount)) / 100,
      status: "active",
      note: input.note,
      heldAt: new Date().toISOString(),
    };
    heldKeys.set(key, { id: order.id, payload });
    heldOrders.unshift(order);
    return ok(clone(order));
  },

  getById: (id: string) => ok(clone(activeOrder(id))),

  cancel: (id: string) => {
    const order = activeOrder(id);
    if (order.claim) throw new Error("This ticket is already in use");
    order.status = "cancelled";
    order.cancelledAt = new Date().toISOString();
    return ok(clone(order));
  },
};
