import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { scanEvent } from "@/hooks/useScannerGuard";
import { ApiError } from "@/services/http";
import type { Product } from "@/types";
import ProductsPage from "./ProductsPage";

const water: Product = {
  id: "a", storeId: "s", categoryId: "c", name: "Water", nameAr: "مياه", active: true,
  barcode: "00123", price: 3.5, stockQty: 7, trackStock: true, unit: "piece", modifierGroupIds: [],
};
const bread = { ...water, id: "b", name: "Bread", nameAr: "خبز", barcode: undefined, sku: "B-00123" };
const list = vi.fn(async (): Promise<Product[]> => [water, bread]);
const adjust = vi.fn();
const pending = vi.fn();
const auth = { selectedStore: { id: "s" }, abilities: ["*"] };
let cameraCode = "";
vi.mock("@/components/camera/session", () => ({
  watchCamera: (_video: HTMLVideoElement, _signal: AbortSignal, handlers: { scan: (code: string) => void }) =>
    handlers.scan(cameraCode),
}));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: null }), useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  categories: { list: async () => [] }, modifiers: { list: async () => [] },
  products: { list: () => list(), pendingAdjustment: () => pending(), adjustStock: (...args: unknown[]) => adjust(...args) },
} }));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><I18nProvider>
    <ProductsPage />
  </I18nProvider></QueryClientProvider></MemoryRouter>);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  auth.abilities = ["*"];
  pending.mockReturnValue(null);
  cameraCode = "00123";
  localStorage.setItem("pos.locale", "ar");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.removeItem("pos.locale");
});

it.each(["Enter", "Tab"])("resolves a submitted barcode exactly even when it is part of another SKU · %s", async key => {
  mount();
  await screen.findByText("مياه");
  const search = screen.getByRole("textbox");
  fireEvent.change(search, { target: { value: "٠٠١٢٣" } });
  expect(screen.getByText("خبز")).toBeVisible();
  fireEvent.keyDown(search, { key });
  expect(screen.queryByText("خبز")).toBeNull();
  expect(screen.getByText("مياه")).toBeVisible();
});

it("finds an inactive SKU from a scanner instead of suggesting a duplicate", async () => {
  list.mockResolvedValueOnce([water, { ...bread, active: false }]);
  mount();
  await screen.findByText("مياه");
  fireEvent(screen.getByRole("textbox"), new CustomEvent(scanEvent, { detail: "b-00123" }));
  expect(screen.queryByText("خبز")).toBeVisible();
  expect(screen.queryByText("مياه")).toBeNull();
});

it("keeps a typed product name searchable but never accepts just a prefix of a Code 128 identifier", async () => {
  mount();
  await screen.findByText("مياه");
  const search = screen.getByRole("textbox");
  fireEvent.change(search, { target: { value: "خب" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(screen.getByText("خبز")).toBeVisible();
  fireEvent.change(search, { target: { value: "B-0012" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(screen.queryByText("خبز")).toBeNull();
  expect(screen.getByText("تسجيل هذا الرمز")).toBeVisible();
});

it("offers a Code 128 label from the selected internal SKU if there is no barcode", async () => {
  mount();
  fireEvent.click(await screen.findByRole("checkbox", { name: /خبز.*B-00123/ }));
  fireEvent.click(screen.getByRole("button", { name: "ملصقات الباركود" }));
  const labels = await screen.findByRole("dialog");
  expect(labels.querySelector('svg[aria-label="B-00123"] rect')).toBeInTheDocument();
  expect(labels).not.toHaveTextContent("مياه");
  expect(within(labels).getByRole("button", { name: "طباعة الملصقات" })).toBeEnabled();
});

it("checks price and availability by camera without granting stock changes to a catalog editor", async () => {
  auth.abilities = ["catalog.write"];
  mount();
  await screen.findByText("مياه");
  fireEvent.click(within(screen.getByRole("group", { name: "السعر والمخزون" })).getByRole("button"));
  expect(screen.getByText(/3\.50/)).toBeVisible();
  expect(screen.getByText("7")).toBeVisible();
  expect(screen.queryByText("خبز")).toBeNull();
  expect(screen.queryByRole("button", { name: /تعديل المخزون/ })).toBeNull();
  fireEvent.click(screen.getByText("إضافة منتج"));
  const editor = within(screen.getByRole("dialog"));
  fireEvent.click(editor.getByRole("switch", { name: "تتبع المخزون" }));
  expect(editor.getByText("الكمية الافتتاحية")).toHaveTextContent("0");
  expect(document.getElementById("product-opening")).toBeNull();
});

it("uses the camera for an explicit stock adjustment and posts only the reviewed delta", async () => {
  localStorage.setItem("pos.locale", "en");
  mount();
  await screen.findByText("Water");
  fireEvent.click(within(screen.getByRole("group", { name: "Scan to adjust stock" })).getByRole("button"));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Water")).toBeVisible();
  expect(dialog.getByText("Save")).toBeDisabled();
  fireEvent.change(dialog.getByRole("combobox"), { target: { value: "correction" } });
  fireEvent.click(dialog.getByText("Decrease"));
  fireEvent.change(document.getElementById("adjust-quantity")!, { target: { value: "2" } });
  expect(dialog.getByText("5")).toBeVisible();
  expect(adjust).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByText("Save"));
  await waitFor(() => expect(adjust).toHaveBeenCalledWith("a", expect.objectContaining({
    reason: "correction", delta: -2, expectedSaleUnit: "piece", expectedScanCode: "00123",
  }), undefined));
});

it("keeps the original scanned identity on a pending retry, even after entering through another code", async () => {
  localStorage.setItem("pos.locale", "en");
  const body = { reason: "damage", delta: -1, expectedSaleUnit: "piece", expectedScanCode: "W-9" };
  pending.mockReturnValue({ key: "first", body });
  mount();
  await screen.findByText("Water");
  fireEvent.click(screen.getByText("Scan to adjust stock"));
  expect(within(screen.getByRole("dialog")).getByText("W-9")).toBeVisible();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Retry|Try again/ }));
  await waitFor(() => expect(adjust).toHaveBeenCalledWith("a", body, "first"));
});

it("blocks a repeat save and asks for a new scan when a product loses the code after lookup", async () => {
  localStorage.setItem("pos.locale", "en");
  adjust.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Changed", { expectedScanCode: ["Changed"] }));
  mount();
  await screen.findByText("Water");
  const search = screen.getByRole("textbox");
  fireEvent.change(search, { target: { value: "b-00123" } });
  fireEvent.keyDown(search, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: /Adjust stock.*Bread/ }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(document.getElementById("adjust-quantity")!, { target: { value: "1" } });
  fireEvent.click(dialog.getByText("Save"));
  expect(await dialog.findByRole("alert")).toHaveTextContent(/scan again/);
  expect(dialog.getByText("Save")).toBeDisabled();
  expect(adjust).toHaveBeenCalledWith("b", expect.objectContaining({ expectedScanCode: "b-00123" }), undefined);
});

it("never picks a stock correction target for an ambiguous code", async () => {
  list.mockResolvedValueOnce([water, { ...bread, sku: water.barcode }]);
  mount();
  await screen.findByText("مياه");
  fireEvent.click(screen.getByText("مسح لتعديل المخزون"));
  expect(screen.getByRole("alert")).toHaveTextContent(/أكثر من منتج/);
  expect(screen.queryByRole("button", { name: /^تعديل المخزون/ })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(adjust).not.toHaveBeenCalled();
});

it("offers registration with an unknown camera code intact and no stock posting", async () => {
  cameraCode = "٠٠٠٩٨٧";
  mount();
  await screen.findByText("مياه");
  fireEvent.click(screen.getByText("السعر والمخزون"));
  fireEvent.click(screen.getByText("تسجيل هذا الرمز"));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("000987")).toBeVisible();
  expect((await dialog.findByText("حفظ"))).toBeDisabled();
  expect(adjust).not.toHaveBeenCalled();
});

it("preserves the editor draft and catches a camera code assigned to an inactive SKU", async () => {
  list.mockResolvedValueOnce([water, { ...bread, active: false }]);
  localStorage.setItem("pos.locale", "en");
  mount();
  await screen.findByText("Water");
  fireEvent.click(screen.getByText("Add product"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Roll" } });
  fireEvent.change(dialog.getByLabelText("Price"), { target: { value: "2.20" } });
  cameraCode = "b-٠٠١٢٣";
  fireEvent.click(dialog.getByRole("button", { name: "Scan with camera" }));
  expect(dialog.getByLabelText("Barcode")).toHaveValue("b-00123");
  expect(dialog.getByRole("alert")).toHaveTextContent(/Bread.*Inactive/);
  expect(dialog.getByText("Save")).toBeDisabled();
  cameraCode = "000004";
  fireEvent.click(dialog.getByRole("button", { name: "Scan with camera" }));
  expect(dialog.getByLabelText("Name")).toHaveValue("Roll");
  expect(dialog.getByLabelText("Price")).toHaveValue("2.20");
  expect(dialog.getByLabelText("Barcode")).toHaveValue("000004");
  expect(dialog.getByText("Save")).toBeEnabled();
});

it("generates a printable internal code only on request and keeps the barcode empty", async () => {
  localStorage.setItem("pos.locale", "en");
  mount();
  await screen.findByText("Water");
  fireEvent.click(screen.getByText("Add product"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByText("More details"));
  const sku = dialog.getByLabelText("SKU");
  expect(sku).toHaveValue("");
  fireEvent.click(dialog.getByText("Generate label code"));
  expect((sku as HTMLInputElement).value).toMatch(/^P-[A-Z0-9]{12}$/);
  expect(dialog.getByLabelText("Barcode")).toHaveValue("");
});
