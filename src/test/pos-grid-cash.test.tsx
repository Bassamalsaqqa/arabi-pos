import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

it("renders only new or changed Arabic tiles and keeps all 192 idle during cash entry", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.setItem("pos.locale", "ar");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const saved = () => readDraft(localStorage.getItem(acceptedKey(ticketScope("shop", "owner"))));
  const tiles = vi.spyOn(catalog, "catalogImage"); // Once per tile, including tiles without images.
  const money = vi.spyOn(i18n, "formatMoney");
  const tilePrices = (price = 1234) => money.mock.calls.filter(([amount]) => amount === price).length;
  const resetWork = () => {
    tiles.mockClear();
    money.mockClear();
  };
  const { container } = render(<MemoryRouter><QueryClientProvider client={client}><i18n.I18nProvider>
    <TopBarSlotProvider><PosPage /></TopBarSlotProvider>
  </i18n.I18nProvider></QueryClientProvider></MemoryRouter>);

  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  const search = screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"]);
  const recent = screen.getByLabelText(dictionaries.ar["pos.recent"]);
  const lines = screen.getByTestId("ticket-lines");
  const ticket = within(lines.closest("section")!);
  const first = await waitFor(() => {
    const button = within(grid).getByText("صنف 0").closest("button")!;
    expect(button).toBeEnabled();
    return button;
  }, { container: grid });
  const more = screen.getByText("عرض المزيد", { selector: "button" });
  fireEvent.click(more);
  fireEvent.click(more);
  expect(grid.childElementCount).toBe(144);
  resetWork();
  fireEvent.click(more);
  expect(grid.childElementCount).toBe(192);
  expect(tiles).toHaveBeenCalledTimes(48);
  expect(tilePrices()).toBe(48);

  // Pinning changes the order, but only the pinned tile's state changes.
  const pin = within(grid.children[1] as HTMLElement).getByRole("button", { pressed: false });
  resetWork();
  fireEvent.click(pin);
  expect(pin).toHaveAttribute("aria-pressed", "true");
  expect(grid.firstElementChild).toHaveTextContent("صنف 1");
  expect(tiles.mock.calls.length).toBeLessThanOrEqual(1);
  expect(tilePrices()).toBeLessThanOrEqual(1);

  resetWork();
  fireEvent.click(first);
  expect(lines).toHaveTextContent("صنف 0");
  expect(tiles).not.toHaveBeenCalled();
  expect(tilePrices()).toBe(0);
  const cash = ticket.getByLabelText(dictionaries.ar["pos.cashTender"]);
  const changeDue = ticket.getByTestId("change-due");
  for (const [value, stored, balance] of [["١", "1", 6], ["١٠", "10", 3], ["١٠٠", "100", 93]] as const) {
    resetWork();
    expect(cash).toBeEnabled();
    fireEvent.change(cash, { target: { value } });
    expect(tiles).not.toHaveBeenCalled();
    expect(tilePrices()).toBe(0);
    expect(saved()?.cashText).toBe(stored);
    expect(changeDue.textContent).toBe(i18n.formatMoney(balance, "ILS", "ar"));
  }

  const lastTile = within(grid.lastElementChild as HTMLElement).getByText("صنف 191").closest("button")!;
  expect(lastTile).toBeEnabled();
  vi.mocked(toast.error).mockClear();
  fireEvent.click(lastTile);
  expect(toast.error).toHaveBeenCalledWith(dictionaries.ar["pos.countedPayment"]);
  expect(saved()?.lines).toHaveLength(1);
  expect(lines).not.toHaveTextContent("صنف 191");

  resetWork();
  client.setQueryData(["products", "pos", "shop"], products.map(p =>
    p.id === "191" ? { ...p, stockQty: 0, price: 8, barcode: "9292" } : p));
  await waitFor(() => expect(lastTile).toBeDisabled(), { container: lastTile });
  expect(tiles).toHaveBeenCalledTimes(1);
  expect(tilePrices()).toBe(0);
  expect(tilePrices(8)).toBe(1);
  expect(lastTile.textContent).toContain(i18n.formatMoney(8, "ILS", "ar"));
  expect(lastTile).toHaveTextContent("9292");

  // Enter must resolve the refreshed barcode and pass through the same payment guard.
  vi.mocked(toast.error).mockClear();
  fireEvent.change(search, { target: { value: "٩٢٩٢" } });
  fireEvent.keyDown(search, { key: "Enter" });
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(dictionaries.ar["pos.countedPayment"]), { container: search });
  expect(search).toHaveValue("");
  expect(saved()?.lines).toHaveLength(1);

  // A cached click handler must retain earlier selections when it updates recents.
  fireEvent.click(recent);
  expect(grid.childElementCount).toBe(2);
  expect(grid.firstElementChild).toHaveTextContent("صنف 191");
  expect(grid.lastElementChild).toHaveTextContent("صنف 0");
});
