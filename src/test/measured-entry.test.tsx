import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ModifierDialog } from "@/features/pos/components/ModifierDialog";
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
import { ordersApi } from "@/services/api/orders";
import { orders, products, stockMovements } from "@/services/api/mockData";
import type { InventoryTransfer, Order, Product, PurchaseOrder, StockCount } from "@/types";

vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({}) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" } }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  orders: { refundedByItem: async () => ({}), quoteRefund: vi.fn() },
  supplierBills: { listSuppliers: async () => [{ id: "v", name: "Farm" }] },
  purchaseOrders: { update: vi.fn(), receive: vi.fn(), createReturn: vi.fn() },
  inventoryTransfers: { update: vi.fn(), receive: vi.fn(), resolve: vi.fn() },
  products: { list: async () => [product], adjustStock: vi.fn(), pendingAdjustment: vi.fn() },
  stockCounts: { updateItem: vi.fn() },
} }));

const product: Product = { id: "p", name: "Cheese", categoryId: "c", storeId: "s", unit: "kg", active: true,
  trackStock: true, stockQty: 1.125, price: 20, modifierGroupIds: [] };
const props = { onSaved: vi.fn(), onCancel: vi.fn() };
const mount = (children: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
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

it("returns 25 g from a 150 g cash sale for 0.50 and restores just 25 g", async () => {
  const cheese = { ...product, id: "measured-cheese", storeId: "store_1", stockQty: 3 };
  products.push(cheese);
  const tender = { cashierId: "u_2", cashSessionId: "cs_open_1" };
  try {
    const sale = await ordersApi.create({ ...tender, items: [{ productId: cheese.id, name: cheese.name, unit: "kg",
      unitPrice: 20, quantity: 0.15, modifiers: [] }], payments: [{ method: "cash", amount: 3, tenderedAmount: 3, changeAmount: 0 }] });
    expect(sale.total).toBe(3);
    expect(cheese.stockQty).toBe(2.85);
    vi.mocked(api.orders.quoteRefund).mockImplementation(input => ordersApi.quoteRefund(input));
    const submit = vi.fn();
    mount(<RefundDialog order={sale} open sessionId={tender.cashSessionId} cashierId={tender.cashierId}
      onClose={vi.fn()} onSubmit={submit} />);
    const input = await screen.findByRole("textbox", { name: /Qty.*Cheese.*\bg\b/ });
    fireEvent.click(button(/All remaining/));
    expect(input).toHaveValue("150");
    fill(input, "151");
    expect(button("Confirm refund")).toBeDisabled();
    fill(input, "٢٥");
    await waitFor(() => expect(button("Confirm refund")).toBeEnabled());
    expect(screen.getByRole("dialog")).toHaveTextContent("0.50");
    fireEvent.click(button("Confirm refund"));
    const lines = [{ orderItemId: sale.items[0].id, quantity: 0.025, disposition: "restock" }];
    expect(vi.mocked(api.orders.quoteRefund).mock.lastCall?.[0].lines).toEqual(lines);
    const [request, quote] = submit.mock.calls[0];
    expect(request).toMatchObject({ lines, quoteId: quote.quoteId });
    expect(quote.amountCents).toBe(50);
    expect(await ordersApi.refund(request)).toMatchObject({ total: -0.5, items: [{ quantity: -0.025, unit: "kg" }] });
    expect(cheese.stockQty).toBe(2.875);
  } finally {
    products.splice(products.indexOf(cheese), 1);
    for (const row of orders.filter(o => o.items.some(i => i.productId === cheese.id))) orders.splice(orders.indexOf(row), 1);
    for (const row of stockMovements.filter(m => m.productId === cheese.id)) stockMovements.splice(stockMovements.indexOf(row), 1);
  }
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
    items: [{ itemId: "i", quantity: 1.125 }],
  })));
});

it("records a transfer discrepancy in ml", async () => {
  mount(<TransferDecisionDialog action="discrepancy" transfer={transfer} {...props} />);
  fill(field(/Qty.*ml/), "125");
  fill(field(/Reason/), "Spill");
  fireEvent.click(button("Confirm"));
  await waitFor(() => expect(api.inventoryTransfers.resolve).toHaveBeenCalledWith("x", expect.objectContaining({ quantity: 0.125 })));
});

it("applies a signed correction to measured stock", async () => {
  mount(<AdjustStockDialog product={product} onClose={vi.fn()} onChanged={vi.fn()} />);
  fill(screen.getByRole("combobox", { name: "Reason" }), "correction");
  fill(field(/Adjustment qty.*\bg\b/), "-١٢٥");
  expect(screen.getByText("1 kg")).toBeVisible();
  fireEvent.click(button("Save"));
  await waitFor(() => expect(api.products.adjustStock).toHaveBeenCalledWith("p", expect.objectContaining({ delta: -0.125 }), undefined));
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
    items: [{ productId: "p", quantity: 0.125, unitCost: 20 }],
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
    items: [{ productId: "p", quantity: 0.001 }],
  })));
});
