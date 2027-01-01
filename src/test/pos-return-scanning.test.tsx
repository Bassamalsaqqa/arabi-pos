import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TopBarSlotProvider } from "@/app/TopBarSlot";
import PosPage from "@/features/pos/PosPage";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { scanEvent, useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import { draftKey, loadDraft, ticketScope } from "@/services/ticketStorage";
import type { Order, Product } from "@/types";

const water: Product = {
  id: "a", storeId: "shop", categoryId: "drinks", name: "Water", nameAr: "مي", price: 3.5,
  barcode: "00123457", sku: "WTR", unit: "piece", active: true, modifierGroupIds: [], stockQty: 80, trackStock: true,
};
const milk = { ...water, id: "b", name: "Milk", nameAr: "حليب", barcode: "036000291452", sku: "MLK" };
const newCode = "00098765";
const scope = ticketScope("shop", "cashier");
let abilities: string[];
let code: string;
let outcome: unknown;
vi.mock("@/components/CameraScan", () => ({
  CameraScan: ({ onScan, disabled, continuous, children }: React.ComponentProps<typeof import("@/components/CameraScan").CameraScan>) =>
    <><button disabled={disabled} onClick={() => { outcome = onScan(code); }}>Camera</button>
      {continuous && <div data-testid="continuous">{children}</div>}</>,
}));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  user: { id: "cashier", role: "cashier" }, selectedStore: { id: "shop" }, abilities, restricted: false,
}) }));
vi.mock("@/app/StoreProvider", () => ({
  useStore: () => ({ store: { id: "shop", settings: { operations: {}, payments: { cashEnabled: true } } } }),
  useCurrency: () => "ILS",
}));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  products: { list: vi.fn(), matches: vi.fn(), create: vi.fn() },
  categories: { list: async () => [] },
  orders: { checkout: vi.fn(), refundedByItem: vi.fn(), quoteRefund: vi.fn() },
  cashSessions: { current: async () => ({ id: "shift" }) },
  staffAccess: { listRegisters: async () => [] },
  heldOrders: { count: async () => 0 },
  modifiers: { list: async () => [] },
} }));
beforeEach(() => {
  vi.stubGlobal("React", React);
  abilities = ["pos.sell", "catalog.write"];
  code = water.barcode!;
  outcome = undefined;
  vi.mocked(api.products.list).mockResolvedValue([water, milk]);
  vi.mocked(api.products.matches).mockResolvedValue([]);
  vi.mocked(api.orders.refundedByItem).mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

function mount(content: React.ReactNode, locale: "ar" | "en" = "en") {
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  renderHook(useScannerGuard);
  render(<MemoryRouter><QueryClientProvider client={client}><I18nProvider>
    <TopBarSlotProvider>{content}</TopBarSlotProvider>
  </I18nProvider></QueryClientProvider></MemoryRouter>);
  return client;
}

async function ready(locale: "ar" | "en" = "en") {
  const client = mount(<PosPage />, locale);
  await waitFor(() => expect(document.querySelector(".till-grid button")).toBeEnabled());
  return client;
}
const scan = (code: string) => window.dispatchEvent(new CustomEvent(scanEvent, { detail: code }));
const quantities = () => loadDraft(scope)?.lines.map(l => [l.product.id, l.quantity]);

it("preserves 100 scan events, including A A B behind a delayed first lookup", async () => {
  vi.mocked(api.products.list).mockResolvedValueOnce([milk]);
  let release!: (items: Product[]) => void;
  vi.mocked(api.products.matches).mockReturnValueOnce(new Promise(resolve => { release = resolve; }))
    .mockResolvedValue([water]);
  await ready("ar");
  const codes = [water.barcode!, water.barcode!, milk.barcode!, ...Array<string>(31).fill(water.barcode!),
    ...Array<string>(66).fill("").map((_, i) => i % 2 ? water.barcode! : milk.barcode!)];
  act(() => { codes.forEach(scan); });
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith(water.barcode));
  expect(quantities()).toBeUndefined();
  await act(async () => release([water]));
  await waitFor(() => expect(quantities()).toEqual([["a", 66], ["b", 34]]));
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("keeps focus through consecutive F9 scans with mixed Enter and Tab suffixes", async () => {
  await ready("ar");
  const search = screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"]);
  search.focus();
  for (const [value, suffix] of [["٠٠١٢٣٤٥٧", "Enter"], [water.barcode!, "Tab"], [milk.barcode, "Enter"]]) {
    for (const key of ["F9", ...value, suffix]) fireEvent.keyDown(search, { key });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
  }
  expect(quantities()).toEqual([["a", 2], ["b", 1]]);
  expect(screen.getByTestId("ticket-add")).toHaveTextContent("حليب");
  expect(screen.getByLabelText(dictionaries.ar["pos.cashTender"])).toHaveValue("");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("keeps the basket while creating an unknown item and never sells zero opening stock", async () => {
  vi.mocked(api.products.create).mockResolvedValue({ ...water, id: "new", barcode: newCode, sku: undefined, stockQty: 0 });
  await ready();
  act(() => { scan(water.barcode!); scan(newCode); });
  const create = await screen.findByRole("button", { name: "Add product" });
  const original = loadDraft(scope);
  fireEvent.click(create);
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Juice" } });
  fireEvent.change(screen.getByLabelText("Sale price per piece"), { target: { value: "4" } });
  fireEvent.click(await screen.findByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.products.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ barcode: newCode, name: "Juice", stockQty: 0 }));
  expect(api.products.list).toHaveBeenCalledTimes(3);
  expect(loadDraft(scope)).toEqual(original);
  expect(quantities()).toEqual([["a", 1]]);
});

it.each(["same", "reassigned", "repriced"])("rechecks a concurrently registered product before adding it · %s", async change => {
  const existing = { ...milk, id: "new", sku: "other", barcode: newCode };
  const latest = change === "reassigned" ? { ...existing, id: "replacement" } : change === "repriced" ? { ...existing, price: 4 } : existing;
  vi.mocked(api.products.list).mockResolvedValueOnce([water]).mockResolvedValueOnce([existing]).mockResolvedValue([water, latest]);
  vi.mocked(api.products.matches).mockResolvedValueOnce([]).mockResolvedValue([latest]);
  await ready();
  act(() => { scan(water.barcode!); scan(newCode); });
  fireEvent.click(await screen.findByRole("button", { name: "Add product" }));
  fireEvent.click(await screen.findByRole("button", { name: "Use existing product" }));
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledTimes(2));
  if (change === "repriced") {
    const review = await screen.findByRole("dialog", { name: dictionaries.en["pos.scan.priceChanged"] });
    expect(quantities()).toEqual([["a", 1]]);
    fireEvent.click(within(review).getByRole("button", { name: /Milk/ }));
  }
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  expect(quantities()).toEqual(change === "reassigned" ? [["a", 1]] : [["a", 1], ["new", 1]]);
  if (change === "repriced") expect(loadDraft(scope)!.lines[1].product.price).toBe(4);
  expect(api.products.create).not.toHaveBeenCalled();
});

it("offers in-person help in Arabic without catalog permission", async () => {
  abilities = ["pos.sell"];
  await ready("ar");
  act(() => { scan("٠٠٠٩٨٧٦٥"); });
  expect(await screen.findByText(/اطلب مساعدة/)).toBeVisible();
  expect(screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"])).toHaveValue(newCode);
  expect(screen.queryByText("إضافة منتج")).toBeNull();
  expect(quantities()).toBeUndefined();
});

function typeCode(field: HTMLElement, value: string) {
  let text = "";
  for (const key of value) {
    const shiftKey = /[A-Z]/.test(key);
    if (shiftKey) fireEvent.keyDown(field, { key: "Shift", shiftKey });
    fireEvent.keyDown(field, { key, shiftKey });
    fireEvent.change(field, { target: { value: text += key } });
    if (shiftKey) fireEvent.keyUp(field, { key: "Shift" });
  }
}

it("accepts an unprefixed Tab wedge, allows keyboard navigation and undoes only the last scan", async () => {
  await ready();
  const field = screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]);
  field.focus();
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);
  fireEvent.change(field, { target: { value: "water" } });
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);
  typeCode(field, water.barcode!);
  expect(fireEvent.keyDown(field, { key: "Tab", shiftKey: true })).toBe(true);
  typeCode(field, milk.barcode);
  expect(fireEvent.keyDown(field, { key: "Tab", isComposing: true })).toBe(true);
  expect(quantities()).toBeUndefined();
  fireEvent.change(field, { target: { value: "" } });
  for (const value of [water.barcode!, "٠٠١٢٣٤٥٧", milk.barcode]) {
    typeCode(field, value);
    expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(false);
    expect(field).toHaveValue("");
  }
  expect(quantities()).toEqual([["a", 2], ["b", 1]]);
  fireEvent.click(screen.getByRole("button", { name: "Undo scan" }));
  expect(quantities()).toEqual([["a", 2]]);
  expect(screen.queryByRole("button", { name: "Undo scan" })).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("retains Shift-encoded characters in an unprefixed Code 128 scan ending with Tab", async () => {
  vi.mocked(api.products.list).mockResolvedValue([{ ...water, sku: "123A45" }]);
  await ready();
  const field = screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]);
  field.focus();
  typeCode(field, "123A45");
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(false);
  expect(field).toHaveValue("");
  expect(quantities()).toEqual([["a", 1]]);
});

it("keeps a failed lookup available for retry without offering to register it", async () => {
  vi.mocked(api.products.matches).mockRejectedValueOnce(new Error("Offline"));
  await ready();
  const field = screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]);
  field.focus();
  act(() => { scan(newCode); });
  await waitFor(() => expect(field).toHaveValue(newCode));
  expect((field as HTMLInputElement).selectionStart).toBe(0);
  expect((field as HTMLInputElement).selectionEnd).toBe(newCode.length);
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(true);
  expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
  expect(quantities()).toBeUndefined();
});

it.each([{ storeId: "other" }, { active: false }, { barcode: "changed" }])(
  "rejects an inconsistent lookup without adding or offering creation · %j", async change => {
    vi.mocked(api.products.matches).mockResolvedValueOnce([{ ...water, barcode: newCode, ...change }]);
    await ready();
    act(() => { scan(newCode); });
    await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"])).toHaveValue(newCode));
    expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
    expect(quantities()).toBeUndefined();
  },
);

it("keeps a delayed miss identifiable alongside newer search text", async () => {
  let release!: (items: Product[]) => void;
  vi.mocked(api.products.matches).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  await ready();
  const field = screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]);
  field.focus();
  act(() => { scan(newCode); scan(water.barcode!); });
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith(newCode));
  fireEvent.change(field, { target: { value: "milk" } });
  await act(async () => release([]));
  expect(field).toHaveValue("milk");
  expect(field).toHaveFocus();
  expect(quantities()).toEqual([["a", 1]]);
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(newCode);
});

it("honors the F9 and Tab suffix in manual entry and keeps payment entry outside the scanner", async () => {
  await ready();
  const open = screen.getByLabelText(dictionaries.en["pos.scan.open"]);
  fireEvent.click(open);
  const field = screen.getByLabelText(dictionaries.en["pos.scan.manual"]);
  field.focus();
  for (const key of ["F9", ...water.barcode!, "Tab"]) fireEvent.keyDown(field, { key });
  expect(quantities()).toEqual([["a", 1]]);
  const cash = screen.getByLabelText(dictionaries.en["pos.cashTender"]);
  fireEvent.change(cash, { target: { value: "10" } });
  expect(open).toBeDisabled();
  const paid = loadDraft(scope);
  act(() => { scan(milk.barcode); });
  expect(loadDraft(scope)).toEqual(paid);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("shows the last item and corrects a continuous scan in one step without changing earlier code evidence", async () => {
  await ready();
  act(() => { scan("WTR"); });
  const original = loadDraft(scope)!.lines;
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.scan.open"]));
  const camera = await screen.findByText("Camera");
  fireEvent.click(camera);
  const panel = screen.getByTestId("continuous");
  expect(panel).toHaveTextContent("Water");
  expect(panel).toHaveTextContent("2");
  fireEvent.click(within(panel).getByText("Undo scan"));
  expect(loadDraft(scope)!.lines).toEqual(original);
  fireEvent.click(camera);
  fireEvent.click(within(panel).getByText("+1"));
  expect(quantities()).toEqual([["a", 3]]);
  fireEvent.click(within(panel).getByText("Undo scan"));
  expect(quantities()).toEqual([["a", 2]]);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("refuses another unit when the last one was scanned and allows undo of the accepted unit", async () => {
  vi.mocked(api.products.list).mockResolvedValue([{ ...water, stockQty: 1 }]);
  await ready("ar");
  fireEvent.click(screen.getByLabelText(dictionaries.ar["pos.scan.open"]));
  const camera = await screen.findByText("Camera");
  fireEvent.click(camera);
  await expect(outcome).resolves.toBe("accepted");
  const panel = within(screen.getByTestId("continuous"));
  expect(panel.queryByText("+1")).toBeNull();
  fireEvent.click(camera);
  await expect(outcome).resolves.toBe("excess");
  expect(panel.getByRole("alert")).toHaveTextContent(dictionaries.ar["pos.stock.out"]);
  expect(quantities()).toEqual([["a", 1]]);
  const ticket = loadDraft(scope)!.ticketId;
  fireEvent.click(panel.getByText("تراجع عن المسح"));
  expect(loadDraft(scope)).toBeNull();
  fireEvent.click(camera);
  expect(quantities()).toEqual([["a", 1]]);
  expect(loadDraft(scope)!.ticketId).not.toBe(ticket);
});

it("does not signal success when the scan cannot be saved", async () => {
  await ready();
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.scan.open"]));
  const camera = await screen.findByText("Camera");
  const write = Storage.prototype.setItem;
  const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === draftKey(scope)) throw new Error("Storage full");
    write.call(this, key, value);
  });
  try {
    fireEvent.click(camera);
    await expect(outcome).resolves.toBe("rejected");
    expect(quantities()).toBeUndefined();
    expect(api.orders.checkout).not.toHaveBeenCalled();
  } finally {
    storage.mockRestore();
  }
});

it("accepts a remote camera match only after the line reaches the draft", async () => {
  vi.mocked(api.products.list).mockResolvedValue([milk]);
  vi.mocked(api.products.matches).mockResolvedValue([water]);
  await ready();
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.scan.open"]));
  fireEvent.click(await screen.findByText("Camera"));
  expect(quantities()).toBeUndefined();
  await act(async () => { await expect(outcome).resolves.toBe("accepted"); });
  expect(quantities()).toEqual([["a", 1]]);
});

it.each(["ambiguous", "rejected"] as const)("reports %s without claiming a camera addition", async result => {
  if (result === "ambiguous") vi.mocked(api.products.list).mockResolvedValue([water, { ...milk, sku: code }]);
  else code = newCode;
  await ready();
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.scan.open"]));
  fireEvent.click(await screen.findByText("Camera"));
  await act(async () => { await expect(outcome).resolves.toBe(result); });
  expect(quantities()).toBeUndefined();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("closes the camera for a measured item and waits for explicit quantity confirmation", async () => {
  vi.mocked(api.products.list).mockResolvedValue([{ ...water, unit: "liter" }]);
  await ready();
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.scan.open"]));
  fireEvent.click(await screen.findByText("Camera"));
  await screen.findByRole("dialog", { name: water.name });
  await expect(outcome).resolves.toBe("measurement");
  expect(screen.queryByText("Camera")).toBeNull();
  expect(quantities()).toBeUndefined();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

const order: Order = {
  id: "sale", receiptNumber: "002", storeId: "shop", cashierId: "cashier", cashSessionId: "shift",
  status: "completed", createdAt: "2026-12-01", subtotal: 14, discount: 0, total: 14,
  payments: [{ id: "cash", method: "cash", amount: 14 }],
  items: [water, milk].map(p => ({ id: "line-" + p.id, productId: p.id, name: p.name, barcode: p.barcode, sku: p.sku,
    unit: p.unit, unitPrice: 3.5, quantity: 2, lineTotal: 7, modifiers: [] })),
};
it("locates only a unique, returnable receipt line without quoting or submitting", async () => {
  const submit = vi.fn();
  const receipt = { ...order, items: [...order.items, { ...order.items[0], id: "damaged", sku: milk.barcode, barcode: "00003" }] };
  vi.mocked(api.orders.refundedByItem).mockResolvedValue({ damaged: 2 });
  mount(<RefundDialog order={receipt} open cashierId="cashier" sessionId="shift" onSubmit={submit} onClose={vi.fn()} />);
  const field = await screen.findByLabelText("Scan to find a receipt item");
  field.focus();
  for (const key of ["F9", ..."٠٠١٢٣٤٥٧", "Tab"]) fireEvent.keyDown(field, { key });
  typeCode(field, "٠٠١٢٣٤٥٧");
  expect(fireEvent.keyDown(field, { key: "Tab" })).toBe(false);
  expect(field).toHaveValue("");
  const rows = screen.getAllByRole("article");
  expect(rows[0]).toHaveAttribute("aria-current", "true");
  expect(field).toHaveFocus();
  const camera = screen.getByText("Camera");
  code = "mlk";
  fireEvent.click(camera);
  expect(rows[1]).toHaveAttribute("aria-current", "true");
  for (const [raw, error] of [[milk.barcode, /several/i], ["00003", /already returned/i], ["00000", /not on this receipt/i]] as const) {
    code = raw;
    fireEvent.click(camera);
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(rows.every(row => !row.hasAttribute("aria-current"))).toBe(true);
  }
  expect(within(rows[0]).getByRole("textbox")).toHaveValue("");
  expect(within(rows[1]).getByRole("textbox")).toHaveValue("");
  expect(api.products.matches).not.toHaveBeenCalled();
  expect(api.orders.quoteRefund).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});
