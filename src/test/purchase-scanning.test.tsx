import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StockPicker } from "@/components/StockPicker";
import { DraftPurchase } from "@/features/purchase-orders/DraftPurchase";
import { ReceivePurchase } from "@/features/purchase-orders/ReceivePurchase";
import { scanEvent, useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession, Product, PurchaseOrder } from "@/types";

const water: Product = { id: "w", name: "Water", nameAr: "مياه", storeId: "s", categoryId: "c",
  barcode: "0036000291452", sku: "WTR", price: 3.5, cost: 2, unit: "piece", active: true, trackStock: true, modifierGroupIds: [] };
const juice: Product = { ...water, id: "j", name: "Juice", nameAr: "عصير", barcode: "01234565", sku: "J-1" };
const order: PurchaseOrder = { id: "po", storeId: "s", orderNumber: "PO1", supplierId: "farm", supplierName: "Farm",
  revision: 1, status: "sent", estimatedTotal: 48, createdAt: "2026-12-01", receipts: [], returns: [],
  items: [{ id: "li", productId: water.id, productName: water.name, productNameAr: water.nameAr, unit: "piece",
    barcode: water.barcode, sku: water.sku, orderedQuantity: 24, estimatedUnitCost: 2,
    acceptedQuantity: 0, damagedQuantity: 0, rejectedQuantity: 0, returnedQuantity: 0 }] };

let products: Product[];
let abilities: string[];
vi.mock("@/components/QuickProduct", () => ({
  QuickProduct: ({ code, onCreated }: { code: string; onCreated: (p: Product) => void }) =>
    <button onClick={() => onCreated({ ...juice, barcode: code, cost: undefined, stockQty: 0 })}>Register {code}</button>,
}));
vi.mock("@/components/CameraScan", () => ({
  CameraScan: ({ onScan, disabled, continuous, children }: React.ComponentProps<typeof import("@/components/CameraScan").CameraScan>) => {
    const [open, setOpen] = React.useState(false);
    return <><button disabled={disabled} onClick={() => { setOpen(true); onScan(water.barcode!); }}>Camera</button>
      {open && continuous && <div role="dialog">{children}</div>}</>;
  },
}));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" }, abilities }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  supplierBills: { listSuppliers: async () => [{ id: "farm", name: "Farm" }] },
  purchaseOrders: { create: vi.fn(), receive: vi.fn(), pendingReceipt: () => null },
  products: { list: async () => products },
} }));

const props = { onSaved: vi.fn(), onCancel: vi.fn() };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (name: RegExp) => screen.getByRole("textbox", { name });
const fill = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
const scan = (target: HTMLElement, detail = water.barcode!) => fireEvent(target, new CustomEvent(scanEvent, { detail }));
function Guard({ children }: { children: React.ReactNode }) {
  useScannerGuard();
  return children;
}
function renderPage(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider><Guard>{children}</Guard></I18nProvider></QueryClientProvider>);
}
async function mount(children: React.ReactNode) {
  renderPage(children);
  const input = await screen.findByRole("searchbox");
  await waitFor(() => expect(input).toBeEnabled());
  input.focus();
  return input;
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "ar");
  products = [water];
  abilities = ["inventory.adjust", "catalog.write"];
});
afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("focuses the existing draft quantity without duplicating or incrementing it", async () => {
  const input = await mount(<DraftPurchase {...props} />);
  for (const key of ["F9", ...water.barcode!, "Enter"]) fireEvent.keyDown(input, { key });
  expect(input).toHaveValue("");
  const quantity = field(/الكمية.*مياه/);
  fill(quantity, "12");
  fill(input, "wtr");
  fireEvent.keyDown(input, { key: "Tab" });
  expect(quantity).toHaveFocus();
  expect(quantity).toHaveValue("12");
  expect(input).toHaveValue("");
  fireEvent.keyDown(quantity, { key: "Enter" });
  expect(input).toHaveFocus();
});

it("keeps the shared transfer picker single-select across consecutive scans and the camera", async () => {
  const pick = vi.fn();
  function TransferPicker() {
    const [chosen, setChosen] = React.useState<string[]>([]);
    return <StockPicker products={products} chosen={chosen} onPick={product => {
      pick(product);
      setChosen(ids => [...ids, product.id]);
    }} />;
  }
  const input = await mount(<TransferPicker />);
  act(() => {
    for (const detail of [water.barcode, water.sku]) input.dispatchEvent(new CustomEvent(scanEvent, { detail }));
  });
  fireEvent.click(button("Camera"));
  expect(pick).toHaveBeenCalledExactlyOnceWith(water);
  expect(screen.getByRole("alert")).toHaveTextContent("مضاف");
});

it("offers registration on a first delivery even with an empty catalog", async () => {
  products = [];
  const input = await mount(<DraftPurchase {...props} />);
  scan(input);
  expect(button(/إضافة منتج/)).toBeEnabled();
});

it("leaves acceptance blank until entered or deliberately counted", async () => {
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  const quantity = field(/المقبول.*مياه/);
  scan(input);
  expect(quantity).toHaveFocus();
  expect(quantity).toHaveValue("");
  expect(button(/تأكيد الاستلام/)).toBeDisabled();
  fireEvent.click(button(/كل قطعة/));
  scan(input);
  expect(quantity).toHaveValue("1");
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});

it("keeps the chosen supplier, earlier quantities and costs through quick registration and requires the new cost", async () => {
  localStorage.setItem("pos.locale", "en");
  const input = await mount(<DraftPurchase {...props} />);
  const supplier = screen.getByRole("combobox");
  fill(supplier, "farm");
  fireEvent.click(button("Camera"));
  fill(field(/Qty.*Water/), "8");
  fill(field(/Unit cost.*Water/), "1.95");
  fill(input, "٠١٢٣٤٥٦٥");
  fireEvent.keyDown(input, { key: "Tab" });
  fireEvent.click(button("Add product"));
  fireEvent.click(button("Register 01234565"));
  expect(supplier).toHaveValue("farm");
  expect(field(/Qty.*Water/)).toHaveValue("8");
  expect(field(/Unit cost.*Water/)).toHaveValue("1.95");
  expect(field(/Qty.*Juice/)).toHaveFocus();
  expect(field(/Unit cost.*Juice/)).toHaveValue("");
  expect(button("Save draft")).toBeDisabled();
  fill(field(/Unit cost.*Juice/), "1.50");
  expect(button("Save draft")).toBeEnabled();
  expect(api.purchaseOrders.create).not.toHaveBeenCalled();
});

it("does not register inactive, untracked or ambiguous matches or offer creation to inventory-only staff", async () => {
  localStorage.setItem("pos.locale", "en");
  products = [water, { ...juice, active: false, sku: water.barcode }, { ...juice, id: "other", barcode: "009", sku: "", trackStock: false }];
  const input = await mount(<DraftPurchase {...props} />);
  for (const [code, message] of [[water.barcode!, /Several/], [juice.barcode!, /inactive/], ["009", /tracking/]] as const) {
    scan(input, code);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
  }
  cleanup();
  abilities = ["inventory.adjust"];
  scan(await mount(<DraftPurchase {...props} />), "0001");
  expect(screen.getByRole("alert")).toHaveTextContent("0001");
  expect(screen.queryByRole("button", { name: "Add product" })).toBeNull();
});

it("counts 100 rapid hardware scans in order without cross-line loss or posting", async () => {
  products = [water, juice];
  const line = { ...order.items[0], orderedQuantity: 100 };
  const input = await mount(<ReceivePurchase {...props} order={{ ...order, items: [line,
    { ...line, id: "li2", productId: juice.id, productName: juice.name, productNameAr: juice.nameAr, barcode: juice.barcode, sku: juice.sku }] }} />);
  fireEvent.click(button(/كل قطعة/));
  expect(input).toHaveFocus();
  for (const key of ["F9", ...water.barcode!, "Tab"]) fireEvent.keyDown(input, { key });
  expect(field(/المقبول.*مياه/)).toHaveValue("1");
  expect(input).toHaveValue("");
  fill(input, water.barcode!);
  fireEvent.keyDown(input, { key: "Tab" });
  act(() => {
    for (let i = 2; i < 100; i++) {
      input.dispatchEvent(new CustomEvent(scanEvent, { detail: i < 30 || i % 2 === 0 ? water.barcode : juice.sku }));
    }
  });
  expect(field(/المقبول.*مياه/)).toHaveValue("65");
  expect(field(/المقبول.*عصير/)).toHaveValue("35");
  expect(input).toHaveFocus();
  fireEvent.click(button("تراجع"));
  expect(field(/المقبول.*عصير/)).toHaveValue("34");
  expect(field(/المقبول.*مياه/)).toHaveValue("65");
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});

it("configures a case explicitly, undoes all 12 pieces and keeps plus one a single piece", async () => {
  localStorage.setItem("pos.locale", "en");
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  fireEvent.click(button("Scan each item"));
  const size = field(/Pieces per scan.*Water/);
  const accepted = field(/Accepted.*Water/);
  fill(size, "1.5");
  scan(input);
  expect(accepted).toHaveValue("");
  expect(screen.getByRole("alert")).toHaveTextContent(/whole number/);
  fireEvent.click(button("Leave out (1)"));
  fill(size, "١٢");
  fireEvent.click(button("Camera"));
  const camera = within(screen.getByRole("dialog"));
  expect(camera.getByRole("status")).toHaveTextContent(/Water.*12/);
  expect(accepted).toHaveValue("12");
  fireEvent.click(camera.getByRole("button", { name: "Undo" }));
  expect(accepted).toHaveValue("");
  scan(input);
  fireEvent.click(camera.getByRole("button", { name: "+1" }));
  expect(accepted).toHaveValue("13");
  scan(input);
  expect(camera.getByRole("alert")).toHaveTextContent(/exceeds/);
  expect(accepted).toHaveValue("13");
  fireEvent.click(camera.getByRole("button", { name: "Undo" }));
  expect(accepted).toHaveValue("12");
  fill(accepted, "2");
  expect(camera.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});

it("reserves backorders, includes rejections in the live balance, and bills only accepted stock on confirmation", async () => {
  localStorage.setItem("pos.locale", "en");
  vi.mocked(api.purchaseOrders.receive).mockResolvedValueOnce(order);
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  fill(input, "WTR");
  fireEvent.keyDown(input, { key: "Enter" });
  const accepted = field(/Accepted.*Water/);
  expect(accepted).toHaveFocus();
  fill(accepted, "20");
  fireEvent.keyDown(accepted, { key: "Enter" });
  expect(input).toHaveFocus();
  fill(screen.getByLabelText(/Rejected.*Water/), "2");
  fill(screen.getByLabelText(/Backordered.*Water/), "2");
  fireEvent.click(button("Scan each item"));
  scan(input);
  expect(accepted).toHaveValue("20");
  expect(screen.getByRole("alert")).toHaveTextContent(/exceeds/);
  expect(document.querySelector("dl")).toHaveTextContent(/Ordered\s*24.*Accepted\s*20.*Rejected\s*2.*Outstanding\s*2/);
  fireEvent.click(button("Leave out (1)"));
  fireEvent.click(screen.getByRole("checkbox"));
  fill(field(/Invoice number/), "D-01");
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(api.purchaseOrders.receive).toHaveBeenCalledWith("po", expect.objectContaining({
    billTotal: 40, createBill: true, supplierInvoiceNumber: "D-01", expectedRevision: 1,
    items: [{ itemId: "li", acceptedQuantity: 20, unitCost: 2, scannedCodes: ["wtr"], damagedQuantity: 0, rejectedQuantity: 2, backorderedQuantity: 2 }],
  }), undefined));
});

it("requires manual measurement, distinguishes units and refuses a code reassigned to another line", async () => {
  localStorage.setItem("pos.locale", "en");
  products = [{ ...water, barcode: "001" }, { ...juice, unit: "kg", barcode: water.barcode }];
  const input = await mount(<ReceivePurchase {...props} order={{ ...order, items: [order.items[0], {
    ...order.items[0], id: "li2", productId: juice.id, productName: juice.name, unit: "kg", sku: juice.sku, barcode: juice.barcode,
    orderedQuantity: 15, acceptedQuantity: 2 }] }} />);
  fireEvent.click(button("Scan each item"));
  scan(input);
  expect(screen.getByRole("alert")).toHaveTextContent(/changed/);
  scan(input, "J-1");
  const weighed = field(/Accepted.*Juice.*\bg\b/);
  expect(weighed).toHaveFocus();
  expect(weighed).toHaveValue("");
  expect(field(/Accepted.*Water/)).toHaveValue("");
  fill(weighed, "750");
  const totals = document.querySelectorAll("dl");
  expect(totals[0]).toHaveTextContent(/Outstanding\s*24 pieces/);
  expect(totals[1]).toHaveTextContent(/Accepted\s*2.75 kg.*Outstanding\s*12.25 kg/);
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});

it("rejects unavailable, unknown and off-order codes and respects earlier receipts and damage", async () => {
  localStorage.setItem("pos.locale", "en");
  products = [water, juice, { ...juice, id: "other", sku: "archived", active: false }];
  const input = await mount(<ReceivePurchase {...props} order={{ ...order, items: [
    { ...order.items[0], acceptedQuantity: 21, rejectedQuantity: 1 },
  ] }} />);
  fireEvent.click(button("Scan each item"));
  const accepted = field(/Accepted.*Water/);
  for (const [code, message] of [["000", /No product/], ["J-1", /not on the order/], ["archived", /changed/], [juice.barcode!, /Several/]] as const) {
    scan(input, code);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(accepted).toHaveValue("");
  }
  expect(screen.getByRole("alert")).toHaveTextContent("Not counted (4)");
  for (const action of screen.getAllByRole("button", { name: "Leave out (1)" })) fireEvent.click(action);
  fill(screen.getByLabelText(/Damaged.*Water/), "1");
  scan(input);
  scan(input);
  expect(accepted).toHaveValue("1");
  expect(document.querySelector("dl")).toHaveTextContent(/Accepted\s*22.*Rejected\s*1.*Damaged\s*1.*Outstanding\s*0/);
  expect(screen.getByRole("alert")).toHaveTextContent(/exceeds/);
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});

it.each(["en", "ar"])("requires a recount after a recovered barcode changes owner (%s)", async locale => {
  localStorage.setItem("pos.locale", locale);
  const ar = locale === "ar";
  const confirm = ar ? "تأكيد الاستلام" : "Confirm delivery";
  const receive = vi.mocked(api.purchaseOrders.receive);
  receive.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Changed", { items: ["Changed"] }))
    .mockResolvedValueOnce(order);
  const second = { ...order.items[0], id: "li2", productId: juice.id, productName: juice.name,
    productNameAr: juice.nameAr, barcode: juice.barcode, sku: juice.sku };
  const unaffected = { itemId: second.id, acceptedQuantity: 3, unitCost: 2, damagedQuantity: 0,
    rejectedQuantity: 0, backorderedQuantity: 0, scannedCodes: ["j-1"] };
  const initial = { key: "saved-key", body: { expectedRevision: 1, billTotal: 10, items: [{
    itemId: "li", acceptedQuantity: 2, unitCost: 2, damagedQuantity: 1, rejectedQuantity: 0, backorderedQuantity: 0,
    scannedCodes: ["wtr", water.barcode!],
  }, unaffected] } };
  products = [{ ...water, barcode: "001" }, { ...juice, barcode: water.barcode }];
  renderPage(<ReceivePurchase {...props} order={{ ...order, items: [...order.items, second] }} initial={initial} />);
  fireEvent.click(button(ar ? "حاول مرة أخرى" : "Try again"));
  const input = await screen.findByRole("searchbox");
  await waitFor(() => expect(input).toBeEnabled());
  expect(receive).toHaveBeenCalledExactlyOnceWith("po", initial.body, initial.key);
  const accepted = field(ar ? /المقبول.*مياه/ : /Accepted.*Water/);
  expect(accepted).toHaveValue("2");
  expect(button(confirm)).toBeDisabled();
  fill(accepted, "3");
  expect(button(confirm)).toBeDisabled();
  fireEvent.click(button(ar ? /مسح كميات الصنف/ : /Clear item quantities/));
  expect(accepted).toHaveValue("");
  expect(accepted).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field(ar ? /المقبول.*عصير/ : /Accepted.*Juice/)).toHaveValue("3");
  expect(button(confirm)).toBeEnabled();
  fireEvent.click(button(ar ? /كل قطعة/ : "Scan each item"));
  scan(input, water.barcode!);
  expect(accepted).toHaveValue("");
  expect(field(ar ? /المقبول.*عصير/ : /Accepted.*Juice/)).toHaveValue("3");
  fireEvent.click(button(ar ? "استبعاد (1)" : "Leave out (1)"));
  scan(input, "001");
  fireEvent.click(button(confirm));
  await waitFor(() => expect(receive).toHaveBeenLastCalledWith("po", expect.objectContaining({
    items: [expect.objectContaining({ acceptedQuantity: 1, damagedQuantity: 0, scannedCodes: ["001"] }), unaffected],
  }), undefined));
});

it("keeps both recovered identifiers when correcting an unrelated invoice rejection", async () => {
  localStorage.setItem("pos.locale", "en");
  const receive = vi.mocked(api.purchaseOrders.receive);
  receive.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Duplicate", { supplierInvoiceNumber: ["Duplicate"] }))
    .mockResolvedValueOnce(order);
  const initial = { key: "saved-key", body: { expectedRevision: 1, supplierInvoiceNumber: "A", createBill: true, billTotal: 4, items: [{
    itemId: "li", acceptedQuantity: 2, unitCost: 2, damagedQuantity: 0, rejectedQuantity: 0, backorderedQuantity: 0,
    scannedCodes: ["wtr", water.barcode!],
  }] } };
  renderPage(<ReceivePurchase {...props} order={order} initial={initial} />);
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(button("Confirm delivery")).toBeEnabled());
  fill(field(/Invoice number/), "B");
  fireEvent.click(button("Confirm delivery"));
  await waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
  expect(receive).toHaveBeenLastCalledWith("po", expect.objectContaining({ supplierInvoiceNumber: "B", items: initial.body.items }), undefined);
});

it("blocks confirmation with mixed scans even after filling the balance", async () => {
  localStorage.setItem("pos.locale", "en");
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  for (const code of ["0001", "0002", "0001", "WTR"]) scan(input, code);
  fill(field(/Accepted.*Water/), "4");
  expect(button("Confirm delivery")).toBeDisabled();
  expect(screen.getByText("0002")).toBeVisible();
});

it("preserves excess counts through bulk fill and retries against the corrected balance", async () => {
  localStorage.setItem("pos.locale", "en");
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  const accepted = field(/Accepted.*Water/);
  fireEvent.click(button("Scan each item"));
  fill(field(/Pieces per scan.*Water/), "12");
  for (let n = 0; n < 4; n++) scan(input);
  expect(accepted).toHaveValue("24");
  expect(button("Leave out (2)")).toBeEnabled();
  fireEvent.click(button("Scan then enter quantity"));
  fireEvent.click(button("Fill outstanding quantities"));
  fireEvent.click(button("Retry one"));
  expect(button("Leave out (2)")).toBeEnabled();
  expect(button("Confirm delivery")).toBeDisabled();
  fill(accepted, "12");
  fireEvent.click(button("Retry one"));
  expect(accepted).toHaveValue("24");
  expect(button("Confirm delivery")).toBeDisabled();
  fireEvent.click(button("Leave out (1)"));
  expect(button("Confirm delivery")).toBeEnabled();
});

it("requires correction of ambiguous scans even when good codes follow", async () => {
  products = [water, { ...juice, sku: water.sku }];
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  fireEvent.click(button(/كل قطعة/));
  scan(input, "WTR");
  scan(input);
  expect(button("تأكيد الاستلام")).toBeDisabled();
  fireEvent.click(button("صحّح الرمز"));
  const correction = field(/الرمز الصحيح/);
  for (const key of ["F9", ...water.barcode!, "Enter"]) fireEvent.keyDown(correction, { key });
  expect(field(/المقبول.*مياه/)).toHaveValue("2");
  expect(button("تأكيد الاستلام")).toBeEnabled();
  expect(input).toHaveFocus();
});

it("isolates recovered counts by revision and register, rechecks identifiers and keeps billing details", async () => {
  localStorage.setItem("pos.locale", "en");
  const owner = { tenant: { id: "t" }, user: { id: "u" }, selectedStore: { id: "s" }, register: { id: "r" } } as AuthSession;
  setPreferenceScope(owner);
  const input = await mount(<ReceivePurchase {...props} order={order} />);
  fireEvent.click(button("Scan each item"));
  fill(field(/Pieces per scan.*Water/), "6");
  scan(input);
  scan(input, "0007");
  fireEvent.click(screen.getByRole("checkbox"));
  fill(field(/Invoice number/), "TEST-1");
  cleanup();
  await mount(<ReceivePurchase {...props} order={{ ...order, revision: 2 }} />);
  expect(field(/Accepted.*Water/)).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
  cleanup();
  setPreferenceScope({ ...owner, register: { ...owner.register!, id: "r2" } });
  await mount(<ReceivePurchase {...props} order={order} />);
  expect(screen.queryByRole("alert")).toBeNull();
  cleanup();
  setPreferenceScope(owner);
  products = [{ ...water, barcode: "0004" }, { ...juice, barcode: water.barcode }];
  await mount(<ReceivePurchase {...props} order={order} />);
  expect(field(/Accepted.*Water/)).toHaveValue("6");
  expect(field(/Pieces per scan.*Water/)).toHaveValue("6");
  expect(field(/Invoice number/)).toHaveValue("TEST-1");
  fireEvent.click(button("Leave out (1)"));
  expect(button("Confirm delivery")).toBeDisabled();
  fireEvent.click(button(/Clear item quantities/));
  expect(field(/Accepted.*Water/)).toHaveValue("");
  expect(api.purchaseOrders.receive).not.toHaveBeenCalled();
});
