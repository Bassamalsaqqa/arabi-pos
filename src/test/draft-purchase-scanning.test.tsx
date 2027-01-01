import { ApiError } from "@/services/http";
import { readDelivery } from "@/features/purchase-orders/scanRecovery";
import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchCamera } from "@/components/camera/session";
import { StockPicker } from "@/components/StockPicker";
import { DraftPurchase } from "@/features/purchase-orders/DraftPurchase";
import { scanEvent, useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession, Product, PurchaseOrder } from "@/types";

const water: Product = { id: "w", name: "Water", nameAr: "مياه", storeId: "s", categoryId: "c",
  barcode: "001204", sku: "W-01", price: 3.5, cost: 2, unit: "piece", active: true, trackStock: true, modifierGroupIds: [] };
const dates: Product = { ...water, id: "d", name: "Dates", nameAr: "تمر", barcode: "00800", sku: "D1", unit: "kg", cost: 18 };
const juice: Product = { ...water, id: "j", name: "Juice", nameAr: "عصير", barcode: "01234565", sku: "J-1", unit: "box" };
const order: PurchaseOrder = { id: "po", storeId: "s", orderNumber: "PO1", supplierId: "farm", supplierName: "Farm",
  revision: 1, status: "draft", estimatedTotal: 24, createdAt: "2026-12-01", receipts: [], returns: [],
  items: [{ id: "li", productId: water.id, productName: water.name, unit: "piece", orderedQuantity: 12, estimatedUnitCost: 2,
    acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0 }] };

let restricted: boolean;
vi.mock("@/components/camera/session", () => ({ watchCamera: vi.fn() }));
vi.mock("@/components/QuickProduct", () => ({
  QuickProduct: ({ code, onCreated }: { code: string; onCreated: (p: Product) => void }) =>
    <button onClick={() => onCreated({ ...water, id: "new", name: "Milk", barcode: code, sku: "", cost: undefined })}>Register {code}</button>,
}));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" }, abilities: ["catalog.write"], restricted }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  supplierBills: { listSuppliers: async () => [{ id: "farm", name: "Farm" }] },
  purchaseOrders: { create: vi.fn(), update: vi.fn() },
  products: { list: async () => [water, dates, juice] },
} }));

const button = (name: string) => screen.getByRole("button", { name });
const field = (name: RegExp) => screen.getByRole("textbox", { name });
const fill = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const scan = (input: HTMLElement, detail: string) => fireEvent(input, new CustomEvent(scanEvent, { detail }));
function Guard() {
  useScannerGuard();
  return null;
}
async function mount(direct = true, edit?: PurchaseOrder) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider><Guard />
    <DraftPurchase direct={direct} order={edit} onSaved={vi.fn()} onCancel={vi.fn()} />
  </I18nProvider></QueryClientProvider>);
  const input = await screen.findByRole("searchbox");
  if (readDelivery(direct).command) return input;
  await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled());
  if (!edit) fill(screen.getByRole("combobox"), "farm");
  input.focus();
  return input;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  restricted = false;
  localStorage.setItem("pos.locale", "en");
  vi.mocked(api.purchaseOrders.create).mockResolvedValue(order);
  vi.mocked(api.purchaseOrders.update).mockResolvedValue(order);
});
afterEach(() => {
  cleanup();
  config.apiMode = "mock";
  vi.restoreAllMocks();
  localStorage.clear();
  setPreferenceScope(null);
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("passes normalized exact codes on scans and only the selected product on a manual pick", () => {
  const pick = vi.fn(), repeat = vi.fn();
  render(<I18nProvider><StockPicker products={[water, juice]} chosen={[]} onPick={pick} onRepeat={repeat} /></I18nProvider>);
  const input = screen.getByRole("searchbox");
  act(() => {
    for (const detail of [" ٠٠١٢٠٤ ", "W-٠١"]) input.dispatchEvent(new CustomEvent(scanEvent, { detail }));
  });
  expect(pick).toHaveBeenCalledExactlyOnceWith(water, "001204");
  expect(repeat).toHaveBeenCalledExactlyOnceWith(water, "w-01");
  fill(input, "Juice");
  fireEvent.click(screen.getByRole("button", { name: /Juice/ }));
  expect(pick).toHaveBeenNthCalledWith(2, juice);
});

it("locates by default, adds 100 rapid scans to the typed total, and undoes just the last piece", async () => {
  localStorage.setItem("pos.locale", "ar");
  const input = await mount();
  expect(button("امسح ثم أدخل الكمية")).toHaveAttribute("aria-pressed", "true");
  scan(input, "٠٠١٢٠٤");
  const quantity = field(/الكمية.*مياه/);
  expect(quantity).toHaveFocus();
  fill(quantity, "12");
  scan(input, "W-01");
  expect(quantity).toHaveValue("12");
  fireEvent.click(button("امسح كل قطعة"));
  expect(input).toHaveFocus();
  for (const key of ["F9", ..."001204", "Tab"]) fireEvent.keyDown(input, { key });
  expect(input).toHaveValue("");
  act(() => {
    for (let i = 1; i < 100; i++) {
      input.dispatchEvent(new CustomEvent(scanEvent, { detail: i < 30 || i % 2 === 0 ? "w-01" : "J-1" }));
    }
  });
  expect(quantity).toHaveValue("77");
  expect(field(/الكمية.*عصير/)).toHaveValue("35");
  expect(input).toHaveFocus();
  fireEvent.click(button("تراجع"));
  expect(input).toHaveFocus();
  expect(field(/الكمية.*عصير/)).toHaveValue("34");
  expect(api.purchaseOrders.create).not.toHaveBeenCalled();
  fireEvent.click(button("مراجعة الاستلام"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledWith(expect.objectContaining({
    items: [{ productId: "w", quantity: 77, unitCost: 2, expectedSaleUnit: "piece", scannedCodes: ["001204", "w-01"] },
      { productId: "j", quantity: 34, unitCost: 2, expectedSaleUnit: "box", scannedCodes: ["j-1"] }],
  })));
});

it("shows live camera feedback, can undo a first scan, and stops for manual measurement", async () => {
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  fireEvent.click(button("Scan with camera"));
  const [, signal, camera] = vi.mocked(watchCamera).mock.calls[0];
  await act(async () => { await camera.scan("001204"); });
  expect(screen.getByRole("dialog")).toHaveTextContent(/Last item.*Water.*1/);
  fireEvent.click(button("Undo"));
  await act(async () => { await camera.scan("001204"); });
  fireEvent.click(button("+1"));
  expect(screen.getByRole("dialog")).toHaveTextContent(/Last item.*Water.*2/);
  expect(signal.aborted).toBe(false);
  await act(async () => { await camera.scan("00800"); });
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(field(/Qty.*Water/)).toHaveValue("2");
  const weight = field(/Qty.*Dates.*\bg\b/);
  expect(weight).toHaveFocus();
  expect(weight).toHaveValue("");
  expect(screen.queryByRole("button", { name: "+1" })).toBeNull();
  expect(button("Review delivery")).toBeDisabled();
  fill(weight, "750");
  fireEvent.keyDown(weight, { key: "Enter" });
  expect(input).toHaveFocus();
  scan(input, "D1");
  expect(weight).toHaveValue("750");
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledWith(expect.objectContaining({
    items: expect.arrayContaining([{ productId: "d", quantity: 0.75, unitCost: 18, expectedSaleUnit: "kg", scannedCodes: ["00800", "d1"] }]),
  })));
});

it("never overwrites invalid or maximum quantities with a scan, or undoes a later manual edit", async () => {
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  scan(input, "001204");
  const quantity = field(/Qty.*Water/);
  for (const value of ["1.5", "999999999"]) {
    fill(quantity, value);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    scan(input, "W-01");
    expect(quantity).toHaveValue(value);
    expect(screen.getByText(/Not counted/)).toHaveTextContent(/w-01/);
  }
  expect(api.purchaseOrders.create).not.toHaveBeenCalled();
});

it("undo restores the typed quantity and original code without losing a revised quote or adding codes to manual lines", async () => {
  const input = await mount();
  scan(input, "001204");
  const quantity = field(/Qty.*Water/);
  fill(quantity, "12");
  fireEvent.click(button("Scan each item"));
  scan(input, "W-01");
  expect(quantity).toHaveValue("13");
  fill(field(/Unit cost.*Water/), "1.95");
  fireEvent.click(button("Undo"));
  expect(quantity).toHaveValue("12");
  fireEvent.click(button("Scan then enter quantity"));
  fill(input, "001204");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(quantity).toHaveFocus();
  expect(quantity).toHaveValue("12");
  fill(input, "Juice");
  fireEvent.click(screen.getByRole("button", { name: /Juice/ }));
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledWith(expect.objectContaining({
    items: [{ productId: "w", quantity: 12, unitCost: 1.95, supplierCostEntered: true, expectedSaleUnit: "piece", scannedCodes: ["001204"] },
      { productId: "j", quantity: 1, unitCost: 2, expectedSaleUnit: "box" }],
  })));
});

it.each([true, false])("keeps the scanned registration code and needs a quote (direct %s)", async direct => {
  const input = await mount(direct);
  if (direct) fireEvent.click(button("Scan each item"));
  scan(input, "٠٠٠١٢");
  fireEvent.click(button("Add product"));
  fireEvent.click(button("Register 00012"));
  expect(direct ? input : field(/Qty.*Milk/)).toHaveFocus();
  const save = button(direct ? "Review delivery" : "Save draft");
  expect(save).toBeDisabled();
  fill(field(/Unit cost.*Milk/), "1.50");
  fireEvent.click(save);
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledWith(expect.objectContaining({
    items: [{ productId: "new", quantity: 1, unitCost: 1.5, supplierCostEntered: true, expectedSaleUnit: "piece", scannedCodes: ["00012"] }],
  })));
});

it("keeps ordinary edits in locate mode and sends only captured codes, including the first scan of a new line", async () => {
  const input = await mount(false, order);
  expect(screen.queryByRole("button", { name: "Scan each item" })).toBeNull();
  for (const code of [" W-01 ", "٠٠١٢٠٤", "w-01"]) scan(input, code);
  expect(field(/Qty.*Water/)).toHaveFocus();
  scan(input, "01234565");
  fireEvent.click(button("Save draft"));
  await waitFor(() => expect(api.purchaseOrders.update).toHaveBeenCalledWith("po", expect.objectContaining({
    expectedRevision: 1, items: [{ productId: "w", quantity: 12, unitCost: 2, expectedSaleUnit: "piece", scannedCodes: ["w-01", "001204"] },
      { productId: "j", quantity: 1, unitCost: 2, expectedSaleUnit: "box", scannedCodes: ["01234565"] }],
  })));
});

it("keeps unknown-code feedback through the next scan and denies registration to restricted users", async () => {
  restricted = true;
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  scan(input, "00012");
  scan(input, "001204");
  expect(screen.getByRole("alert")).toHaveTextContent("00012");
  expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
  expect(field(/Qty.*Water/)).toHaveValue("1");
});

it("keeps mixed direct delivery exceptions through good scans and blocks review", async () => {
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  for (const code of ["0001", "0002", "0001", "001204"]) scan(input, code);
  expect(button("Review delivery")).toBeDisabled();
  expect(screen.getByText("0002")).toBeVisible();
  expect(field(/Qty.*Water/)).toHaveValue("1");
});

it("keeps a failed correction, retries just one observation and preserves the original scan mode", async () => {
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  act(() => {
    for (const detail of ["0007", "0007", "001204"]) input.dispatchEvent(new CustomEvent(scanEvent, { detail }));
  });
  expect(button("Leave out (2)")).toBeEnabled();
  fireEvent.click(button("Scan then enter quantity"));
  fireEvent.click(button("Correct code"));
  const correction = field(/Correct code/);
  fill(correction, "0008");
  fireEvent.click(button("Use code"));
  expect(screen.getByText(/Still not added/)).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent(/Not counted \(2\).*0007/);
  fill(correction, "W-01");
  fireEvent.keyDown(correction, { key: "Enter" });
  expect(field(/Qty.*Water/)).toHaveValue("2");
  expect(button("Review delivery")).toBeDisabled();
  fireEvent.click(button("Leave out (1)"));
  expect(button("Review delivery")).toBeEnabled();
  expect(input).toHaveFocus();
});

it("does not forget repeated unknown codes when one registration succeeds", async () => {
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  scan(input, "0007");
  scan(input, "0007");
  fireEvent.click(button("Add product"));
  fireEvent.click(button("Register 0007"));
  fill(field(/Unit cost.*Milk/), "1.50");
  expect(field(/Qty.*Milk/)).toHaveValue("1");
  expect(button("Review delivery")).toBeDisabled();
  fireEvent.click(button("Retry one"));
  expect(field(/Qty.*Milk/)).toHaveValue("2");
  expect(button("Review delivery")).toBeEnabled();
});

it("restores the same operator's direct count and supplier, and clears it before handing off", async () => {
  const owner = { tenant: { id: "t" }, user: { id: "u" }, selectedStore: { id: "s" }, register: { id: "r" } } as AuthSession;
  setPreferenceScope(owner);
  const input = await mount();
  fireEvent.click(button("Scan each item"));
  scan(input, "001204");
  fill(field(/Unit cost.*Water/), "1.75");
  scan(input, "0007");
  scan(input, "001204");
  cleanup();
  setPreferenceScope({ ...owner, user: { ...owner.user, id: "another" } });
  await mount();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("textbox", { name: /Water/ })).toBeNull();
  cleanup();
  setPreferenceScope(owner);
  await mount();
  expect(button("Scan each item")).toHaveAttribute("aria-pressed", "true");
  expect(field(/Qty.*Water/)).toHaveValue("2");
  expect(field(/Unit cost.*Water/)).toHaveValue("1.75");
  expect(screen.getByRole("alert")).toHaveTextContent("0007");
  expect(button("Review delivery")).toBeDisabled();
  fireEvent.click(button("Leave out (1)"));
  cleanup();
  await mount();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field(/Qty.*Water/)).toHaveValue("2");
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    supplierId: "farm", items: [expect.objectContaining({ productId: "w", quantity: 2, unitCost: 1.75 })],
  })));
  expect(sessionStorage.length).toBe(0);
});

const config = vi.hoisted(() => ({ apiMode: "mock" }));
vi.mock("@/config/env", () => ({ runtimeConfig: config }));

function directOperator() {
  config.apiMode = "remote";
  setPreferenceScope({ tenant: { id: "t" }, user: { id: "u" }, selectedStore: { id: "s" }, register: { id: "r" } } as AuthSession);
}

it.each([8, undefined])("requires a fresh quote when a restored estimate changes from 5 to %s", async cost => {
  directOperator();
  vi.spyOn(api.products, "list").mockResolvedValueOnce([{ ...water, cost: 5 }, juice]).mockResolvedValue([{ ...water, cost }, juice]);
  const input = await mount();
  scan(input, "001204");
  scan(input, "J-1");
  fill(field(/Unit cost.*Juice/), "1.50");
  cleanup();
  await mount();
  expect(field(/Unit cost.*Juice/)).toHaveValue("1.50");
  expect(field(/Unit cost.*Water/)).toHaveValue("");
  expect(button("Review delivery")).toBeDisabled();
  fill(field(/Unit cost.*Water/), "5");
  expect(button("Review delivery")).toBeEnabled();
});

it("freezes a lost create across reopen and retries the original prices and key", async () => {
  directOperator();
  vi.mocked(api.purchaseOrders.create).mockRejectedValueOnce(new Error("lost"));
  scan(await mount(), "001204");
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(button("Try again")).toBeEnabled());
  expect(button("Scan each item")).toBeDisabled();
  cleanup();
  sessionStorage.clear();
  vi.spyOn(api.products, "list").mockResolvedValue([{ ...water, cost: 8 }]);
  await mount();
  expect(button("Scan each item")).toBeDisabled();
  expect(field(/Unit cost.*Water/)).toBeDisabled();
  expect(field(/Unit cost.*Water/)).toHaveValue("2.00");
  expect(screen.queryByRole("button", { name: /Discard/ })).toBeNull();
  fireEvent.click(button("Try again"));
  const calls = vi.mocked(api.purchaseOrders.create).mock.calls;
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[0][1]).toEqual(expect.any(String));
  expect(calls[1]).toEqual(calls[0]);
  expect(readDelivery(true).saved).toBeUndefined();
});

it("keeps an access-denied retry frozen until a confirmed validation rejection", async () => {
  directOperator();
  vi.mocked(api.purchaseOrders.create).mockRejectedValueOnce(new Error("lost"))
    .mockRejectedValueOnce(new ApiError(403, "forbidden", "denied"))
    .mockRejectedValueOnce(new ApiError(422, "validation_failed", "changed", { supplierCost: ["changed"] }));
  scan(await mount(), "001204");
  fireEvent.click(button("Review delivery"));
  for (let i = 0; i < 2; i++) {
    await waitFor(() => expect(button("Try again")).toBeEnabled());
    expect(button("Scan each item")).toBeDisabled();
    fireEvent.click(button("Try again"));
  }
  await waitFor(() => expect(button("Review delivery")).toBeEnabled());
  expect(readDelivery(true).command).toBeUndefined();
  expect(button("Scan each item")).toBeEnabled();
  fill(field(/Unit cost.*Water/), "3.00");
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledTimes(4));
  const calls = vi.mocked(api.purchaseOrders.create).mock.calls;
  expect(calls[3][1]).not.toBe(calls[0][1]);
  expect(calls[3][0].items[0].unitCost).toBe(3);
});

it("reloads another tab's count without flushing over or deleting it", async () => {
  directOperator();
  scan(await mount(), "001204");
  act(() => window.dispatchEvent(new Event("pagehide")));
  const { raw, key } = readDelivery(true);
  const peer = JSON.parse(raw!);
  peer.lines[0].quantity.text = "9";
  peer.attempt = "other";
  fill(field(/Qty.*Water/), "4");
  localStorage.setItem(key!, JSON.stringify(peer));
  act(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  expect(button("Review delivery")).toBeDisabled();
  expect(screen.queryByRole("button", { name: /Discard/ })).toBeNull();
  fireEvent.click(button("Reload current count"));
  await waitFor(() => expect(field(/Qty.*Water/)).toHaveValue("9"));
  expect(readDelivery(true).attempt).toBe("other");
  await waitFor(() => expect(button("Review delivery")).toBeEnabled());
});

it("does not create without durable storage and recovers an interrupted cleanup", async () => {
  directOperator();
  scan(await mount(), "001204");
  act(() => window.dispatchEvent(new Event("pagehide")));
  const { slot } = readDelivery(true);
  const write = Storage.prototype.setItem;
  const denied = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === slot) throw new Error("quota");
    write.call(this, key, value);
  });
  fireEvent.click(button("Review delivery"));
  await screen.findByText(/Could not update the saved count/);
  expect(field(/Unit cost.*Water/)).toBeEnabled();
  expect(api.purchaseOrders.create).not.toHaveBeenCalled();
  denied.mockRestore();
  const remove = Storage.prototype.removeItem;
  const interrupted = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    if (key === slot) throw new Error("interrupted");
    remove.call(this, key);
  });
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledTimes(1));
  interrupted.mockRestore();
  cleanup();
  await mount();
  expect(field(/Qty.*Water/)).toBeDisabled();
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledTimes(2));
  const calls = vi.mocked(api.purchaseOrders.create).mock.calls;
  expect(calls[0]).toEqual(calls[1]);
  expect(readDelivery(true).saved).toBeUndefined();
});

it("requires reconciliation instead of discarding an unreadable create reservation", async () => {
  directOperator();
  const slot = readDelivery(true).slot!;
  localStorage.setItem(slot, "{");
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><I18nProvider>
    <DraftPurchase direct onSaved={vi.fn()} onCancel={vi.fn()} />
  </I18nProvider></QueryClientProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent("Check purchase orders");
  expect(screen.queryByRole("button", { name: /Discard/ })).toBeNull();
  expect(button("Review delivery")).toBeDisabled();
  expect(localStorage.getItem(slot)).toBe("{");
});

it("rechecks a changed automatic cost after quota prevents reservation before POST", async () => {
  directOperator();
  vi.spyOn(api.products, "list").mockResolvedValueOnce([{ ...water, cost: 5 }]).mockResolvedValue([{ ...water, cost: 8 }]);
  scan(await mount(), "001204");
  expect(field(/Unit cost.*Water/)).toHaveValue("5.00");
  const { slot } = readDelivery(true);
  const write = Storage.prototype.setItem;
  const denied = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === slot) throw new Error("quota");
    write.call(this, key, value);
  });
  fireEvent.click(button("Review delivery"));
  await screen.findByText(/Could not update the saved count/);
  denied.mockRestore();
  await waitFor(() => expect(field(/Unit cost.*Water/)).toHaveValue(""));
  expect(button("Review delivery")).toBeDisabled();
  expect(api.purchaseOrders.create).not.toHaveBeenCalled();
  fill(field(/Unit cost.*Water/), "8");
  fireEvent.click(button("Review delivery"));
  await waitFor(() => expect(api.purchaseOrders.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ items: [expect.objectContaining({ unitCost: 8 })] }), expect.any(String)));
});
