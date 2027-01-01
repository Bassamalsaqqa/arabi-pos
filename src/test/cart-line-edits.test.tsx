import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { CartPanel } from "@/features/pos/components/CartPanel";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { addProductLine, canCompleteCart, cartTotal, removeCartLine, updateLineQuantity } from "@/features/pos/utils/cart";
import { lineAvailable, ticketUnits } from "@/features/pos/utils/catalog";
import { buildPosOrderInput } from "@/features/pos/utils/checkout";
import { loadDraft, saveDraft, ticketScope } from "@/services/ticketStorage";
import type { Product } from "@/types";

vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));

const product: Product = { id: "p", categoryId: "c", storeId: "shop", name: "Cheese", nameAr: "جبنة",
  price: 8, active: true, modifierGroupIds: [], trackStock: true, stockQty: 3, unit: "piece" };
const damaged = { type: "percentage", value: 50, reasonCode: "damaged" } as const;
const scope = ticketScope("shop", "cashier");
const ticket = { commandId: "original", paymentMethod: "cash" as const, payments: [], cashText: "", cashReceived: 0, changeDue: 0 };

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("keeps a damaged item separate from later identical scans across a draft reload and checkout", () => {
  const first = { ...addProductLine([], product, [], 1, "007", true)[0], discount: damaged };
  const split = addProductLine([first], product, [], 1, "ABC");
  expect(cartTotal(split)).toBe(12);
  saveDraft(scope, { ...ticket, lines: split });
  const restored = loadDraft(scope)!.lines;
  const lines = addProductLine(restored, product, [], 1, "007", true);
  expect(lines).toHaveLength(2);
  expect(lines[0]).toEqual(restored[0]);
  expect(lines[1].key).not.toBe(first.key);
  expect(lineAvailable(product, ticketUnits(lines), 1)).toBe(false);
  expect(removeCartLine(lines, first.key)).toEqual([lines[1]]);
  const orderDiscount = { type: "fixed", value: 1, reasonCode: "promotion" } as const;
  const sale = buildPosOrderInput({ ...ticket, lines, orderDiscount, cashReceived: 19 }, "cashier", "drawer");
  expect(sale.items).toMatchObject([
    { quantity: 1, discount: damaged, chosenCodes: ["007"] },
    { quantity: 2, discount: undefined, scannedCodes: ["abc"], chosenCodes: ["007"] },
  ]);
  expect(sale.orderDiscount).toEqual(orderDiscount);
  expect(sale.payments[0].amount).toBe(19);
  expect(cartTotal(updateLineQuantity(lines, first.key, 1))).toBe(24);
});

it("isolates fixed discounts, variants and held rows even after removing a discounted row", () => {
  const mint = { groupId: "extra", optionId: "mint", name: "Mint", priceDelta: 1 };
  const lime = { ...mint, optionId: "lime", name: "Lime" };
  const fixed = { type: "fixed", value: 2, reasonCode: "loyalty" } as const;
  const first = { ...addProductLine([], product, [mint])[0], discount: fixed };
  const held = { ...first, key: "held", discount: undefined };
  const second = addProductLine([held, first], product, [mint]);
  const third = addProductLine(second.map(row => ({ ...row, discount: row === held ? undefined : fixed })), product, [mint]);
  const variants = addProductLine(removeCartLine(third, first.key), product, [lime]);
  const lines = addProductLine(variants, product, [mint]);
  expect(lines.map(row => [row.quantity, row.discount])).toEqual([[1, undefined], [1, fixed], [2, undefined], [1, undefined]]);
  expect(new Set(lines.map(row => row.key)).size).toBe(4);
});

function Till({ current }: { current: Product }) {
  const cart = usePosCart(scope, "drawer");
  const cashReturn = useCashReturn(scope, cart, false, false);
  return <CartPanel cart={cart} cashReturn={cashReturn} storeReady busy={false} acceptTender reviewRequired={false}
    productsById={new Map([[current.id, current]])} onHold={vi.fn()} onResume={vi.fn()} onClear={vi.fn()} onComplete={vi.fn()} />;
}

it.each([
  { locale: "en", unit: "kg", shown: "125 g", preview: "150 g", label: /Qty.*\bg\b/, save: "Save", step: /^(Increase|Decrease) quantity/ },
  { locale: "ar", unit: "liter", shown: "125 مل", preview: "150 مل", label: /الكمية.*مل/, save: "حفظ", step: /^(زيادة|إنقاص) الكمية/ },
] as const)("edits $unit explicitly, with live units and stock shared between rows · $locale", async ({ locale, unit, shown, preview, label, save, step }) => {
  localStorage.setItem("pos.locale", locale);
  const item = { ...product, unit, price: 20 };
  const row = addProductLine([], item, [], 0.125)[0];
  const other = { ...row, key: "held", quantity: 0.05, discount: damaged };
  saveDraft(scope, { ...ticket, lines: [other, row] });
  const restored = loadDraft(scope)!.lines;
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
    <Till current={{ ...item, stockQty: 0.3 }} />
  </I18nProvider></QueryClientProvider>);
  expect(screen.queryByRole("button", { name: step })).toBeNull();
  const edit = screen.getByRole("button", { name: new RegExp(shown) });
  expect(edit).toHaveTextContent(unit === "kg" ? "Edit weight" : "تعديل الحجم");
  expect(edit.closest("article")).toHaveTextContent(unit === "kg" ? /20\.00.*\/ kg/ : /20\.00.*\/ لتر/);
  fireEvent.click(edit);
  const dialog = within(screen.getByRole("dialog"));
  const input = dialog.getByRole("textbox", { name: label });
  const submit = dialog.getByRole("button", { name: save });
  expect(input).toHaveValue("125");
  expect(input).toHaveFocus();
  expect(dialog.getByText(shown)).toBeVisible();
  expect(dialog.getByText(/2\.50/)).toBeVisible();
  for (const value of ["0", "0.1234", "125.5", "251"]) {
    fireEvent.change(input, { target: { value } });
    expect(submit).toBeDisabled();
    expect(loadDraft(scope)?.lines[1].quantity).toBe(0.125);
  }
  fireEvent.change(input, { target: { value: "١٥٠" } });
  expect(dialog.getByText(preview)).toBeVisible();
  expect(dialog.getByText(/3\.00/)).toBeVisible();
  fireEvent.click(submit);
  expect(loadDraft(scope)?.lines).toEqual([restored[0], { ...restored[1], quantity: 0.15 }]);
  expect(edit).toHaveTextContent(preview);
  await waitFor(() => expect(edit).toHaveFocus());
});

it.each(["kg", "liter"] as const)("rejects one-unit +/- operations on %s at the cart boundary", unit => {
  const lines = addProductLine([], { ...product, unit }, [], 0.125);
  expect(updateLineQuantity(lines, lines[0].key, 1)).toEqual(lines);
  expect(updateLineQuantity(lines, lines[0].key, -1)).toEqual(lines);
});

it("allows the 200th row and exact merges but keeps a discounted SKU out of row 201", () => {
  const items = Array.from({ length: 201 }, (_, i) => ({ ...product, id: String(i), price: 10 }));
  const lines = items.slice(0, 199).map(item => addProductLine([], item)[0]);
  const full = addProductLine(lines, items[199]);
  expect(full).toHaveLength(200);
  const merged = addProductLine(full, items[0]);
  expect(merged).toHaveLength(200);
  expect(merged[0].quantity).toBe(2);
  const discounted = [{ ...full[0], discount: damaged }, ...full.slice(1)];
  for (const item of [items[0], items[200]]) {
    const after = addProductLine(discounted, item, [], 1, "ABC");
    expect.soft(after.length).toBe(200);
    expect.soft(cartTotal(after)).toBe(1995);
    expect.soft(canCompleteCart({ ...ticket, lines: after, cashReceived: 1995 }, true)).toBe(true);
    expect(after[0]).toEqual(discounted[0]);
  }
});
