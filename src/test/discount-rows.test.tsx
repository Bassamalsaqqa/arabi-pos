import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { CartPanel } from "@/features/pos/components/CartPanel";
import { DiscountDialog } from "@/features/pos/components/DiscountDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { useCashReturn } from "@/features/pos/hooks/useCashReturn";
import { usePosCart } from "@/features/pos/hooks/usePosCart";
import { addProductLine } from "@/features/pos/utils/cart";
import { api } from "@/services/api";
import { saveDraft, ticketScope } from "@/services/ticketStorage";
import type { Order, OrderItem, Product } from "@/types";

vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  selectedStore: { id: "shop" }, user: { id: "cashier", role: "cashier" },
}) }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));

const product: Product = { id: "milk", categoryId: "c", storeId: "shop", name: "Milk", nameAr: "حليب",
  barcode: "0007", price: 8, active: true, modifierGroupIds: ["size"], unit: "piece" };
const modifiers = [{ groupId: "size", optionId: "large", name: "Large", nameAr: "كبير", priceDelta: 2 }];
const damaged = { type: "percentage", value: 50, reasonCode: "damaged" } as const;
const item: OrderItem = { ...product, productId: product.id, id: "regular", quantity: 1, unitPrice: 8, modifiers, lineTotal: 10 };
const order: Order = { id: "sale", storeId: "shop", receiptNumber: "S-15", cashierId: "cashier", status: "completed",
  subtotal: 20, discount: 5, total: 15, payments: [{ id: "payment", method: "cash", amount: 15 }], createdAt: "2026-12-28",
  items: [{ ...item, id: "reduced", discount: damaged, discountShare: 5, lineDiscount: 5 }, item] };
const scope = ticketScope("shop", "cashier");

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

function mount(locale: string, element: React.ReactElement) {
  localStorage.setItem("pos.locale", locale);
  render(<QueryClientProvider client={new QueryClient()}><I18nProvider>{element}</I18nProvider></QueryClientProvider>);
}

function Till() {
  const cart = usePosCart(scope, "drawer");
  const cashReturn = useCashReturn(scope, cart, false, false);
  return <CartPanel cart={cart} cashReturn={cashReturn} storeReady busy={false} acceptTender reviewRequired={false}
    productsById={new Map([[product.id, product]])} onHold={vi.fn()} onResume={vi.fn()} onClear={vi.fn()} onComplete={vi.fn()} />;
}

it.each([["fixed", 5, "5.00"], ["fixed", 1.5, "1.50"], ["percentage", 5, "5"]] as const)(
  "prefills a saved %s discount of %s without formatting new keystrokes", (type, value, expected) => {
    mount("en", <DiscountDialog open title="Discount" current={{ type, value, reasonCode: "promotion" }}
      maximumFixed={10} onClose={vi.fn()} onApply={vi.fn()} />);
    const input = screen.getByLabelText("Value");
    expect(input).toHaveValue(expected);
    fireEvent.change(input, { target: { value: "٣٫" } });
    expect(input).toHaveValue("3.");
  },
);

for (const locale of ["ar", "en"]) {
  const ar = locale === "ar";
  const reason = ar ? "منتج تالف" : "Damaged item";
  const modifier = ar ? "كبير" : "Large";
  const qty = ar ? "الكمية" : "Qty";

  it("identifies identical items by original net and reason before selecting a return · " + locale, async () => {
    vi.spyOn(api.orders, "refundedByItem").mockResolvedValue({});
    const quote = vi.spyOn(api.orders, "quoteRefund");
    mount(locale, <RefundDialog open order={order} onClose={vi.fn()} onSubmit={vi.fn()} cashierId="cashier" sessionId="drawer" />);
    const inputs = await screen.findAllByRole("textbox", { name: new RegExp(modifier) });
    expect(inputs).toHaveLength(2);
    expect(inputs[0].getAttribute("aria-label")).not.toBe(inputs[1].getAttribute("aria-label"));
    expect(inputs[0]).toHaveAccessibleName(new RegExp(reason + ".*5\\.00"));
    expect(inputs[1]).toHaveAccessibleName(/10\.00/);
    const [first, second] = screen.getAllByRole("article");
    expect(first).toHaveTextContent(reason);
    expect(first).toHaveTextContent(ar ? "صافي البيع" : "Sold for");
    expect(first).toHaveTextContent(qty + " 1");
    expect(first).toHaveTextContent("5.00");
    expect(second).not.toHaveTextContent(reason);
    expect(second).toHaveTextContent("10.00");
    const scan = screen.getByLabelText(ar ? "امسح الرمز للعثور على صنف في الفاتورة" : "Scan to find a receipt item");
    fireEvent.change(scan, { target: { value: product.barcode } });
    fireEvent.keyDown(scan, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(ar ? "اختر السطر يدويًا" : "Choose the line manually");
    for (const input of inputs) expect(input).toHaveValue("");
    expect(quote).not.toHaveBeenCalled();
  });

  it("shows the affected quantity and reason on only the discounted row through removal and undo · " + locale, () => {
    const reduced = { ...addProductLine([], product, modifiers, 2)[0], discount: damaged };
    saveDraft(scope, { commandId: "legacy", paymentMethod: "cash", payments: [], cashText: "", cashReceived: 0, changeDue: 0,
      lines: addProductLine([reduced], product, modifiers) });
    mount(locale, <Till />);
    const [first, second] = screen.getAllByRole("article");
    expect(first).toHaveTextContent(reason);
    expect(first).toHaveTextContent("50%");
    expect(first).toHaveTextContent(qty + " 2");
    expect(first).toHaveTextContent(modifier);
    expect(first).toHaveTextContent("10.00");
    expect(second).not.toHaveTextContent(reason);
    fireEvent.click(within(first).getByRole("button", { name: /^(Delete|حذف)/ }));
    expect(screen.getByRole("article")).toBe(second);
    fireEvent.click(screen.getByRole("button", { name: ar ? "تراجع عن الحذف" : "Undo removal" }));
    expect(screen.getAllByRole("article")[0]).toHaveTextContent(reason);
  });
}

it("keeps the original total separate from the quoted middle third and prior credit on older receipts", async () => {
  vi.spyOn(api.orders, "refundedByItem").mockResolvedValue({ regular: 1 });
  const original = { ...order, subtotal: 30, total: 10, discount: 20,
    items: [{ ...item, quantity: 3, lineTotal: 30, lineDiscount: 15, orderDiscountShare: 5, discount: damaged }] };
  const line = { orderItemId: item.id, quantity: 1, disposition: "restock" as const, creditedCents: 333,
    amountCents: 334, remainingCents: 333, remainingQuantity: 1 };
  vi.spyOn(api.orders, "quoteRefund").mockResolvedValue({ quoteId: "middle", lines: [line], amountCents: 334,
    sources: { cash: 334 }, payments: [{ method: "cash", amountCents: 334 }], fullyReturned: false, alternate: false });
  const submit = vi.fn();
  mount("en", <RefundDialog open order={original} onClose={vi.fn()} onSubmit={submit} cashierId="cashier" sessionId="drawer" />);
  const row = await screen.findByRole("article");
  expect(row).toHaveTextContent("Qty 3");
  expect(row).toHaveTextContent("10.00");
  fireEvent.change(within(row).getByRole("textbox"), { target: { value: "1" } });
  await within(row).findByText(/3\.34/);
  expect(row).toHaveTextContent("3.33");
  expect(row).toHaveTextContent("10.00");
  fireEvent.click(screen.getByRole("button", { name: "Confirm refund" }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ quoteId: "middle",
    lines: [{ orderItemId: item.id, quantity: 1, disposition: "restock" }] }), expect.objectContaining({ amountCents: 334 }));
});

it("only excludes restock for an explicitly untracked sale line on a mixed receipt", async () => {
  const items = [
    { ...item, id: "coffee", stockTracked: false },
    { ...item, id: "water", stockTracked: true },
    { ...item, id: "legacy", stockTracked: null },
    item,
  ];
  const lines = items.map(({ id }, index) => ({
    orderItemId: id, quantity: 1, disposition: index ? "restock" as const : "no_restock" as const,
  }));
  vi.spyOn(api.orders, "refundedByItem").mockResolvedValue({});
  const quote = vi.spyOn(api.orders, "quoteRefund").mockResolvedValue({
    quoteId: "mixed", amountCents: 4000, sources: { cash: 4000 }, payments: [{ method: "cash", amountCents: 4000 }],
    lines: lines.map(line => ({ ...line, amountCents: 1000, creditedCents: 0, remainingCents: 0, remainingQuantity: 0 })),
    fullyReturned: true, alternate: false,
  });
  const submit = vi.fn();
  const mixed = { ...order, items, total: 40, subtotal: 40, discount: 0, payments: [{ ...order.payments[0], amount: 40 }] };
  mount("en", <RefundDialog open order={mixed} onClose={vi.fn()} onSubmit={submit} cashierId="cashier" sessionId="drawer" />);
  const rows = await screen.findAllByRole("article");
  for (const row of rows) fireEvent.click(within(row).getByRole("button", { name: /All remaining/ }));
  expect(rows.map(row => within(row).getByRole("combobox").textContent))
    .toEqual(["Do not restock", "Return to stock", "Return to stock", "Return to stock"]);
  const confirm = screen.getByRole("button", { name: "Confirm refund" });
  await waitFor(() => expect(confirm).toBeEnabled());
  expect(quote.mock.lastCall?.[0].lines).toEqual(lines);
  fireEvent.click(confirm);
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ lines, quoteId: "mixed" }), expect.anything());

  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  try {
    fireEvent.keyDown(within(rows[0]).getByRole("combobox"), { key: "ArrowDown" });
    expect((await screen.findAllByRole("option")).map(option => option.textContent))
      .toEqual(["Do not restock", "Damaged", "Waste"]);
  } finally {
    if (scroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});
