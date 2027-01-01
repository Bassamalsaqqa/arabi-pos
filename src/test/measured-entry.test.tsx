import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ModifierDialog } from "@/features/pos/components/ModifierDialog";
import { ReversalApproval } from "@/features/orders/components/ReversalApproval";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { DraftPurchase } from "@/features/purchase-orders/DraftPurchase";
import { ReceivePurchase } from "@/features/purchase-orders/ReceivePurchase";
import { ReturnPurchase } from "@/features/purchase-orders/ReturnPurchase";
import { DraftTransfer, ReceiveTransfer } from "@/features/inventory-transfers/TransferForms";
import { TransferDecisionDialog } from "@/features/inventory-transfers/TransferDecisionDialog";
import { AdjustStockDialog } from "@/features/products/components/StockDialogs";
import { CountRow } from "@/features/stock-counts/CountRow";
import { useCountDrafts } from "@/features/stock-counts/useCountDrafts";
import { scanUnit, setCount } from "@/features/stock-counts/counts";
import { draftSlot } from "@/features/stock-counts/draftStorage";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { ordersApi, type CreateRefundInput } from "@/services/api/orders";
import { orders, products, stockMovements } from "@/services/api/mockData";
import type { InventoryTransfer, Order, Product, PurchaseOrder, RefundQuote, StockCount } from "@/types";

vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));
vi.mock("@/app/AuthProvider", () => {
  const requireSessionCheck = vi.fn();
  return { useAuth: () => ({ selectedStore: { id: "s" }, requireSessionCheck }) };
});
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  orders: { refundedByItem: vi.fn(async () => ({})), quoteRefund: vi.fn() },
  staffAccess: { listPinUsers: async () => [] },
  supplierBills: { listSuppliers: async () => [{ id: "v", name: "Farm" }] },
  purchaseOrders: { update: vi.fn(), receive: vi.fn(), pendingReceipt: () => null, createReturn: vi.fn() },
  inventoryTransfers: { update: vi.fn(), receive: vi.fn(), resolve: vi.fn() },
  products: { list: async () => [product], adjustStock: vi.fn(), pendingAdjustment: vi.fn() },
  stockCounts: { updateItem: vi.fn() },
} }));

const product: Product = { id: "p", name: "Cheese", categoryId: "c", storeId: "s", unit: "kg", active: true,
  trackStock: true, stockQty: 1.125, price: 20, modifierGroupIds: [] };
const props = { onSaved: vi.fn(), onCancel: vi.fn() };
const mount = (children: React.ReactNode, client = new QueryClient()) => render(
  <QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
function mountApproval(order: Order, input: CreateRefundInput, quote: RefundQuote) {
  mount(<ReversalApproval command={{ action: "pos.refund", input, quote }} order={order} busy={false}
    error="" currentSession={() => true} reservationKey="return" released={false} onReserve={vi.fn()} onClose={vi.fn()} onChanged={vi.fn()}
    onCheckpoint={vi.fn()} onSubmit={vi.fn()} />);
}
const fill = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const field = (name: RegExp) => screen.getByRole("textbox", { name });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it.each(["kg", "liter"] as const)("keeps the small %s unit through entry and submits exact thousandths", unit => {
  const confirm = vi.fn();
  mount(<ModifierDialog product={{ ...product, unit }} available={product.stockQty} groups={[]} onRetry={vi.fn()} onClose={vi.fn()} onConfirm={confirm} />);
  const input = field(unit === "kg" ? /\bg\b/ : /\bml\b/);
  const add = button(/Add to ticket/);
  for (const [value, total] of [["1", "0.02"], ["١٢٥", "2.50"], ["1000", "20.00"], ["1125", "22.50"]]) {
    fill(input, value);
    expect(input).toHaveAccessibleName(unit === "kg" ? /\bg\b/ : /\bml\b/);
    expect(add).toHaveTextContent(total);
  }
  for (const value of ["1126", "0", ".5", "1.02", "1,125", "-25"]) {
    fill(input, value);
    expect(add).toBeDisabled();
  }
  fill(input, "١٢٥");
  fireEvent.click(add);
  expect(confirm).toHaveBeenCalledWith([], 0.125);
});

const order: Order = { id: "sale", receiptNumber: "002", storeId: "s", cashierId: "c", status: "completed",
  createdAt: "2026-12-01", subtotal: 3, discount: 0, total: 3, payments: [],
  items: [{ id: "i", productId: "p", name: "Cheese", unit: "kg", quantity: 0.15, unitPrice: 20, lineTotal: 3, modifiers: [] }] };

it.each([
  { locale: "en", unit: "kg", sold: 0.15, prior: 0, balance: "150 g", typed: "٢٥", quantity: 0.025, review: "25 g", credit: 0.5 },
  { locale: "ar", unit: "kg", sold: 2, prior: 0, balance: "2 كغ", typed: "١", quantity: 1, review: "1 كغ", credit: 20 },
  { locale: "en", unit: "liter", sold: 2, prior: 0, balance: "2 L", typed: "1", quantity: 1, review: "1 L", credit: 20 },
  { locale: "ar", unit: "liter", sold: 2.125, prior: 0.125, balance: "2 لتر", typed: "١", quantity: 1, review: "1 لتر", credit: 20 },
  { locale: "en", unit: "liter", sold: 2, prior: 0.875, balance: "1125 ml", typed: "1125", quantity: 1.125, review: "1125 ml", credit: 22.5 },
] as const)("refunds $review out of $balance for $credit and restocks the quoted amount", async ({
  locale, unit, sold, prior, balance, typed, quantity, review, credit,
}) => {
  localStorage.setItem("pos.locale", locale);
  const ar = locale === "ar";
  const stock = { ...product, id: "measured-item", name: unit === "kg" ? "Cheese" : "Milk", unit, storeId: "store_1", stockQty: 3 };
  products.push(stock);
  const tender = { cashierId: "u_2", cashSessionId: "cs_open_1" };
  const total = sold * 20;
  try {
    const sale = await ordersApi.create({ ...tender, items: [{ productId: stock.id, name: stock.name, unit,
      unitPrice: 20, quantity: sold, modifiers: [] }], payments: [{ method: "cash", amount: total, tenderedAmount: total, changeAmount: 0 }] });
    expect(sale.total).toBe(total);
    const orderItemId = sale.items[0].id;
    if (prior) {
      const previous: CreateRefundInput = { ...tender, originalOrderId: sale.id, refundMethod: "original", mode: "refund", reasonCode: "changed_mind",
        lines: [{ orderItemId, quantity: prior, disposition: "restock" }] };
      const quote = await ordersApi.quoteRefund(previous);
      await ordersApi.refund({ ...previous, quoteId: quote.quoteId });
    }
    const before = 3 - sold + prior;
    expect(stock.stockQty).toBe(before);
    vi.mocked(api.orders.refundedByItem).mockImplementationOnce(ordersApi.refundedByItem);
    vi.mocked(api.orders.quoteRefund).mockImplementationOnce(input => ordersApi.quoteRefund(input));
    const submit = vi.fn();
    const form = mount(<RefundDialog order={sale} open sessionId={tender.cashSessionId} cashierId={tender.cashierId}
      onClose={vi.fn()} onSubmit={submit} />);
    expect(await screen.findByRole("article")).toHaveTextContent((ar ? "المتاح للإرجاع " : "Refundable ") + balance);
    const input = field(/Cheese|Milk/);
    expect(input).toHaveValue("");
    expect(input).toHaveAccessibleName(new RegExp(" " + balance.split(" ")[1] + "$"));
    const confirm = button(ar ? "تأكيد المرتجع" : "Confirm refund");
    if (sold === 0.15) {
      fireEvent.click(button(/All remaining/));
      expect(input).toHaveValue("150");
      fill(input, "151");
      expect(confirm).toBeDisabled();
    }
    fill(input, typed);
    await waitFor(() => expect(confirm).toBeEnabled());
    const summary = screen.getByRole("dialog").querySelector('[aria-live="polite"]');
    expect(summary).toHaveTextContent(review);
    expect(summary).toHaveTextContent(credit.toFixed(2));
    fireEvent.click(confirm);
    const lines = [{ orderItemId, quantity, disposition: "restock" }];
    expect(vi.mocked(api.orders.quoteRefund).mock.lastCall?.[0].lines).toEqual(lines);
    const [request, quote] = submit.mock.calls[0];
    expect(request).toMatchObject({ lines, quoteId: quote.quoteId });
    expect(quote.amountCents).toBe(credit * 100);
    form.unmount();
    mountApproval(sale, request, quote);
    expect(screen.getByRole("dialog")).toHaveTextContent(stock.name + " · " + review);
    expect(await ordersApi.refund(request)).toMatchObject({ total: -credit, items: [{ quantity: -quantity, unit }],
      payments: [{ method: "cash", amount: -credit }] });
    expect(stock.stockQty).toBe(before + quantity);
  } finally {
    products.splice(products.indexOf(stock), 1);
    for (const row of orders.filter(o => o.items.some(i => i.productId === stock.id))) orders.splice(orders.indexOf(row), 1);
    for (const row of stockMovements.filter(m => m.productId === stock.id)) stockMovements.splice(stockMovements.indexOf(row), 1);
  }
});

it("updates untouched units after delayed refunds without changing typed amounts or an explicit blank selection", async () => {
  const client = new QueryClient();
  client.setQueryData(["orders", "refundedByItem", order.storeId, order.id], {});
  let finish!: (value: Record<string, number>) => void;
  vi.mocked(api.orders.refundedByItem).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const items = ["Rice", "Flour", "Sugar"].map(name => ({ ...order.items[0], id: name, name, quantity: 2, lineTotal: 40 }));
  const sale = { ...order, items, subtotal: 120, total: 120 };
  const submit = vi.fn();
  const form = mount(<RefundDialog order={sale} open sessionId="d" cashierId="c"
    onClose={vi.fn()} onSubmit={submit} />, client);
  fill(field(/Rice/), "0.50");
  fill(screen.getByRole("combobox", { name: /Flour/ }), "small");
  expect(button("Confirm refund")).toBeDisabled();
  finish({ Rice: 1.25, Sugar: 0.875 });
  await screen.findByText("1125 g");
  expect(field(/Sugar.* g$/)).toHaveValue("");
  expect(field(/Rice.* kg$/)).toHaveValue("0.50");
  expect(field(/Flour.* g$/)).toHaveValue("");
  fireEvent.click(button(/All remaining.*Rice/));
  expect(field(/Rice.* kg$/)).toHaveValue("0.75");
  fireEvent.click(button(/All remaining.*Flour/));
  expect(field(/Flour.* g$/)).toHaveValue("2000");
  vi.mocked(api.orders.quoteRefund).mockResolvedValueOnce({
    quoteId: "both", amountCents: 5500, sources: { cash: 5500 }, payments: [{ method: "cash", amountCents: 5500 }],
    fullyReturned: false, alternate: false, lines: [
      { orderItemId: "Rice", quantity: 0.75, disposition: "restock", amountCents: 1500, creditedCents: 2500, remainingCents: 0, remainingQuantity: 0 },
      { orderItemId: "Flour", quantity: 2, disposition: "restock", amountCents: 4000, creditedCents: 0, remainingCents: 0, remainingQuantity: 0 },
    ],
  });
  await waitFor(() => expect(button("Confirm refund")).toBeEnabled());
  const [rice, flour] = screen.getAllByRole("article");
  expect(rice).toHaveTextContent(/Refund 750 g .*15\.00/);
  expect(flour).toHaveTextContent(/Refund 2 kg .*40\.00/);
  const review = screen.getByRole("dialog").querySelector('[aria-live="polite"]');
  expect(review).toHaveTextContent(/Rice · 750 g .*15\.00/);
  expect(review).toHaveTextContent(/Flour · 2 kg .*40\.00/);
  expect(review).not.toHaveTextContent("Sugar");
  fireEvent.click(button("Confirm refund"));
  const [request, quote] = submit.mock.calls[0];
  expect(request.lines).toEqual([
    { orderItemId: "Rice", quantity: 0.75, disposition: "restock" },
    { orderItemId: "Flour", quantity: 2, disposition: "restock" },
  ]);
  form.unmount();
  mountApproval(sale, request, quote);
  const approval = screen.getByRole("dialog");
  expect(approval).toHaveTextContent(/Rice · 750 g .*15\.00/);
  expect(approval).toHaveTextContent(/Flour · 2 kg .*40\.00/);
  expect(approval).not.toHaveTextContent("Sugar");
});

it("lets the cashier clear a stale quantity after another till returns all of that item", async () => {
  const client = new QueryClient();
  client.setQueryData(["orders", "refundedByItem", order.storeId, order.id], {});
  let finish!: (value: Record<string, number>) => void;
  vi.mocked(api.orders.refundedByItem).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  mount(<RefundDialog order={order} open sessionId="d" cashierId="c" onClose={vi.fn()} onSubmit={vi.fn()} />, client);
  const input = field(/Cheese/);
  fill(input, "25");
  finish({ i: 0.15 });
  await screen.findByText("0 kg");
  expect(input).toBeVisible();
  expect(input).toHaveValue("25");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(button("Confirm refund")).toBeDisabled();
  fill(input, "");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(api.orders.quoteRefund).not.toHaveBeenCalled();
});

it.each([0.15, 1])("never infers grams from a unitless receipt for %s", async quantity => {
  const legacy = { ...order, items: [{ ...order.items[0], quantity, unit: undefined }] };
  mount(<RefundDialog order={legacy} open sessionId="d" cashierId="c" onClose={vi.fn()} onSubmit={vi.fn()} />);
  const input = await screen.findByRole("textbox", { name: /Qty.*Cheese/ });
  fireEvent.click(button(/All remaining/));
  expect(input).toHaveValue(String(quantity));
  fill(input, "0.025");
  expect(input).toHaveAttribute("aria-invalid", String(quantity === 1));
});

const purchase: PurchaseOrder = { id: "po", storeId: "s", orderNumber: "PO", supplierId: "v", supplierName: "Farm",
  status: "sent", revision: 2, estimatedTotal: 3, createdAt: "2026-12-01", returns: [],
  items: [{ id: "i", productId: "p", productName: "Cheese", unit: "kg", orderedQuantity: 0.15,
    acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0, estimatedUnitCost: 20 }],
  receipts: [{ id: "r", receivedAt: "2026-12-01", discountAmount: 0, netAmount: 2.5,
    items: [{ id: "ri", itemId: "i", acceptedQuantity: 0.125, damagedQuantity: 0, rejectedQuantity: 0,
      backorderedQuantity: 0, unitCost: 20, netAmount: 2.5, discountAmount: 0, returnableQuantity: 0.125 }] }] };

it("fills outstanding after damage and prices the delivery per kg", async () => {
  mount(<ReceivePurchase order={purchase} {...props} />);
  expect(button("Confirm delivery")).toBeDisabled();
  await waitFor(() => expect(field(/Unit cost.*kg/)).toHaveValue("20.00"));
  const damage = screen.getByLabelText(/Damaged.*Cheese.*\bg\b/);
  fill(damage, "25");
  fireEvent.click(button("Fill outstanding quantities"));
  expect(field(/Accepted.*Cheese.*\bg\b/)).toHaveValue("125");
  expect(document.body).toHaveTextContent("2.50");
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(api.purchaseOrders.receive).toHaveBeenCalledWith("po", expect.objectContaining({
    billTotal: 2.5, items: [expect.objectContaining({ acceptedQuantity: 0.125, damagedQuantity: 0.025, unitCost: 20 })],
  }), undefined));
});

it("prices the Arabic supplier return in the displayed kilograms", async () => {
  localStorage.setItem("pos.locale", "ar");
  const receipt = purchase.receipts[0];
  const source = { ...receipt.items[0], acceptedQuantity: 2.125, netAmount: 42.5, returnableQuantity: 2 };
  mount(<ReturnPurchase order={purchase} receipt={{ ...receipt, items: [source], netAmount: 42.5 }} {...props} />);
  expect(screen.getByText("2 كغ")).toBeVisible();
  const input = field(/كمية الإرجاع/);
  expect(input).toHaveValue("");
  expect(input).toHaveAccessibleName(/ كغ$/);
  fill(input, "١٫٢٥");
  fill(field(/سبب الإرجاع/), "تلف");
  fireEvent.click(button("تأكيد الإرجاع"));
  await waitFor(() => expect(api.purchaseOrders.createReturn).toHaveBeenCalledWith("po", expect.objectContaining({
    expectedAmount: 25, items: [{ itemId: "i", receiptItemId: "ri", quantity: 1.25 }],
  }), undefined));
});

it("prices a supplier return in grams", async () => {
  mount(<ReturnPurchase order={purchase} receipt={purchase.receipts[0]} {...props} />);
  fill(field(/Return quantity.*Cheese.*\bg\b/), "25");
  fill(field(/Reason for return/), "Broken");
  fireEvent.click(button("Confirm return"));
  await waitFor(() => expect(api.purchaseOrders.createReturn).toHaveBeenCalledWith("po", expect.objectContaining({
    expectedAmount: 0.5, items: [{ itemId: "i", receiptItemId: "ri", quantity: 0.025 }],
  }), undefined));
});

const transfer: InventoryTransfer = { id: "x", transferNumber: "1", revision: 2, sourceStoreId: "s", sourceStoreName: "A",
  destinationStoreId: "t", destinationStoreName: "B", direction: "inbound", createdAt: "2026-12-01", status: "sent",
  resolutions: [], receipts: [], items: [{ id: "i", sourceProductId: "p", productName: "Milk", unit: "liter",
    unitCostSnapshot: 20, destinationMatched: true, requestedQuantity: 1.125, sentQuantity: 1.125, receivedQuantity: 0,
    inTransitQuantity: 1.125, receivableQuantity: 1.125, rejectedQuantity: 0, returnedQuantity: 0, damagedQuantity: 0, missingQuantity: 0 }] };

it("receives exactly 1,125 ml and refuses over-receipt", async () => {
  mount(<ReceiveTransfer transfer={transfer} {...props} />);
  const input = field(/Received.*Milk.*ml/);
  fill(input, "1126");
  expect(button("Confirm delivery")).toBeDisabled();
  fireEvent.click(button("Fill outstanding quantities"));
  expect(input).toHaveValue("1125");
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(api.inventoryTransfers.receive).toHaveBeenCalledWith("x", expect.objectContaining({
    expectedRevision: 2, items: [{ itemId: "i", quantity: 1.125 }],
  })));
});

it("starts a transfer receipt in litres and fills in the operator's chosen millilitres", async () => {
  const item = { ...transfer.items[0], receivableQuantity: 2 };
  mount(<ReceiveTransfer transfer={{ ...transfer, items: [item] }} {...props} />);
  expect(field(/Received.*Milk/)).toHaveAccessibleName(/ L$/);
  const unit = screen.getByRole("combobox", { name: /Milk/ });
  fill(unit, "small");
  fireEvent.click(button("Fill outstanding quantities"));
  expect(field(/Received.*Milk.*ml/)).toHaveValue("2000");
  fill(unit, "base");
  fill(field(/Received.*Milk.* L$/), "١");
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(api.inventoryTransfers.receive).toHaveBeenCalledWith("x", expect.objectContaining({
    expectedRevision: 2, items: [{ itemId: "i", quantity: 1 }],
  })));
});

it.each(["discrepancy", "resolve"] as const)("uses the selected transfer balance for %s", async action => {
  const rejected = action === "resolve";
  if (rejected) localStorage.setItem("pos.locale", "ar");
  const amount = (quantity: number) => ({ receivableQuantity: rejected ? 0.125 : quantity, rejectedQuantity: rejected ? quantity : 0.125 });
  const milk = { ...transfer.items[0], ...amount(2) };
  const rice = { ...milk, id: "rice", productName: "Rice", unit: "kg" as const, ...amount(1.125) };
  mount(<TransferDecisionDialog action={action} transfer={{ ...transfer, direction: "outbound", items: [milk, rice] }} {...props} />);
  const input = field(/Qty|الكمية/);
  expect(input).toHaveAccessibleName(rejected ? / لتر$/ : / L$/);
  const pick = screen.getByRole("combobox", { name: /Product|الصنف/ });
  fill(pick, "rice");
  expect(input).toHaveAccessibleName(rejected ? / غ$/ : / g$/);
  fill(input, "125");
  fill(pick, milk.id);
  expect(input).toHaveValue("");
  expect(input).toHaveAccessibleName(rejected ? / لتر$/ : / L$/);
  fill(input, rejected ? "١" : "1");
  fill(field(/Reason|السبب/), "Spill");
  fireEvent.click(button(rejected ? "تأكيد" : "Confirm"));
  await waitFor(() => expect(api.inventoryTransfers.resolve).toHaveBeenCalledWith("x", expect.objectContaining({
    expectedRevision: 2, itemId: milk.id, action: "returned", fromRejected: rejected, quantity: 1, reason: "Spill",
  })));
});

it("records a transfer discrepancy in ml", async () => {
  mount(<TransferDecisionDialog action="discrepancy" transfer={transfer} {...props} />);
  fill(field(/Qty.*ml/), "125");
  fill(field(/Reason/), "Spill");
  fireEvent.click(button("Confirm"));
  await waitFor(() => expect(api.inventoryTransfers.resolve).toHaveBeenCalledWith("x", {
    expectedRevision: 2, itemId: "i", action: "rejected", fromRejected: false, quantity: 0.125, reason: "Spill",
  }));
});

it("applies a signed correction to measured stock", async () => {
  mount(<AdjustStockDialog product={product} onClose={vi.fn()} onChanged={vi.fn()} />);
  fill(screen.getByRole("combobox", { name: "Reason" }), "correction");
  const unit = screen.getByRole("combobox", { name: /Adjustment qty/ });
  expect(unit).toHaveValue("base");
  fill(unit, "small");
  fill(field(/Adjustment qty.*\bg\b/), "-١٢٥");
  expect(screen.getByText("1 kg")).toBeVisible();
  fireEvent.click(button("Save"));
  await waitFor(() => expect(api.products.adjustStock).toHaveBeenCalledWith("p", expect.objectContaining({ delta: -0.125, expectedSaleUnit: "kg" }), undefined));
});

const count: StockCount = { id: "c", name: "Shelf", storeId: "s", type: "full", status: "counting", createdAt: "2026-12-01",
  totalLines: 1, countedLines: 0, reviewVersion: 0, items: [{ id: "i", productId: "p", productName: "Milk", unit: "liter",
    available: true, revision: 0, stockVersion: 1, expectedQuantity: 1.125, currentQuantity: 1.125,
    countedQuantity: null, variance: null, countedVersion: null, atCount: null, countedAt: null }] };
function Sheet() {
  const edits = useCountDrafts(count, vi.fn(), vi.fn());
  return <><ul><CountRow row={count.items[0]} status="counting" draft={edits.drafts.i} onChange={edits.update}
    busy={false} onRecount={vi.fn()} /></ul><button disabled={!edits.valid} onClick={() => edits.save.mutate()}>Send</button></>;
}
it("restores base-unit count drafts, previews variance, and saves in litres after reload", async () => {
  sessionStorage.setItem(draftSlot("c"), JSON.stringify({ i: { text: "0.125", revision: 0, stockVersion: 1 } }));
  const sheet = mount(<Sheet />);
  const input = field(/Counted.*ml/);
  expect(input).toHaveValue("125");
  fill(input, "1124.5");
  expect(button("Send")).toBeDisabled();
  fill(input, "1124");
  expect(screen.getByText("-1 ml")).toBeVisible();
  expect(JSON.parse(sessionStorage.getItem(draftSlot("c"))!).i.text).toBe("1.124");
  sheet.unmount();
  mount(<Sheet />);
  expect(field(/Counted.*ml/)).toHaveValue("1124");
  vi.mocked(api.stockCounts.updateItem).mockResolvedValue(count.items[0]);
  fireEvent.click(button("Send"));
  await waitFor(() => expect(api.stockCounts.updateItem).toHaveBeenCalledWith("c", "i", expect.objectContaining({
    countedQuantity: 1.124, revision: 0, stockVersion: 1,
  }), expect.any(Function)));
});

it("switches units only on request and preserves the original thousandths", () => {
  const confirm = vi.fn();
  mount(<ModifierDialog product={product} groups={[]} onRetry={vi.fn()} onClose={vi.fn()} onConfirm={confirm} />);
  const input = field(/Weight/);
  const unit = screen.getByRole("combobox");
  fill(input, "1125");
  fill(unit, "base");
  expect(input).toHaveValue("1.125");
  expect(input).toHaveAccessibleName(/kg/);
  fill(input, "١٫٠٠٥١");
  expect(unit).toBeDisabled();
  expect(button(/Add to ticket/)).toBeDisabled();
  fill(input, "١٫٠٠٥");
  expect(unit).toHaveValue("base");
  fill(unit, "small");
  expect(input).toHaveValue("1005");
  fireEvent.click(button(/Add to ticket/));
  expect(confirm).toHaveBeenCalledWith([], 1.005);
});

it("displays an unconfirmed delivery in grams but replays the original request and key", async () => {
  const body = { expectedRevision: 2, billTotal: 2.5,
    items: [{ itemId: "i", acceptedQuantity: 0.125, damagedQuantity: 0.025, rejectedQuantity: 0, backorderedQuantity: 0, unitCost: 20 }] };
  mount(<ReceivePurchase order={purchase} {...props} initial={{ key: "original", body }} />);
  const input = field(/Accepted.*Cheese.*\bg\b/);
  expect(input).toBeDisabled();
  expect(input).toHaveValue("125");
  expect(document.body).toHaveTextContent("Damaged 25 g");
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(api.purchaseOrders.receive).toHaveBeenCalledWith("po", body, "original"));
});

it("does not restore a backorder placeholder as a quote after a rejected retry", async () => {
  const body = { expectedRevision: 2, billTotal: 0,
    items: [{ itemId: "i", acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0.025, unitCost: 0 }] };
  vi.spyOn(api.products, "list").mockResolvedValueOnce([{ ...product, cost: 0, costBasis: { amount: 4, quantity: 1000 } }]);
  vi.mocked(api.purchaseOrders.receive).mockRejectedValueOnce(new ApiError(422, "validation_failed", "Duplicate", { supplierInvoiceNumber: ["Duplicate"] }));
  mount(<ReceivePurchase order={purchase} {...props} initial={{ key: "original", body }} />);
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(field(/Unit cost.*kg/)).toBeEnabled());
  expect(api.purchaseOrders.receive).toHaveBeenCalledWith("po", body, "original");
  fireEvent.click(button("Fill outstanding quantities"));
  expect(field(/Unit cost.*kg/)).toHaveValue("");
  expect(button("Confirm delivery")).toBeDisabled();
  fill(field(/Unit cost.*kg/), "0");
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(api.purchaseOrders.receive).toHaveBeenLastCalledWith("po", expect.objectContaining({
    items: [expect.objectContaining({ acceptedQuantity: 0.125, unitCost: 0, supplierCostEntered: true })],
  }), undefined));
});

it("updates both the typed piece count and its displayed value on the next scan", () => {
  const row = { ...count.items[0], unit: "piece" as const, currentQuantity: 2 };
  const typed = setCount({}, row, { text: "2", small: false });
  const next = scanUnit(typed, row, "milk");
  mount(<ul><CountRow row={row} status="counting" draft={next.i} onChange={vi.fn()} busy={false} onRecount={vi.fn()} /></ul>);
  expect(field(/Counted/)).toHaveValue("3");
  expect(next.i.text).toBe("3");
});

it("edits an existing order in grams and retains cost per kg", async () => {
  mount(<DraftPurchase order={{ ...purchase, status: "draft" }} {...props} />);
  const input = field(/Qty.*Cheese.*\bg\b/);
  expect(input).toHaveValue("150");
  await waitFor(() => expect(field(/Unit cost.*kg/)).toHaveValue("20.00"));
  fill(input, "125");
  await waitFor(() => expect(button("Save draft")).toBeEnabled());
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(api.purchaseOrders.update).toHaveBeenCalledWith("po", expect.objectContaining({
    items: [{ productId: "p", quantity: 0.125, unitCost: 20, expectedSaleUnit: "kg" }],
  })));
});

it("edits a transfer request in grams with the source limit in base units", async () => {
  const item = { ...transfer.items[0], productName: "Cheese", unit: "kg" as const };
  const outbound: InventoryTransfer = { ...transfer, direction: "outbound", status: "draft", items: [item] };
  mount(<DraftTransfer transfer={outbound} stores={[{ id: "t", name: "B", currency: "ILS" }]} {...props} />);
  const input = await screen.findByRole("textbox", { name: /Qty.*Cheese.*\bg\b/ });
  expect(input).toHaveValue("1125");
  fill(input, "1126");
  expect(button("Save draft")).toBeDisabled();
  fill(input, "1");
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(api.inventoryTransfers.update).toHaveBeenCalledWith("x", expect.objectContaining({
    items: [{ productId: "p", quantity: 0.001, expectedSaleUnit: "kg" }],
  })));
});
