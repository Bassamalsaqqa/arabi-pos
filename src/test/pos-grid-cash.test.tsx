import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { TopBarSlotProvider } from "@/app/TopBarSlot";
import PosPage from "@/features/pos/PosPage";
import * as i18n from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import { acceptedKey, readDraft, ticketScope } from "@/services/ticketStorage";
import type { Product } from "@/types";
import * as catalog from "@/utils/catalog";

const products: Product[] = Array.from({ length: 192 }, (_, i) => ({
  id: String(i), storeId: "shop", categoryId: "food", name: "Item " + i, nameAr: "صنف " + i,
  barcode: String(1000 + i), active: true, modifierGroupIds: [], trackStock: true, stockQty: 10,
  // The other 191 prices never appear on the ticket or the cash buttons.
  price: i === 0 ? 7 : 1234,
}));

vi.mock("@/services/api", () => ({ api: {
  products: { list: async () => products },
  categories: { list: async () => [] },
  cashSessions: { current: async () => ({ id: "shift" }) },
  staffAccess: { listRegisters: async () => [] },
  heldOrders: { count: async () => 0 },
} }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  user: { id: "owner", role: "owner" }, selectedStore: { id: "shop" }, abilities: ["*"], restricted: false,
}) }));
vi.mock("@/app/StoreProvider", () => ({
  useStore: () => ({ store: { id: "shop", settings: { operations: {}, payments: { cashEnabled: true } } } }),
  useCurrency: () => "ILS",
}));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps 192 Arabic tiles idle during cash entry and still respects payment and stock changes", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.setItem("pos.locale", "ar");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const saved = () => readDraft(localStorage.getItem(acceptedKey(ticketScope("shop", "owner"))));
  const tiles = vi.spyOn(catalog, "catalogImage"); // Once per tile, including tiles without images.
  const money = vi.spyOn(i18n, "formatMoney");
  const tilePrices = () => money.mock.calls.filter(([amount]) => amount === 1234).length;
  render(<MemoryRouter><QueryClientProvider client={client}><i18n.I18nProvider>
    <TopBarSlotProvider><PosPage /></TopBarSlotProvider>
  </i18n.I18nProvider></QueryClientProvider></MemoryRouter>);

  const more = "عرض المزيد";
  await waitFor(() => expect(screen.getByText("صنف 0").closest("button")).toBeEnabled());
  fireEvent.click(screen.getByText(more));
  fireEvent.click(screen.getByText(more));
  tiles.mockClear();
  money.mockClear();
  fireEvent.click(screen.getByText(more));
  expect(tiles).toHaveBeenCalledTimes(192);
  expect(tilePrices()).toBe(191);
  fireEvent.click(screen.getByText("صنف 0"));
  const cash = screen.getByLabelText(dictionaries.ar["pos.cashTender"]);
  const counts: [number, number][] = [];
  for (const [value, stored, balance] of [["١", "1", 6], ["١٠", "10", 3], ["١٠٠", "100", 93]] as const) {
    tiles.mockClear();
    money.mockClear();
    expect(cash).toBeEnabled();
    fireEvent.change(cash, { target: { value } });
    counts.push([tiles.mock.calls.length, tilePrices()]);
    expect(saved()?.cashText).toBe(stored);
    expect(screen.getByTestId("change-due").textContent).toBe(i18n.formatMoney(balance, "ILS", "ar"));
  }
  expect(counts).toEqual([[0, 0], [0, 0], [0, 0]]);

  const lastTile = () => screen.getByText("صنف 191").closest("button");
  expect(lastTile()).toBeEnabled();
  fireEvent.click(screen.getByText("صنف 191"));
  expect(toast.error).toHaveBeenCalledWith(dictionaries.ar["pos.countedPayment"]);
  expect(saved()?.lines).toHaveLength(1);
  expect(screen.getByTestId("ticket-lines")).not.toHaveTextContent("صنف 191");

  client.setQueryData(["products", "pos", "shop"], products.map(p =>
    p.id === "191" ? { ...p, stockQty: 0, price: 8, barcode: "9292" } : p));
  await waitFor(() => expect(lastTile()).toBeDisabled());
  expect(lastTile()?.textContent).toContain(i18n.formatMoney(8, "ILS", "ar"));

  // Enter must resolve the refreshed barcode and pass through the same payment guard.
  vi.mocked(toast.error).mockClear();
  const search = screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"]);
  fireEvent.change(search, { target: { value: "٩٢٩٢" } });
  fireEvent.keyDown(search, { key: "Enter" });
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(dictionaries.ar["pos.countedPayment"]));
  expect(search).toHaveValue("");
  expect(saved()?.lines).toHaveLength(1);
});
