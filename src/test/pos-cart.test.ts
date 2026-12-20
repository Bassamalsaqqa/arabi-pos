import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { ORDER_STATUSES, type OrderStatus, type Product } from "@/types";
import type { CartLine, PosCartSnapshot } from "@/features/pos/types";
import { canCompleteCart, cartDiscount, cartTotal, cashChangeDue, cashRemaining, cashTenderOptions, lineDiscountAmount } from "@/features/pos/utils/cart";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { ordersApi, type CreateOrderInput } from "@/services/api/orders";
import { customerDebts, customers, customerStoreCreditMovements, expenses, orders, products } from "@/services/api/mockData";
import { customerDebtsApi } from "@/services/api/customerDebts";
import { expensesApi } from "@/services/api/expenses";
import { isEditableShortcutTarget } from "@/features/pos/hooks/usePosShortcuts";

const product: Product = {
  id: "p_test",
  storeId: "store_1",
  categoryId: "c_test",
  name: "Test product",
  price: 25,
  active: true,
  modifierGroupIds: [],
};

beforeAll(() => { products.push(product); });
afterAll(() => { products.splice(products.indexOf(product), 1); });

const line: CartLine = {
  key: "p_test::",
  product,
  quantity: 2,
  modifiers: [],
};

function snapshot(patch: Partial<PosCartSnapshot>): PosCartSnapshot {
  return {
    lines: [line],
    orderDiscount: undefined,
    paymentMethod: "cash",
    cashReceived: 0,
    changeDue: 0,
    payments: [],
    ...patch,
  };
}

describe("POS cash tender helpers", () => {
  it("calculates change due for overpayment", () => {
    expect(cashChangeDue(50, 70)).toBe(20);
  });

  it("does not return negative change", () => {
    expect(cashChangeDue(50, 40)).toBe(0);
  });

  it("calculates remaining cash tender", () => {
    expect(cashRemaining(50, 40)).toBe(10);
  });

  it("does not return negative remaining cash tender", () => {
    expect(cashRemaining(50, 70)).toBe(0);
  });

  it("offers exact total plus ILS notes that cover the balance", () => {
    expect(cashTenderOptions(43)).toEqual([43, 50, 100, 200]);
  });

  it("dedupes when the total exactly matches a standard ILS note", () => {
    expect(cashTenderOptions(50)).toEqual([50, 100, 200]);
  });

  it("returns no quick tender options for an empty total", () => {
    expect(cashTenderOptions(0)).toEqual([]);
  });
});

describe("Receipt reliability contracts", () => {
  it("records only valid mock reprint requests", async () => {
    const order = (await ordersApi.list({ limit: 1 }))[0];
    await expect(ordersApi.recordReprint(order.id, { reasonCode: "customer_request", copies: 1 }))
      .resolves.toEqual({ recorded: true });
    expect(() => ordersApi.recordReprint(order.id, { reasonCode: "other", copies: 1 })).toThrow(/note/i);
    expect(() => ordersApi.recordReprint(order.id, { reasonCode: "duplicate", copies: 4 })).toThrow(/copies/i);
  });

  it("does not let global POS shortcuts hijack editable controls", () => {
    expect(isEditableShortcutTarget(document.createElement("input"))).toBe(true);
    expect(isEditableShortcutTarget(document.createElement("textarea"))).toBe(true);
    expect(isEditableShortcutTarget(document.createElement("button"))).toBe(false);
  });
});

describe("controlled discount helpers", () => {
  it("applies a line percentage before an order fixed discount", () => {
    const discountedLine: CartLine = {
      ...line,
      discount: { type: "percentage", value: 10, reasonCode: "damaged" },
    };
    const orderDiscount = { type: "fixed", value: 5, reasonCode: "promotion" } as const;

    expect(lineDiscountAmount(discountedLine)).toBe(5);
    expect(cartDiscount([discountedLine], orderDiscount)).toBe(10);
    expect(cartTotal([discountedLine], orderDiscount)).toBe(40);
  });

  it("caps fixed discounts at their eligible amount", () => {
    expect(cartTotal([line], { type: "fixed", value: 999, reasonCode: "complaint" })).toBe(0);
  });
});

describe("POS order contract", () => {
  it("preserves a caller-owned checkout idempotency key", () => {
    const input = buildPosOrderInput(snapshot({ cashReceived: 50 }), "u_cashier", "cs_open_1", "checkout-key-1");

    expect(input.idempotencyKey).toBe("checkout-key-1");
  });

  it("includes the active cash session id on completed order payloads", () => {
    const input = buildPosOrderInput(snapshot({ cashReceived: 50 }), "u_cashier", "cs_open_1");

    expect(input.cashSessionId).toBe("cs_open_1");
  });

  it("mock API preserves the payload cash session id on created orders", async () => {
    const input = buildPosOrderInput(snapshot({ cashReceived: 50 }), "u_cashier", "cs_contract_test");
    const order = await ordersApi.create(input);

    try {
      expect(order.status).toBe("completed");
      expect(order.cashSessionId).toBe("cs_contract_test");
      expect(order.receiptNumber).toMatch(/^R-\d{6}$/);
    } finally {
      const createdIndex = orders.findIndex((item) => item.id === order.id);
      if (createdIndex >= 0) orders.splice(createdIndex, 1);
    }
  });

  it("includes tendered and change amounts for cash payments", () => {
    const input = buildPosOrderInput(snapshot({ cashReceived: 70, changeDue: 20 }), "u_cashier", "cs_open_1");

    expect(input.payments[0]).toMatchObject({
      method: "cash",
      amount: 50,
      tenderedAmount: 70,
      changeAmount: 20,
    });
  });

  it("does not include tendered or change amounts for card payments", () => {
    const input = buildPosOrderInput(snapshot({ paymentMethod: "card", cashReceived: 70, changeDue: 20 }), "u_cashier", "cs_open_1");

    expect(input.payments[0].method).toBe("card");
    expect("tenderedAmount" in input.payments[0]).toBe(false);
    expect("changeAmount" in input.payments[0]).toBe(false);
  });

  it("includes customerId for debt payments", () => {
    const input = buildPosOrderInput(snapshot({ paymentMethod: "debt", customerId: "cu_1" }), "u_cashier", "cs_open_1");

    expect(input.customerId).toBe("cu_1");
    expect(input.payments[0]).toMatchObject({
      method: "debt",
      amount: 50,
      customerId: "cu_1",
    });
  });

  it("snapshots item names, prices, modifiers, and line totals", () => {
    const input = buildPosOrderInput(snapshot({
      lines: [{
        ...line,
        modifiers: [{ groupId: "mg_1", optionId: "mo_1", name: "Large", priceDelta: 5 }],
      }],
    }), "u_cashier", "cs_open_1");

    expect(input.items[0]).toMatchObject({
      productId: "p_test",
      name: "Test product",
      unitPrice: 25,
      quantity: 2,
      modifiers: [{ name: "Large", priceDelta: 5 }],
      lineTotal: 60,
    });
  });

  it("preserves controlled line and order discount inputs", () => {
    const orderDiscount = { type: "percentage", value: 5, reasonCode: "loyalty" } as const;
    const input = buildPosOrderInput(snapshot({
      orderDiscount,
      lines: [{ ...line, discount: { type: "fixed", value: 2, reasonCode: "damaged" } }],
      paymentMethod: "card",
    }), "u_cashier", "cs_open_1");

    expect(input.orderDiscount).toEqual(orderDiscount);
    expect(input.items[0].discount).toEqual({ type: "fixed", value: 2, reasonCode: "damaged" });
    expect(input.payments[0].amount).toBe(45.6);
  });

  it("accepts the hardened order statuses", () => {
    const statuses: OrderStatus[] = ["held", "completed", "voided", "refunded", "partially_refunded"];

    expect(ORDER_STATUSES).toEqual(statuses);
  });

  it("mock API rejects completed order creation without a cash session id", () => {
    const input = buildPosOrderInput(snapshot({ cashReceived: 50 }), "u_cashier", "cs_open_1");

    expect(() => ordersApi.create({ ...input, cashSessionId: undefined } as unknown as CreateOrderInput)).toThrow(
      "cashSessionId is required to create a completed POS order",
    );
  });

  it("mock API rejects credit limit overages before writing order or debt state", () => {
    const customer = {
      id: "cu_credit_contract",
      storeId: "store_1",
      name: "Credit contract",
      totalDebt: 0,
      storeCreditBalance: 0,
      creditLimit: 10,
      paymentTermsDays: 7,
      active: true,
    };
    customers.push(customer);
    const orderCount = orders.length;
    const movementCount = customerDebts.length;
    const input = buildPosOrderInput(snapshot({
      paymentMethod: "debt",
      customerId: customer.id,
    }), "u_cashier", "cs_open_1");

    try {
      expect(() => ordersApi.create(input)).toThrow("This sale exceeds the customer credit limit.");
      expect(orders).toHaveLength(orderCount);
      expect(customerDebts).toHaveLength(movementCount);
      expect(customer.totalDebt).toBe(0);
    } finally {
      customers.splice(customers.findIndex((row) => row.id === customer.id), 1);
    }
  });
});

describe("Expense contract", () => {
  it("allows non-cash expenses without a cash session id", async () => {
    const expense = await expensesApi.create({
      category: "Contract test",
      amount: 10,
      paymentMethod: "card",
      reference: "REF-1",
      createdByUserId: "u_test",
    });

    try {
      expect(expense.paymentMethod).toBe("card");
      expect(expense.cashSessionId).toBeUndefined();
    } finally {
      const createdIndex = expenses.findIndex((item) => item.id === expense.id);
      if (createdIndex >= 0) expenses.splice(createdIndex, 1);
    }
  });

  it("rejects cash expenses without a cash session id", () => {
    expect(() => expensesApi.create({
      category: "Contract test",
      amount: 10,
      paymentMethod: "cash",
      createdByUserId: "u_test",
    })).toThrow("cashSessionId is required for cash expenses");
  });
});

describe("POS completion rules", () => {
  it("blocks cash sales when received cash is less than total", () => {
    expect(canCompleteCart(snapshot({ cashReceived: 49 }), true)).toBe(false);
  });

  it("allows cash sales when received cash covers total", () => {
    expect(canCompleteCart(snapshot({ cashReceived: 50 }), true)).toBe(true);
  });

  it("keeps card completion unchanged", () => {
    expect(canCompleteCart(snapshot({ paymentMethod: "card", cashReceived: 0 }), true)).toBe(true);
  });

  it("keeps debt customer requirement unchanged", () => {
    expect(canCompleteCart(snapshot({ paymentMethod: "debt", customerId: undefined }), true)).toBe(false);
    expect(canCompleteCart(snapshot({ paymentMethod: "debt", customerId: "cu_1" }), true)).toBe(true);
  });

  it("requires a customer for store credit", () => {
    expect(canCompleteCart(snapshot({ paymentMethod: "store_credit", customerId: undefined }), true)).toBe(false);
    expect(canCompleteCart(snapshot({ paymentMethod: "store_credit", customerId: "cu_1" }), true)).toBe(true);
  });
});

describe("Store credit mock contract", () => {
  it("posts fractional split amounts once per account and freezes a masked customer label", async () => {
    const buyer = { id: "cu_same_name", storeId: "store_1", name: "آية", phone: "٠٥٩ ١٢٣ ٤٥٦٧", active: true,
      totalDebt: .1, creditLimit: .4, storeCreditBalance: .3, paymentTermsDays: 7 };
    customers.push(buyer);
    customerDebts.unshift({ id: "prior", type: "charge", amount: .1, customerId: buyer.id, customerName: buyer.name,
      storeId: buyer.storeId, createdAt: "2026-02-01", source: "opening" });
    const input = buildPosOrderInput(snapshot({ customerId: buyer.id, payments: [
      { method: "debt", customerId: buyer.id, amount: .1 }, { method: "debt", customerId: buyer.id, amount: .2 },
      { method: "store_credit", customerId: buyer.id, amount: .2 },
      { method: "store_credit", customerId: buyer.id, amount: .1 },
    ], cashReceived: 49.40 }), "u_cashier", "cs_open_1");
    try {
      const sale = await ordersApi.create(input);
      expect(sale.customerLabel).toMatchObject({ name: buyer.name, phoneEnding: "4567" });
      expect(JSON.stringify(sale)).not.toContain(buyer.phone);
      expect(customerDebts.filter(row => row.orderId === sale.id)).toMatchObject([{ amount: .3, balanceAfter: .4 }]);
      expect(customerStoreCreditMovements.filter(row => row.orderId === sale.id)).toMatchObject([{ amount: .3, balanceAfter: 0 }]);
      await ordersApi.voidCompleted({ orderId: sale.id, reason: "Wrong till" });
      expect(buyer).toMatchObject({ totalDebt: .1, storeCreditBalance: .3 });
      expect(customerDebts.filter(row => row.orderId === sale.id && row.type === "payment")).toMatchObject([{ amount: .3 }]);
    } finally {
      customers.splice(customers.indexOf(buyer), 1);
      for (const rows of [orders, customerDebts, customerStoreCreditMovements]) {
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].customerId === buyer.id) rows.splice(i, 1);
      }
    }
  });

  it("does not take a collected sale back out of a different open debt", async () => {
    const buyer = { id: "cu_collected", storeId: "store_1", name: "آية", active: true, totalDebt: 0,
      storeCreditBalance: 0, paymentTermsDays: 7 };
    customers.push(buyer);
    const input = buildPosOrderInput(snapshot({ customerId: buyer.id, paymentMethod: "debt" }), "u_cashier", "cs_open_1");
    try {
      const sale = await ordersApi.create(input);
      await customerDebtsApi.recordPayment(buyer.id, { amount: 50, method: "transfer" });
      await ordersApi.create(input);
      const refund = { cashierId: input.cashierId, cashSessionId: input.cashSessionId, originalOrderId: sale.id,
        lines: [{ orderItemId: sale.items[0].id, quantity: 2, disposition: "restock" }],
        refundMethod: "original", mode: "refund", reasonCode: "changed_mind" } as const;
      expect(() => ordersApi.voidCompleted({ orderId: sale.id, reason: "Wrong sale" })).toThrow(/collected/i);
      expect(() => ordersApi.quoteRefund({ ...refund, lines: [...refund.lines] })).toThrow(/collected/i);
      const corrected = { ...refund, lines: [...refund.lines], refundMethod: "store_credit" as const, reason: "Requested by buyer" };
      const quote = await ordersApi.quoteRefund(corrected);
      expect(quote.payments).toEqual([{ method: "store_credit", amountCents: 5000 }]);
      const result = await ordersApi.refund({ ...corrected, quoteId: quote.quoteId });
      expect(result.customerLabel?.name).toBe(buyer.name);
      expect(buyer).toMatchObject({ totalDebt: 50, storeCreditBalance: 50 });
    } finally {
      customers.splice(customers.indexOf(buyer), 1);
      for (const rows of [orders, customerDebts, customerStoreCreditMovements]) {
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].customerId === buyer.id) rows.splice(i, 1);
      }
    }
  });
  it("redeems and restores customer credit with immutable movements", async () => {
    const customer = customers.find((row) => row.id === "cu_ak_2")!;
    const originalBalance = customer.storeCreditBalance;
    const order = await ordersApi.create({
      idempotencyKey: `credit-${Date.now()}`,
      cashierId: "u_2",
      cashSessionId: "cs_open_1",
      customerId: customer.id,
      items: [{ productId: "p_ak_1", name: "Coffee", unitPrice: 8, quantity: 1,
        modifiers: [{ groupId: "mg_ak_size", optionId: "mo_ak_s1", name: "صغير", priceDelta: 0 }] }],
      payments: [{ method: "store_credit", amount: 8, customerId: customer.id }],
    });

    try {
      expect(customer.storeCreditBalance).toBe(originalBalance - 8);
      expect(customerStoreCreditMovements.find((row) => row.orderId === order.id && row.type === "redeem")?.balanceAfter).toBe(originalBalance - 8);
      await ordersApi.voidCompleted({ orderId: order.id, reason: "Correction" });
      expect(customer.storeCreditBalance).toBe(originalBalance);
      expect(customerStoreCreditMovements.some((row) => row.orderId === order.id && row.type === "restore")).toBe(true);
    } finally {
      customer.storeCreditBalance = originalBalance;
      for (let index = orders.length - 1; index >= 0; index -= 1) if (orders[index].id === order.id) orders.splice(index, 1);
      for (let index = customerStoreCreditMovements.length - 1; index >= 0; index -= 1) {
        if (customerStoreCreditMovements[index].orderId === order.id) customerStoreCreditMovements.splice(index, 1);
      }
    }
  });
});

describe("Refund tracks per original order item id", () => {
  it("refunds same product on different lines independently", async () => {
    // Seed an order directly into the mock store with two lines for the same product.
    const orderId = `o_test_${Date.now()}`;
    const lineA = { id: "oi_A", productId: "p_1", name: "قهوة سادة", unitPrice: 8, quantity: 2, modifiers: [], lineTotal: 16 };
    const lineB = { id: "oi_B", productId: "p_1", name: "قهوة سادة", unitPrice: 8, quantity: 3, modifiers: [{ groupId: "mg_1", optionId: "mo_2", name: "وسط", priceDelta: 3 }], lineTotal: 33 };
    orders.unshift({
      id: orderId, storeId: "store_1", receiptNumber: "R-999998", cashSessionId: "cs_open_1",
      cashierId: "u_2", items: [lineA, lineB], subtotal: 49, discount: 0, total: 49,
      payments: [{ id: "pay_t", method: "cash", amount: 49 }],
      status: "completed", createdAt: new Date().toISOString(), refundedAmount: 0,
    });

    try {
      // Refund all of A, none of B.
      await ordersApi.refund({
        originalOrderId: orderId, cashierId: "u_2", cashSessionId: "cs_open_1",
        lines: [{ orderItemId: "oi_A", quantity: 2, disposition: "restock" }], refundMethod: "cash",
        reasonCode: "changed_mind", mode: "refund",
      });
      const map1 = await ordersApi.refundedByItem(orderId);
      expect(map1.oi_A).toBe(2);
      expect(map1.oi_B ?? 0).toBe(0);
      const original1 = (await ordersApi.list()).find((o) => o.id === orderId)!;
      expect(original1.status).toBe("partially_refunded");

      // Now refund all of B.
      await ordersApi.refund({
        originalOrderId: orderId, cashierId: "u_2", cashSessionId: "cs_open_1",
        lines: [{ orderItemId: "oi_B", quantity: 3, disposition: "restock" }], refundMethod: "cash",
        reasonCode: "changed_mind", mode: "refund",
      });
      const map2 = await ordersApi.refundedByItem(orderId);
      expect(map2.oi_A).toBe(2);
      expect(map2.oi_B).toBe(3);
      const original2 = (await ordersApi.list()).find((o) => o.id === orderId)!;
      expect(original2.status).toBe("refunded");

      // Cannot over-refund a line.
      expect(() => ordersApi.refund({
        originalOrderId: orderId, cashierId: "u_2", cashSessionId: "cs_open_1",
        lines: [{ orderItemId: "oi_A", quantity: 1, disposition: "restock" }], refundMethod: "cash",
        reasonCode: "changed_mind", mode: "refund",
      })).toThrow("nothing to refund");
    } finally {
      // Cleanup: remove test order and any refunds of it.
      for (let i = orders.length - 1; i >= 0; i--) {
        if (orders[i].id === orderId || orders[i].refundOfOrderId === orderId) orders.splice(i, 1);
      }
    }
  });
});
