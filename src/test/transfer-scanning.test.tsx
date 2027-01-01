import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DraftTransfer, ReceiveTransfer } from "@/features/inventory-transfers/TransferForms";
import { useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { InventoryTransfer, InventoryTransferItem, Product } from "@/types";

vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "north" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote" } }));
vi.mock("@/services/api", () => ({ api: {
  inventoryTransfers: { receive: vi.fn(), update: vi.fn() },
  products: { list: vi.fn() },
} }));

const water: InventoryTransferItem = {
  id: "water-line", sourceProductId: "water", productName: "Water", productNameAr: "مياه", barcode: "001106", sku: "W-1",
  unit: "piece", requestedQuantity: 5, sentQuantity: 5, receivedQuantity: 0, destinationMatched: true, unitCostSnapshot: 2,
  inTransitQuantity: 5, receivableQuantity: 5, rejectedQuantity: 0, returnedQuantity: 0, damagedQuantity: 0, missingQuantity: 0,
};
const transfer: InventoryTransfer = {
  id: "transfer", transferNumber: "TR-001", sourceStoreId: "north", sourceStoreName: "North",
  destinationStoreId: "south", destinationStoreName: "South", direction: "inbound", revision: 2, status: "sent",
  createdAt: "2026-12-01", resolutions: [], receipts: [], items: [water],
};
const props = { onCancel: vi.fn(), onSaved: vi.fn() };
const product: Product = { id: water.sourceProductId, name: "Water", storeId: "north", categoryId: "c",
  sku: water.sku, barcode: water.barcode, price: 3, stockQty: 10, unit: "piece", trackStock: true, active: true, modifierGroupIds: [] };
const edit = () => <DraftTransfer {...props} transfer={{ ...transfer, status: "draft", direction: "outbound" }}
  stores={[{ id: "south", name: "South", currency: "ILS" }]} />;

function mount(content: React.ReactNode, locale = "en") {
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  renderHook(useScannerGuard);
  render(<QueryClientProvider client={client}><I18nProvider>{content}</I18nProvider></QueryClientProvider>);
  return client;
}

beforeEach(() => { vi.stubGlobal("React", React); });
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"])("locates without counting and only posts the explicitly confirmed quantity in %s", async locale => {
  mount(<ReceiveTransfer {...props} transfer={transfer} />, locale);
  const scanner = screen.getByRole("searchbox");
  const quantity = screen.getByRole("textbox", { name: /Water|مياه/ });
  const confirm = screen.getByRole("button", { name: /Confirm delivery|تأكيد الاستلام/ });
  scanner.focus();
  fireEvent.change(scanner, { target: { value: "٠٠١١٠٦" } });
  fireEvent.keyDown(scanner, { key: "Tab" });
  expect(quantity).toHaveFocus();
  expect(quantity).toHaveValue("");
  expect(confirm).toBeDisabled();
  fireEvent.change(quantity, { target: { value: "٦" } });
  fireEvent.keyDown(quantity, { key: "Enter" });
  expect(quantity).toHaveFocus();
  expect(confirm).toBeDisabled();
  fireEvent.change(quantity, { target: { value: "٣" } });
  for (const suffix of ["Tab", "Enter"]) {
    fireEvent.keyDown(quantity, { key: "Enter" });
    expect(scanner).toHaveFocus();
    for (const key of ["F9", ..."w-1", suffix]) fireEvent.keyDown(scanner, { key });
    expect(quantity).toHaveFocus();
    expect(quantity).toHaveValue("3");
    expect(scanner).toHaveValue("");
  }
  expect(api.inventoryTransfers.receive).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(api.inventoryTransfers.receive).toHaveBeenCalledExactlyOnceWith(transfer.id, {
    expectedRevision: 2, items: [{ itemId: water.id, quantity: 3 }],
  }));
});

it("refuses missing, completed and ambiguous codes without changing a partial receipt", () => {
  const completed = { ...water, id: "done", productName: "Juice", barcode: "007", receivedQuantity: 5, receivableQuantity: 0, inTransitQuantity: 0 };
  mount(<ReceiveTransfer {...props} transfer={{ ...transfer, items: [water, completed] }} />);
  const scanner = screen.getByRole("searchbox");
  const quantity = screen.getByRole("textbox", { name: /Water/ });
  fireEvent.change(quantity, { target: { value: "2" } });
  scanner.focus();
  for (const code of ["1106", "007", "W-1"]) {
    fireEvent.change(scanner, { target: { value: code } });
    fireEvent.keyDown(scanner, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent(code === "W-1" ? /Several/ : /remaining/);
    expect(scanner).toHaveFocus();
    expect(scanner).toHaveValue("");
    expect(quantity).toHaveValue("2");
  }
  fireEvent.change(scanner, { target: { value: "001106" } });
  fireEvent.keyDown(scanner, { key: "Enter" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(quantity).toHaveFocus();
  expect(quantity).toHaveValue("2");
  expect(api.inventoryTransfers.receive).not.toHaveBeenCalled();
});

it("keeps the saved draft identifiers when a catalog refresh precedes an edit", async () => {
  vi.mocked(api.products.list).mockResolvedValue([{ ...product, barcode: "001107" }]);
  mount(edit());
  expect(await screen.findByRole("alert")).toHaveTextContent("Remove the item and scan it again");
  expect(screen.getByRole("textbox", { name: /Qty.*Water/ })).toHaveValue("5");
  expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
  expect(api.inventoryTransfers.update).not.toHaveBeenCalled();
});

it("retries the original draft after a lost reply even if a reconnect refreshes the catalog", async () => {
  vi.mocked(api.products.list).mockResolvedValueOnce([product]).mockResolvedValue([{ ...product, barcode: "001107", unit: "box" }]);
  const update = vi.mocked(api.inventoryTransfers.update).mockRejectedValueOnce(new Error("Interrupted")).mockResolvedValue(transfer);
  const client = mount(edit());
  const quantity = await screen.findByRole("textbox", { name: /Qty.*Water/ });
  const save = screen.getByRole("button", { name: "Save draft" });
  fireEvent.change(quantity, { target: { value: "3" } });
  fireEvent.click(save);
  await screen.findByRole("alert");
  await act(async () => { await client.refetchQueries({ queryKey: ["products"] }); });
  expect(client.getQueryData(["products", "transfers", "north"])).toMatchObject([{ barcode: "001107", unit: "box" }]);
  expect(quantity).toHaveAccessibleName(/Qty.*001106.*piece/i);
  expect(quantity).toHaveValue("3");
  expect(quantity).toBeDisabled();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][1]).toMatchObject({ expectedRevision: 2, items: [
    { productId: "water", quantity: 3, expectedSaleUnit: "piece", scannedCodes: ["w-1", "001106"] },
  ] });
  expect(update.mock.calls).toEqual([update.mock.calls[0], update.mock.calls[0]]);
});
