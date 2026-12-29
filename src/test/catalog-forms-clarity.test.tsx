import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CategoriesPage from "@/features/categories/CategoriesPage";
import { GroupDialog } from "@/features/modifiers/GroupDialog";
import { ProductDialog } from "@/features/products/components/ProductDialog";
import { HistoryDialog } from "@/features/products/components/StockDialogs";
import { CountRow } from "@/features/stock-counts/CountRow";
import { DraftPurchase } from "@/features/purchase-orders/DraftPurchase";
import { ReceivePurchase } from "@/features/purchase-orders/ReceivePurchase";
import { I18nProvider } from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import type { Category, Product, PurchaseOrder, StockCountItem } from "@/types";

const categoryUpdate = vi.fn(async (_id: string, _patch: Partial<Category>) => ({}));
const listCategories = vi.fn(async (): Promise<Category[]> => [
  { id: "c1", storeId: "s", name: "Drinks", nameAr: "مشروبات", active: true, sortOrder: 1, color: "#6141c9", menuVisible: true, menuSortOrder: 0 },
  { id: "c2", storeId: "s", name: "Bakery", nameAr: "مخبوزات", active: true, sortOrder: 2, color: "#007655", menuVisible: false, menuSortOrder: 1 },
]);
const listProducts = vi.fn(async (): Promise<Product[]> => []);

vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: null }), useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" }, user: null, register: null, tenant: null }) }));
vi.mock("@/services/api", () => ({
  api: {
    categories: { list: () => listCategories(), listColors: async () => ["#6141c9", "#007655"], update: (id: string, patch: Partial<Category>) => categoryUpdate(id, patch), create: vi.fn() },
    modifiers: { list: async () => [{ id: "m1", name: "Size", nameAr: "الحجم", selectionType: "single", required: true, minSelect: 1, maxSelect: 1, options: [] }] },
    products: {
      list: () => listProducts(),
      balance: async () => ({
        stockQty: 5, unexplained: 0, missingSources: 0, net: 5,
        outgoing: 0, incoming: 0, broken: 0, lost: 0, returnedDamaged: 0,
        changes: { opening: 5 },
      }),
      movements: async () => [],
      pendingAdjustment: () => null,
    },
    supplierBills: { listSuppliers: async () => [] },
    purchaseOrders: { pendingReceipt: () => null, pendingReturn: () => null },
  },
}));

function mount(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  categoryUpdate.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

describe.each(["ar", "en"] as const)("catalog & inventory form upgrades in %s", locale => {
  const ar = locale === "ar";
  const copy = dictionaries[locale];

  beforeEach(() => {
    localStorage.setItem("pos.locale", locale);
  });

  it("reorders categories without dragging and shows a live till chip preview without disclosure arrows", async () => {
    mount(<CategoriesPage />);
    const second = ar ? "مخبوزات" : "Bakery";
    await screen.findByText(second);
    expect(screen.getByText(ar ? "مخفي من القائمة" : "Hidden on menu")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: (ar ? "تحريك للأعلى " : "Move up ") + second }));
    await vi.waitFor(() => {
      expect(categoryUpdate).toHaveBeenCalledWith("c2", { sortOrder: 1 });
      expect(categoryUpdate).toHaveBeenCalledWith("c1", { sortOrder: 2 });
    });

    fireEvent.click(screen.getByRole("button", { name: copy["categories.add"] }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("details")).toBeNull();
    fireEvent.change(within(dialog).getByRole("textbox", { name: copy["common.name"] }), { target: { value: ar ? "عصائر" : "Juices" } });
    expect(dialog).toHaveTextContent(ar ? "معاينة في شريط البيع" : "Preview in till strip");
    expect(dialog).toHaveTextContent(ar ? "عصائر" : "Juices");

    const more = within(dialog).getByRole("button", { name: new RegExp(copy["catalog.other"]) });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
  });

  it("uses segmented choice buttons, live option preview and button disclosure in modifier groups", () => {
    mount(<GroupDialog onClose={vi.fn()} onChanged={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("details")).toBeNull();
    const typeGroup = within(dialog).getByRole("group", { name: copy["modifiers.selectionType"] });
    const multi = within(typeGroup).getByRole("button", { name: copy["modifiers.multiple"] });
    expect(multi).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(multi);
    expect(multi).toHaveAttribute("aria-pressed", "true");

    fireEvent.change(within(dialog).getByRole("textbox", { name: copy["modifiers.option"] + " 1" }), { target: { value: ar ? "جبنة" : "Cheese" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: copy["modifiers.price"] + " 1" }), { target: { value: "2.50" } });
    const preview = within(dialog).getByLabelText(ar ? "معاينة الخيارات" : "Options preview");
    expect(preview).toHaveTextContent(ar ? "جبنة" : "Cheese");
    expect(preview).toHaveTextContent("2.50");

    const translation = within(dialog).getByRole("button", { name: copy["modifiers.translation"] });
    expect(translation).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(translation);
    expect(translation).toHaveAttribute("aria-expanded", "true");
  });

  it("replaces legacy disclosure arrows in ProductDialog and stock balance breakdown", async () => {
    const product: Product = {
      id: "p1", storeId: "s", categoryId: "c1", name: "Coffee", nameAr: "قهوة", price: 8,
      active: true, trackStock: true, unit: "piece", stockQty: 5, modifierGroupIds: ["m1"],
    };
    const { unmount } = mount(<ProductDialog categories={[]} product={product} onClose={vi.fn()} onChanged={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("details")).toBeNull();
    for (const label of [copy["catalog.other"], copy["catalog.menu"]]) {
      const btn = within(dialog).getByRole("button", { name: new RegExp(label) });
      expect(btn).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(btn);
      expect(btn).toHaveAttribute("aria-expanded", "true");
    }
    const modBtn = await within(dialog).findByRole("button", { name: new RegExp(copy["nav.modifiers"]) });
    expect(modBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(modBtn);
    expect(modBtn).toHaveAttribute("aria-expanded", "true");
    unmount();

    mount(<HistoryDialog product={product} onClose={vi.fn()} />);
    const historyDialog = screen.getByRole("dialog");
    expect(historyDialog.querySelector("details")).toBeNull();
    const reconcile = await within(historyDialog).findByRole("button", { name: copy["catalog.reconcile"] });
    expect(reconcile).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(reconcile);
    expect(reconcile).toHaveAttribute("aria-expanded", "true");
    expect(historyDialog).toHaveTextContent(copy["catalog.net"]);
  });

  it("distinguishes counted zero from uncounted in StockCount rows", () => {
    const base: StockCountItem = {
      id: "i1", productId: "p1", productName: "Sugar", productNameAr: "سكر", unit: "piece",
      expectedQuantity: 2, currentQuantity: 2, countedQuantity: null, variance: null, atCount: null,
      countedAt: null, countedVersion: null, approvedQuantity: null, stockVersion: 1, revision: 1, available: true,
    };
    const { rerender } = mount(<ul><CountRow row={base} status="counting" busy={false} onChange={vi.fn()} onRecount={vi.fn()} /></ul>);
    expect(screen.getByText(copy["count.unset"])).toBeVisible();
    expect(screen.queryByText(ar ? "معدود: صفر" : "Counted zero")).toBeNull();

    rerender(<QueryClientProvider client={new QueryClient()}><I18nProvider><ul>
      <CountRow row={{ ...base, countedQuantity: 0, variance: -2, atCount: 2, countedVersion: 1 }}
        status="counting" busy={false} onChange={vi.fn()} onRecount={vi.fn()} />
    </ul></I18nProvider></QueryClientProvider>);
    expect(screen.getByText(ar ? "معدود: صفر" : "Counted zero")).toBeVisible();
    expect(screen.queryByText(copy["count.unset"])).toBeNull();
  });

  it("removes disclosure arrow from DraftPurchase and suppresses native marker in ReceivePurchase", () => {
    const order: PurchaseOrder = {
      id: "po1", storeId: "s", orderNumber: "PO-1", supplierId: "sup1", supplierName: "Farm",
      revision: 1, status: "sent", estimatedTotal: 10, createdAt: "2026-12-01",
      items: [{ id: "li1", productId: "p1", productName: "Tea", productNameAr: "شاي", unit: "piece",
        orderedQuantity: 2, acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0, estimatedUnitCost: 5 }],
      receipts: [], returns: [],
    };
    const { container, unmount } = mount(<DraftPurchase onSaved={vi.fn()} onCancel={vi.fn()} />);
    expect(container.querySelector("details")).toBeNull();
    const optional = screen.getByRole("button", { name: copy["purchase.optional"] });
    expect(optional).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(optional);
    expect(optional).toHaveAttribute("aria-expanded", "true");
    unmount();

    const received = mount(<ReceivePurchase order={order} onSaved={vi.fn()} onCancel={vi.fn()} />);
    const summary = received.container.querySelector("summary");
    expect(summary).not.toBeNull();
    expect(summary!.className).toContain("list-none");
    expect(summary!.className).toContain("[&::-webkit-details-marker]:hidden");
  });
});
