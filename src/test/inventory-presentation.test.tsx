import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoriesPage from "@/features/categories/CategoriesPage";
import ExpensesPage from "@/features/expenses/ExpensesPage";
import { ProductRow } from "@/features/products/components/ProductRow";
import { OrderHistory } from "@/features/purchase-orders/OrderHistory";
import { CountRow } from "@/features/stock-counts/CountRow";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { Product, PurchaseOrder, StockCountItem } from "@/types";

vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: null }), useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/services/api", () => ({ api: {
  cashSessions: { current: async () => null },
  categories: { list: async () => [{ id: "c", active: true, name: "Fruit", nameAr: "فواكه", sortOrder: 0 }] },
  expenses: {
    pendingCreate: () => null,
    list: async () => [true, false].map(canReverse => ({
      id: String(canReverse), canReverse, category: canReverse ? "Taxi" : "Fuel", amount: 7,
      reference: "TR-007", paymentMethod: "cash", createdAt: "2026-12-01T12:00:00Z",
    })),
  },
} }));

function mount(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

describe.each(["ar", "en"])("inventory labels in %s", locale => {
  const ar = locale === "ar";
  const box = ar ? "علبة" : "Box";
  beforeEach(() => {
    vi.stubGlobal("React", React);
    localStorage.setItem("pos.locale", locale);
  });

  it("identifies the stock unit and warning on the adjustment control", () => {
    const product: Product = { id: "p", storeId: "s", categoryId: "c", name: "Tea", active: true, price: 4,
      modifierGroupIds: [], trackStock: true, unit: "box", stockQty: 0 };
    const act = vi.fn();
    mount(<ul><ProductRow product={product} selected={false} onSelect={vi.fn()} openDialog={act} /></ul>);
    const adjust = screen.getByRole("button", { name: ar ? /تعديل المخزون.*Tea/ : /Adjust stock.*Tea/ });
    expect(adjust).toHaveTextContent(box);
    expect(adjust).toHaveAccessibleName(ar ? /0.*علبة.*نافد/ : /0.*Box.*Out/);
    fireEvent.click(adjust);
    expect(act).toHaveBeenCalledWith({ action: "adjust", product });
  });

  it("shows the exact purchase amount and quantity instead of a rounded unit price", () => {
    const product: Product = { id: "p", storeId: "s", categoryId: "c", name: "Tea", active: true, price: 4,
      modifierGroupIds: [], trackStock: true, unit: "box", stockQty: 2, cost: 0.33, costBasis: { amount: 1, quantity: 3 } };
    mount(<ul><ProductRow product={product} selected={false} onSelect={vi.fn()} openDialog={vi.fn()} /></ul>);
    expect(screen.getByRole("listitem")).toHaveTextContent(ar ? /1\.00.*\/ 3 علبة/ : /1\.00.*\/ 3 Box/);
    expect(screen.getByRole("listitem")).not.toHaveTextContent("0.33");
  });

  it.each(["review", "approved"] as const)("keeps the unit and posted balance visible at %s", status => {
    const row: StockCountItem = { id: "i", productId: "p", productName: "Tea", barcode: "000123", unit: "box",
      expectedQuantity: 10, currentQuantity: 7, countedQuantity: 8, variance: 0, atCount: 8, countedAt: null,
      countedVersion: 1, approvedQuantity: status === "approved" ? 7 : null, stockVersion: 2, revision: 1, available: true };
    mount(<ul><CountRow row={row} status={status} busy={false} onChange={vi.fn()} onRecount={vi.fn()} /></ul>);
    expect(screen.getByRole("listitem")).toHaveTextContent(box);
    expect(screen.getByText("7")).toBeVisible();
    expect(screen.getByText("000123")).toBeVisible();
  });

  it("shows grams with the price per kilogram on both the order and the delivery", () => {
    const order: PurchaseOrder = {
      id: "po", storeId: "s", orderNumber: "PO-1", supplierId: "v", supplierName: "Farm", revision: 1,
      status: "received", estimatedTotal: 0.5, createdAt: "2026-12-01",
      items: [{ id: "i", productId: "p", productName: "Tea", unit: "kg", orderedQuantity: 0.125,
        acceptedQuantity: 0.125, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0, estimatedUnitCost: 4 }],
      receipts: [{ id: "r", receivedAt: "2026-12-01T12:00:00Z", discountAmount: 0, netAmount: 0.5,
        items: [{ id: "ri", itemId: "i", acceptedQuantity: 0.125, damagedQuantity: 0, rejectedQuantity: 0,
          backorderedQuantity: 0, unitCost: 4, netAmount: 0.5, discountAmount: 0, returnableQuantity: 0.125 }] }],
      returns: [],
    };
    mount(<OrderHistory order={order} onReturn={vi.fn()} onPay={vi.fn()} onLink={vi.fn()} />);
    const sections = document.querySelectorAll("section");
    expect(sections).toHaveLength(2);
    for (const section of sections) {
      expect(section).toHaveTextContent(ar ? /125 غ.*4\.00.*\/ كغ/ : /125 g.*4\.00.*\/ kg/);
      expect(section).toHaveTextContent("0.50");
    }
  });

  it("distinguishes till order from a count and names the archive action on screen", async () => {
    mount(<CategoriesPage />);
    const row = await screen.findByRole("listitem");
    expect(row).toHaveTextContent(ar ? /ترتيب البيع\s*0/ : /Till order\s*0/);
    expect(screen.getByRole("button", { name: ar ? "أرشفة فواكه" : "Archive Fruit" })).toHaveTextContent(ar ? "أرشفة" : "Archive");
  });

  it("labels expense reversals on screen and leaves closed entries read-only", async () => {
    mount(<ExpensesPage />);
    const reverse = ar ? "عكس المصروف" : "Reverse expense";
    const action = await screen.findByRole("button", { name: reverse + " · Taxi" });
    expect(action).toHaveTextContent(reverse);
    expect(screen.queryByRole("button", { name: reverse + " · Fuel" })).toBeNull();
    fireEvent.click(action);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("TR-007");
    expect(dialog).toHaveTextContent(ar ? "نقداً" : "Cash");
    expect(within(dialog).getByRole("button", { name: reverse })).toBeDisabled();
  });
});
