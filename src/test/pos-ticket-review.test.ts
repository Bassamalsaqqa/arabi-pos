import { describe, expect, it } from "vitest";
import type { CartLine } from "@/features/pos/types";
import { canCompleteCart, cartTotal, invalidDiscount, updateLineQuantity } from "@/features/pos/utils/cart";
import { lineAvailable, reviewLine, reviewModifiers, ticketUnits } from "@/features/pos/utils/catalog";
import type { ModifierGroup, Product } from "@/types";

const product: Product = {
  id: "water", storeId: "shop", categoryId: "drinks", active: true, name: "Water", price: 3, modifierGroupIds: [],
};
const line: CartLine = { key: "held-water", product, quantity: 2, modifiers: [] };
const box: CartLine = { ...line, key: "box", quantity: 1, product: { ...product, id: "box", price: 50 } };
const fixed = { type: "fixed", value: 4, reasonCode: "promotion" } as const;
const mint = { groupId: "extras", optionId: "mint", name: "Mint", priceDelta: 0.25 };
const lime = { ...mint, optionId: "lime", name: "Lime" };
const group: ModifierGroup = {
  id: "extras", storeId: "shop", name: "Extras", selectionType: "multiple", required: true,
  options: [mint, lime].map(({ optionId, ...option }) => ({ ...option, id: optionId })),
};
const current = { ...product, modifierGroupIds: [group.id] };

it("combines measured split rows at the stock boundary and rechecks refreshed stock", () => {
  const tracked = { ...product, unit: "kg" as const, trackStock: true, stockQty: 0.3 };
  const first = { ...line, product: tracked, quantity: 0.1 };
  const second = { ...first, key: "split", quantity: 0.2, discount: fixed };
  const units = ticketUnits([first, second, box]);
  expect(units.get(tracked.id)).toBe(300);
  expect(reviewLine(first, tracked, units)).toBeNull();
  expect(lineAvailable(tracked, units, 0.001)).toBe(false);
  expect(lineAvailable({ ...tracked, stockQty: 0.301 }, units, 0.001)).toBe(true);
  expect(reviewLine(second, { ...tracked, stockQty: 0.299 }, units)).toBe("unavailable");
  expect(reviewLine(first, { ...tracked, stockQty: undefined }, units)).toBe("unavailable");
});

describe("discount review before taking payment", () => {
  it("checks the saved amount even when the preview caps it and the ticket stays positive", () => {
    const original = [{ ...line, discount: fixed }, box];
    expect(invalidDiscount(original)).toBeUndefined();
    const reduced = updateLineQuantity(original, line.key, -1);
    expect(cartTotal(reduced)).toBe(50);
    expect(invalidDiscount(reduced)?.line).toBe(reduced[0]);
    expect(reduced[0].discount).toEqual(fixed);
    expect(canCompleteCart({ lines: reduced, paymentMethod: "cash", cashReceived: 50, changeDue: 0, payments: [] }, true)).toBe(false);
    expect(invalidDiscount(updateLineQuantity(reduced, line.key, 1))).toBeUndefined();
    expect(invalidDiscount([box])).toBeUndefined();
  });

  it("uses extended line cents including extras and the post-line base for a ticket discount", () => {
    const measured = { ...line, product: { ...current, unit: "kg" as const }, quantity: 0.5, modifiers: [mint] };
    const free = { ...measured, discount: { ...fixed, value: 1.63 } };
    expect(invalidDiscount([free, box], { ...fixed, value: 50 })).toBeUndefined();
    const excessive = { ...fixed, value: 50.01 };
    expect(invalidDiscount([free, box], excessive)).toEqual({ line: undefined, discount: excessive });
    expect(invalidDiscount([{ ...free, discount: { ...fixed, value: 1.64 } }])?.line).toMatchObject({ key: line.key });
    expect(invalidDiscount([{ ...free, discount: { ...fixed, type: "percentage", value: 100 } }])).toBeUndefined();
  });
});

describe("reviewing stored options against the current product", () => {
  it("checks links added after holding a plain product, including a required group with no saved selection", () => {
    expect(reviewModifiers(line, current, [group])).toBeNull();
    expect(reviewModifiers(line, current, [])).toBeNull();
    expect(reviewModifiers(line, current, [{ ...group, required: false }])).toEqual([]);
    expect(reviewModifiers(line, product, [])).toEqual([]);
  });

  it("honors a new minimum, maximum and the implicit single-choice maximum", () => {
    const one = { ...line, modifiers: [mint] };
    const two = { ...line, modifiers: [mint, lime] };
    expect(reviewModifiers(one, current, [{ ...group, required: false, minSelect: 2 }])).toBeNull();
    expect(reviewModifiers(two, current, [{ ...group, minSelect: 2, maxSelect: 2 }])).toEqual(two.modifiers);
    expect(reviewModifiers(two, current, [{ ...group, maxSelect: 1 }])).toBeNull();
    expect(reviewModifiers(two, current, [{ ...group, selectionType: "single" }])).toBeNull();
  });

  it("rejects duplicate, detached, missing and misgrouped choices", () => {
    const one = { ...line, modifiers: [mint] };
    expect(reviewModifiers({ ...line, modifiers: [mint, mint] }, current, [group])).toBeNull();
    expect(reviewModifiers(one, product, [group])).toBeNull();
    expect(reviewModifiers(one, current, [{ ...group, options: [] }])).toBeNull();
    expect(reviewModifiers({ ...line, modifiers: [{ ...mint, groupId: "other" }] }, current, [group])).toBeNull();
  });

  it("returns a price proposal without changing the original ticket", () => {
    const saved = { ...line, modifiers: [{ ...mint, priceDelta: 0 }] };
    expect(reviewModifiers(saved, current, [group])).toEqual([mint]);
    expect(saved.modifiers[0].priceDelta).toBe(0);
  });
});
