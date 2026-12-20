import { describe, expect, it } from "vitest";
import { fitsReturnQuantity, moneyText, readMoney, readQuantity } from "@/utils/numbers";
import { canCompleteCart, cartTotal, cashChangeDue, lineTotal } from "@/features/pos/utils/cart";
import type { CartLine, PosCartSnapshot } from "@/features/pos/types";

const item = (price: number, quantity = 1, percent = 0): CartLine => ({
  key: "water", product: { id: "p", storeId: "s", name: "Water", categoryId: "c", active: true, price, modifierGroupIds: [] },
  quantity, modifiers: [],
  discount: percent ? { type: "percentage", value: percent, reasonCode: "promotion" } : undefined,
});
const sale: PosCartSnapshot = { lines: [item(.1, 3)], cashReceived: .3, changeDue: 0, payments: [], paymentMethod: "cash" };

describe("Localized amount drafts", () => {
  it.each(["1.05", "١٫٠٥", "۱٫۰۵"])("preserves every keystroke in %s", (typed) => {
    let draft = "";
    expect([...typed].map(key => (draft = moneyText(draft + key)))).toEqual(["1", "1.", "1.0", "1.05"]);
    expect(readMoney(draft)).toBe(1.05);
  });
  it("rejects incomplete, grouped and over-precise amounts without changing their value", () => {
    for (const value of ["", " ", ".", "0.001", "1.002", "1.2.9", "-1", "1e4", "+9", "٢٬٠", "١,٠", "10000000000"]) expect(readMoney(value)).toBeNull();
    for (const zero of ["0", "٠٫٠٠", "0.", "۰.۰۰", ".00"]) expect(readMoney(zero)).toBe(0);
    expect(readMoney("-0.05", true)).toBe(-.05);
    expect(readQuantity("٠٫١٢٥")).toBe(.125);
    expect(readQuantity("1.1234")).toBeNull();
    const amounts = Array.from({ length: 10001 }, (_, i) => i / 100);
    expect(amounts.map(amount => readMoney(amount.toFixed(2)))).toEqual(amounts);
  });
});

describe("Reconciled tender", () => {
  it("uses half-up per line with modifiers, before order discounts", () => {
    expect(cartTotal(sale.lines)).toBe(.3);
    expect(canCompleteCart(sale, true)).toBe(true);
    expect(cartTotal([item(.05, 1, 10), item(.05, 1, 10), item(.05, 1, 10)])).toBe(.12);
    expect(cartTotal([item(.3)], { type: "fixed", value: .2, reasonCode: "promotion" })).toBe(.1);
    expect(cashChangeDue(.1, .3)).toBe(.2);
    expect(lineTotal({ ...item(.1, .25), modifiers: [{ groupId: "g", optionId: "o", name: "Ice", priceDelta: .2 }] })).toBe(.08);
    const actual: number[] = [], expected: number[] = [];
    for (let i = 1; i <= 5000; i++) {
      const cents = 1 + (i * 131 % 4999), units = 1 + (i * 17 % 37), pct = i * 7 % 91;
      const gross = cents * units, discount = Math.floor((gross * pct + 50) / 100);
      actual.push(cartTotal([item(cents / 100, units, pct)]));
      expected.push((gross - discount) / 100);
    }
    expect(actual).toEqual(expected);
  });
  it("does not round a fractional legacy receipt into a whole piece", () => {
    expect(fitsReturnQuantity(.125, { quantity: .375 })).toBe(true);
    expect(fitsReturnQuantity(.125, { quantity: 1 })).toBe(false);
    expect(fitsReturnQuantity(.125, { quantity: 1, unit: "kg" })).toBe(true);
    expect(fitsReturnQuantity(.125, { quantity: .375, unit: "box" })).toBe(false);
    expect(fitsReturnQuantity(.0001, { quantity: .375 })).toBe(false);
  });
  it("requires exact split settlement and a single customer", () => {
    expect(canCompleteCart({ ...sale, payments: [{ method: "cash", amount: .15 }, { method: "card", amount: .15 }] }, true)).toBe(true);
    expect(canCompleteCart({ ...sale, payments: [{ method: "cash", amount: .31 }] }, true)).toBe(false);
    expect(canCompleteCart({ ...sale, lines: [item(0)] }, true)).toBe(false);
    expect(canCompleteCart(sale, false)).toBe(false);
    expect(canCompleteCart({ ...sale, customerId: "a", payments: [{method:"debt", customerId: "b", amount: .3}] }, true)).toBe(false);
    expect(canCompleteCart({ ...sale, cashReceived: .301 }, true)).toBe(false);
    expect(canCompleteCart({ ...sale, lines: [item(1, .0001)] }, true)).toBe(false);
  });
});
