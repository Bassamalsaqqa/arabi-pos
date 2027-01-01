import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionQueries } from "@/app/SessionQueries";
import * as cameraControl from "@/components/CameraScan";
import { watchCamera } from "@/components/camera/session";
import { CountSheet } from "@/features/stock-counts/CountSheet";
import { draftSlot } from "@/features/stock-counts/draftStorage";
import { NewCountDialog } from "@/features/stock-counts/NewCountDialog";
import StockCountsPage from "@/features/stock-counts/StockCountsPage";
import { scanEvent, useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { remoteStockCountsApi } from "@/services/api/stockCounts.remote";
import { ApiError } from "@/services/http";
import { setPreferenceScope } from "@/services/preferences";
import type { AuthSession, Product, ProductUnit, StockCount, StockCountItem } from "@/types";

vi.mock("@/components/camera/session", () => ({ watchCamera: vi.fn() }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "shop" }, abilities: ["inventory.adjust"] }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop", settings: { localization: { timezone: "UTC" } } } }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/services/api", () => ({ api: {
  products: { list: vi.fn() },
  categories: { list: async () => [{ id: "drinks", name: "Drinks", nameAr: "مشروبات" }, { id: "food", name: "Food" }] },
  stockCounts: { pendingCreate: () => null, get: vi.fn(), create: vi.fn(), updateItems: vi.fn(), updateItem: vi.fn(), transition: vi.fn() },
} }));

function item(id: string, name: string, barcode: string, unit: ProductUnit = "piece"): Product {
  return { id, name, barcode, unit, storeId: "shop", categoryId: unit === "piece" ? "drinks" : "food",
    sku: "sku-" + id, price: 2, modifierGroupIds: [], active: true, trackStock: true };
}
const products = [
  { ...item("a", "Water", "000510"), nameAr: "ماء" },
  item("b", "Milk", "000520"),
  item("c", "Dates", "000530", "kg"),
  item("d", "Oil", "000540", "liter"),
];
const line = (p: Product): StockCountItem => ({
  id: p.id, productId: p.id, productName: p.name, productNameAr: p.nameAr, barcode: p.barcode, sku: p.sku, unit: p.unit!,
  available: true, revision: 0, stockVersion: 1, expectedQuantity: 10, currentQuantity: 10, countedQuantity: null,
  variance: null, countedVersion: null, atCount: null, countedAt: null,
});
const count: StockCount = { id: "sheet", name: "Shelf", storeId: "shop", type: "full", status: "counting",
  createdAt: "2026-12-01", totalLines: products.length, countedLines: 0, reviewVersion: 0, items: products.map(line) };
const drafts = () => JSON.parse(sessionStorage.getItem(draftSlot(count.id)) ?? "{}");
const field = (id: string) => document.getElementById("count-" + id) as HTMLInputElement;
const scanner = () => document.querySelector<HTMLInputElement>("input[data-barcode]")!;
const button = (name: string) => screen.getByRole("button", { name });
const fill = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
function Guard() {
  useScannerGuard();
  return null;
}
function show(content = <CountSheet count={count} onClose={vi.fn()} onSaved={vi.fn()} canAdjust={false} refresh={vi.fn()} />) {
  return render(<SessionQueries><I18nProvider><Guard />{content}</I18nProvider></SessionQueries>);
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  localStorage.setItem("pos.locale", "en");
  vi.mocked(api.products.list).mockResolvedValue(products);
  vi.mocked(api.stockCounts.updateItems).mockResolvedValue({ items: [], stopped: null });
});
afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

it.each(["ar", "en"])("counts 100 scans with 30 identical then 70 alternating, in %s", async locale => {
  localStorage.setItem("pos.locale", locale);
  show();
  const input = await ready();
  for (let i = 0; i < 100; i++) {
    const p = products[i < 30 ? 0 : i % 2];
    fireEvent(input, new CustomEvent(scanEvent, { detail: p.barcode }));
  }
  expect(field("a")).toHaveValue("65");
  expect(field("b")).toHaveValue("35");
  expect(field("c")).toHaveValue("");
  expect(input).toHaveFocus();
  expect(drafts()).toMatchObject({ a: { text: "65", scannedCodes: ["000510"] }, b: { text: "35", scannedCodes: ["000520"] } });
  expect(api.stockCounts.updateItems).not.toHaveBeenCalled();
});

it("starts an entire category as one cycle without inactive or untracked products", async () => {
  vi.mocked(api.products.list).mockResolvedValue([...products, { ...item("e", "Old", "999"), active: false },
    { ...item("f", "Service", "998"), trackStock: false }]);
  show(<NewCountDialog onSaved={vi.fn()} onClose={vi.fn()} />);
  fill(screen.getByRole("combobox"), "category");
  const start = button("Start count");
  expect(start).toBeDisabled();
  await screen.findByRole("option", { name: /Drinks/ });
  fill(screen.getByLabelText("Category"), "drinks");
  fireEvent.click(start);
  await waitFor(() => expect(api.stockCounts.create).toHaveBeenCalledWith(expect.objectContaining({
    type: "cycle", productIds: ["a", "b"], name: expect.stringContaining("Drinks"),
  })));
});

it("starts a single SKU spot check without recording the selection as an observation", async () => {
  show(<NewCountDialog onSaved={vi.fn()} onClose={vi.fn()} />);
  fill(screen.getByRole("combobox"), "spot");
  const input = await screen.findByLabelText("Product name or code");
  fill(input, "٠٠٠٥١٠");
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(button("Start count"));
  await waitFor(() => expect(api.stockCounts.create).toHaveBeenCalledWith(expect.objectContaining({
    type: "cycle", productIds: ["a"], name: expect.stringContaining("Water"),
  })));
  expect(drafts()).toEqual({});
});

async function ready() {
  const input = scanner();
  await waitFor(() => expect(input).toBeEnabled());
  input.focus();
  return input;
}

function scan(raw: string, key = "Enter") {
  fill(scanner(), raw);
  fireEvent.keyDown(scanner(), { key });
}

const review: StockCount = { ...count, status: "review", reviewVersion: 1, countedLines: count.totalLines,
  items: count.items.map(row => ({ ...row, countedQuantity: 8, variance: -2, atCount: 10, countedVersion: 1, revision: 1 })) };
function openSheet() {
  return show(<MemoryRouter initialEntries={["/stock-counts?count=sheet"]}><StockCountsPage /></MemoryRouter>);
}

it.each(["refresh", "rejected save"])("keeps local evidence separate from a submitted count after %s", async trigger => {
  vi.mocked(api.stockCounts.get).mockResolvedValueOnce(count).mockResolvedValue(review);
  const ui = openSheet();
  await screen.findByText("Water");
  await ready();
  scan("000510");
  fill(field("a"), "5");
  if (trigger === "rejected save") {
    vi.mocked<typeof remoteStockCountsApi.updateItem>(api.stockCounts.updateItem).mockImplementationOnce(async (_id, _line, _input, checkpoint) => {
      checkpoint!(["key"]);
      throw new ApiError(409, "CLOSED", "Submitted");
    });
    fireEvent.click(button("Save counts"));
  } else fireEvent.click(button("Refresh count"));
  await screen.findByText("In review");
  expect(drafts().a).toMatchObject({ text: "5", scannedCodes: ["000510"], revision: 0, stockVersion: 1 });
  expect(drafts().a.pending).toBeUndefined();
  expect(button("Approve count")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Save counts" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel count" })).toBeNull();
  ui.unmount();
  openSheet();
  await screen.findByText("In review");
  const row = within(screen.getByText("Water").closest("li")!);
  expect(row.getByText("Your draft").nextElementSibling).toHaveTextContent("5");
  expect(row.getByText("Counted").nextElementSibling).toHaveTextContent("8");
  expect(row.getByText("Difference").nextElementSibling).toHaveTextContent("-2");
  expect(row.getByText("After approval").nextElementSibling).toHaveTextContent("8");
  expect(button("Approve count")).toBeDisabled();
  fireEvent.click(button("Clear drafts"));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(drafts().a.text).toBe("5");
  fireEvent.click(button("Clear drafts"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear drafts" }));
  expect(drafts()).toEqual({});
  expect(button("Approve count")).toBeEnabled();
  expect(button("Cancel count")).toBeEnabled();
  expect(api.stockCounts.transition).not.toHaveBeenCalled();
  expect(api.stockCounts.updateItem).toHaveBeenCalledTimes(trigger === "refresh" ? 0 : 1);
});

it("keeps a still-open edit for explicit recount when another clerk submitted and reopened", async () => {
  const before = { ...review, status: "counting" as const, reviewVersion: 0 };
  vi.mocked(api.stockCounts.get).mockResolvedValueOnce(before).mockResolvedValue({ ...before, reviewVersion: 1 });
  const update = vi.mocked<typeof remoteStockCountsApi.updateItem>(api.stockCounts.updateItem);
  update.mockImplementationOnce(async (_id, _line, _input, checkpoint) => {
    checkpoint!(["stale"]);
    throw new ApiError(422, "validation_failed", "Stale", { reviewVersion: ["Review the latest submission."] });
  });
  openSheet();
  await screen.findByText("Water");
  await ready();
  fill(field("a"), "7");
  fireEvent.click(button("Save counts"));
  await screen.findByRole("button", { name: "Recount" });
  expect(update).toHaveBeenCalledWith("sheet", "a", expect.objectContaining({ reviewVersion: 0, revision: 1 }), expect.any(Function));
  expect(field("a")).toHaveValue("7");
  expect(field("a")).toBeDisabled();
  expect(button("Save counts")).toBeDisabled();
  expect(drafts().a.pending).toBeUndefined();
  expect(drafts().a.reviewVersion).toBe(0);
});

it("requires a recount after reopening even if the saved line and stock did not change", async () => {
  const before = { ...review, status: "counting" as const, reviewVersion: 0 };
  const reopened = { ...before, reviewVersion: 1 };
  vi.mocked(api.stockCounts.get).mockResolvedValueOnce(before).mockResolvedValueOnce(review).mockResolvedValue(reopened);
  vi.mocked(api.stockCounts.transition).mockResolvedValueOnce(reopened);
  const ui = openSheet();
  await screen.findByText("Water");
  await ready();
  fireEvent.click(button("Enter total"));
  scan("000510");
  fill(field("a"), "0");
  fireEvent.click(button("Refresh count"));
  await screen.findByText("In review");
  expect(screen.getByText("Your draft").nextElementSibling).toHaveTextContent("0");
  fireEvent.click(button("Reopen count"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen count" }));
  await screen.findByRole("button", { name: "Recount" });
  expect(api.stockCounts.transition).toHaveBeenCalledWith("sheet", "reopen", 1);
  expect(button("Enter total")).toHaveAttribute("aria-pressed", "true");
  expect(field("a")).toBeDisabled();
  expect(field("a")).toHaveValue("0");
  expect(screen.getByText(/Saved count/)).toHaveTextContent("8");
  expect(button("Save counts")).toBeDisabled();
  expect(button("Submit for review")).toBeDisabled();
  fireEvent.click(button("Recount"));
  expect(field("a")).toHaveValue("8");
  fill(field("a"), "7");
  ui.unmount();
  openSheet();
  await screen.findByText("Water");
  expect(button("Save counts")).toBeEnabled();
  vi.mocked(api.stockCounts.updateItem).mockResolvedValueOnce({ ...review.items[0], countedQuantity: 7, variance: -3, revision: 2 });
  fireEvent.click(button("Save counts"));
  await waitFor(() => expect(api.stockCounts.updateItem).toHaveBeenCalledWith("sheet", "a",
    { countedQuantity: 7, reviewVersion: 1, revision: 1, stockVersion: 1, scannedCodes: undefined }, expect.any(Function)));
  await waitFor(() => expect(drafts()).toEqual({}));
  expect(button("Submit for review")).toBeEnabled();
});

it("keeps the latest input on refresh if storage filled after an earlier edit", async () => {
  vi.mocked(api.stockCounts.get).mockResolvedValueOnce(count).mockResolvedValue(review);
  openSheet();
  await screen.findByText("Water");
  fill(field("a"), "5");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
  fill(field("a"), "6");
  expect(drafts().a.text).toBe("5");
  expect(screen.getByRole("alert")).toHaveTextContent("Could not store drafts");
  fireEvent.click(button("Refresh count"));
  await screen.findByText("In review");
  expect(screen.getByText("Your draft").nextElementSibling).toHaveTextContent("6");
  expect(button("Approve count")).toBeDisabled();
});

it.each(["cancelled", "approved"] as const)("keeps a measured draft available for comparison on a %s sheet in Arabic", async status => {
  localStorage.setItem("pos.locale", "ar");
  const ui = show();
  await ready();
  scan("000530");
  fill(field("c"), "٠٫٧٥");
  ui.unmount();
  show(<CountSheet count={{ ...review, status }} onClose={vi.fn()} onSaved={vi.fn()} canAdjust={false} refresh={vi.fn()} />);
  expect(document.documentElement.dir).toBe("rtl");
  expect(screen.getByText("مسودتك").nextElementSibling).toHaveTextContent("0.75 كغ");
  expect(screen.getByRole("alert")).toHaveTextContent("انتهى الجرد");
  expect(screen.queryByRole("button", { name: /اعتماد الجرد|إعادة فتح الجرد|حفظ العد/ })).toBeNull();
  fireEvent.click(button("مسح المسودات"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "مسح المسودات" }));
  expect(drafts()).toEqual({});
  expect(api.stockCounts.transition).not.toHaveBeenCalled();
  expect(api.stockCounts.updateItem).not.toHaveBeenCalled();
});

it("shows an unconfirmed save only to its clerk in its original tenant, branch and register", async () => {
  const scope = (tenant = "t", branch = "shop", user = "a", register = "r") =>
    setPreferenceScope({ tenant: { id: tenant }, selectedStore: { id: branch }, user: { id: user }, register: { id: register } } as AuthSession);
  const submitted = <CountSheet count={review} onClose={vi.fn()} onSaved={vi.fn()} canAdjust={false} refresh={vi.fn()} />;
  scope();
  vi.mocked<typeof remoteStockCountsApi.updateItem>(api.stockCounts.updateItem).mockImplementationOnce(async (_id, _line, _input, checkpoint) => {
    checkpoint!(["pending-key"]);
    throw new ApiError(0, "LOST", "Lost response");
  });
  const ui = show();
  await ready();
  scan("000510");
  fireEvent.click(button("Save counts"));
  await screen.findByRole("alert");
  ui.unmount();
  for (const other of [["t2"], ["t", "shop2"], ["t", "shop", "b"], ["t", "shop", "a", "r2"]]) {
    scope(...other);
    const otherUi = show(submitted);
    expect(screen.queryByText("Your draft")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear drafts" })).toBeNull();
    otherUi.unmount();
  }
  scope();
  const original = show(submitted);
  expect(screen.getByRole("alert")).toHaveTextContent("Save unconfirmed");
  expect(screen.getByRole("alert")).toHaveTextContent("Ask a manager");
  expect(screen.queryByRole("button", { name: /Reopen count|Save counts|Approve count/ })).toBeNull();
  expect(drafts().a).toMatchObject({ text: "1", scannedCodes: ["000510"], pending: { key: "pending-key" } });
  original.unmount();

  show(<CountSheet count={{ ...review, status: "counting" }} onClose={vi.fn()} onSaved={vi.fn()} canAdjust={false} refresh={vi.fn()} />);
  await ready();
  fill(field("b"), "6");
  expect(drafts().a.pending.key).toBe("pending-key");
  expect(button("Save counts")).toBeDisabled();
  expect(field("a")).toBeDisabled();
  fireEvent.click(button("Recount"));
  expect(field("a")).toHaveValue("8");
  expect(button("Save counts")).toBeEnabled();
  expect(drafts().a).toBeUndefined();
  expect(api.stockCounts.updateItem).toHaveBeenCalledOnce();
});

it("takes an explicit replacement total and undoes a correction without losing scan evidence or zero", async () => {
  show();
  const input = await ready();
  scan("٠٠٠٥١٠", "Tab");
  expect(field("a")).toHaveValue("1");
  fireEvent.click(button("+1"));
  expect(field("a")).toHaveValue("2");
  fireEvent.click(button("Undo"));
  expect(field("a")).toHaveValue("1");
  expect(input).toHaveFocus();
  fireEvent.click(button("Enter total"));
  scan("SKU-A");
  expect(field("a")).toHaveFocus();
  expect(field("a")).toHaveValue("1");
  fill(field("a"), "١٢");
  fireEvent.keyDown(field("a"), { key: "Enter" });
  expect(input).toHaveFocus();
  expect(drafts().a).toMatchObject({ text: "12", scannedCodes: ["000510", "sku-a"] });
  fireEvent.click(button("Undo"));
  expect(drafts().a).toMatchObject({ text: "1", scannedCodes: ["000510"] });
  scan("000520");
  expect(field("b")).toHaveFocus();
  expect(field("b")).toHaveValue("");
  fill(field("b"), "0");
  expect(drafts().b.text).toBe("0");
  expect(button("Save counts")).toBeEnabled();
  expect(button("Submit for review")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Cancel count" })).toBeNull();
});

it("opens kg and L on measured scans and preserves exact conversions across reload", async () => {
  const ui = show();
  await ready();
  scan("000530");
  expect(field("c")).toHaveFocus();
  expect(field("c")).toHaveAccessibleName(/kg$/);
  fill(field("c"), "٠٫٧٥");
  expect(screen.getByText("750 g")).toBeVisible();
  fireEvent.keyDown(field("c"), { key: "Enter" });
  scan("000540");
  expect(field("d")).toHaveAccessibleName(/L$/);
  fill(field("d"), "12");
  expect(screen.getByText("12000 ml")).toBeVisible();
  fill(screen.getByRole("combobox", { name: /Dates/ }), "small");
  expect(field("c")).toHaveValue("750");
  ui.unmount();
  show();
  expect(field("c")).toHaveValue("750");
  expect(field("d")).toHaveValue("12");
  fireEvent.click(button("Save counts"));
  await waitFor(() => expect(api.stockCounts.updateItems).toHaveBeenCalledWith("sheet", [
    { itemId: "c", input: expect.objectContaining({ countedQuantity: 0.75, scannedCodes: ["000530"] }) },
    { itemId: "d", input: expect.objectContaining({ countedQuantity: 12, scannedCodes: ["000540"] }) },
  ], expect.any(Function)));
});

it("handles a delayed catalog and 100 scans before the next render without per-code requests", async () => {
  let release!: (products: Product[]) => void;
  vi.mocked(api.products.list).mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
  show();
  const input = scanner();
  expect(input).toBeDisabled();
  release(products);
  await waitFor(() => expect(input).toHaveFocus());
  act(() => {
    for (let i = 0; i < 100; i++) {
      input.dispatchEvent(new CustomEvent(scanEvent, { detail: i < 30 || i % 2 ? "٠٠٠٥١٠" : "SKU-B" }));
    }
  });
  expect(field("a")).toHaveValue("65");
  expect(field("b")).toHaveValue("35");
  fireEvent.click(button("Undo"));
  expect(field("a")).toHaveValue("64");
  expect(field("b")).toHaveValue("35");
  expect(api.products.list).toHaveBeenCalledOnce();
  expect(api.products.list).toHaveBeenCalledWith({ active: "all", till: true });
});

it("accepts F9 with both suffixes, then resumes on reconnect without stealing a quantity edit", async () => {
  const ui = show();
  const input = await ready();
  for (const suffix of ["Enter", "Tab"]) {
    for (const key of ["F9", ..."٠٠٠٥١٠", suffix]) fireEvent.keyDown(input, { key });
    expect(input).toHaveValue("");
  }
  expect(field("a")).toHaveValue("2");
  field("b").focus();
  fireEvent(window, new Event("online"));
  expect(field("b")).toHaveFocus();
  field("b").blur();
  fireEvent.focus(window);
  expect(input).toHaveFocus();
  fireEvent.click(button("Enter total"));
  ui.unmount();
  show();
  await ready();
  expect(button("Enter total")).toHaveAttribute("aria-pressed", "true");
  scan("000510");
  expect(field("a")).toHaveFocus();
  expect(field("a")).toHaveValue("2");
});

it("reports a camera increment only when the piece was added", async () => {
  vi.mocked(api.products.list).mockResolvedValueOnce([...products, item("e", "Other milk", "000520")]);
  const camera = vi.spyOn(cameraControl, "CameraScan");
  show();
  await ready();
  const read = (code: string) => {
    let outcome: unknown;
    act(() => { outcome = camera.mock.lastCall![0].onScan(code); });
    return outcome;
  };
  expect(read("unknown")).toBe("rejected");
  expect(read("000520")).toBe("ambiguous");
  expect(drafts()).toEqual({});
  expect(read("000510")).toBe("accepted");
  expect(field("a")).toHaveValue("1");
  fill(field("a"), "1.5");
  expect(read("000510")).toBe("rejected");
  expect(field("a")).toHaveValue("1.5");
  expect(read("000530")).toBe("measurement");
  expect(field("c")).toHaveValue("");
  fireEvent.click(button("Enter total"));
  expect(read("000540")).toBe("measurement");
  expect(read("000520")).toBe("ambiguous");
  expect(read("000510")).toBe("recognized");
  expect(field("a")).toHaveValue("1.5");
});

it("shows camera corrections during continuous scanning and stops for a measured total", async () => {
  show();
  await ready();
  fireEvent.click(button("Scan with camera"));
  const dialog = within(screen.getByRole("dialog"));
  const [, signal, camera] = vi.mocked(watchCamera).mock.calls[0];
  await act(async () => { await camera.scan("000510"); });
  expect(dialog.getByText("Water").parentElement).toHaveTextContent(/Water.*1 Piece/);
  fireEvent.click(dialog.getByText("+1"));
  expect(field("a")).toHaveValue("2");
  fireEvent.click(dialog.getByText("Undo"));
  expect(field("a")).toHaveValue("1");
  expect(signal.aborted).toBe(false);
  await act(async () => { await camera.scan("000530"); });
  expect(signal.aborted).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(field("c")).toHaveFocus();
  expect(field("c")).toHaveValue("");
  fireEvent.click(button("Enter total"));
  fireEvent.click(button("Scan with camera"));
  const [, single, once] = vi.mocked(watchCamera).mock.calls[1];
  await act(async () => { await once.scan("000510"); });
  expect(single.aborted).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(field("a")).toHaveFocus();
  expect(field("a")).toHaveValue("1");
});

it("rejects unknown, archived, cross-scope duplicate and reassigned codes, keeping the next scan ready", async () => {
  vi.mocked(api.products.list).mockResolvedValueOnce([products[0], { ...products[1], active: false }, products[2],
    { ...item("e", "Old box", "990900"), sku: "000530", active: false }, item("f", "Other", "000540")]);
  show();
  const input = await ready();
  for (const [key, reason] of [["510", "outside"], ["990900", "inactive"], ["000520", "Restore"], ["000530", "Several"], ["000540", "no longer"]]) {
    scan(key, "Tab");
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("");
    expect(drafts()).toEqual({});
  }
  scan("000510");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(field("a")).toHaveValue("1");
  fireEvent.click(button("Undo"));
  expect(field("a")).toHaveValue("");
  expect(drafts()).toEqual({});
});

it("saves a counted zero while leaving a blank and untouched lines uncounted", async () => {
  const saved = { ...count.items[0], countedQuantity: 0, atCount: 10, variance: -10, countedVersion: 1, revision: 1 };
  vi.mocked(api.stockCounts.updateItem).mockResolvedValueOnce(saved);
  show();
  await ready();
  fireEvent.click(button("Enter total"));
  scan("000510");
  fill(field("a"), "٠");
  scan("000520");
  expect(field("b")).toHaveValue("");
  fireEvent.click(button("Save counts"));
  await waitFor(() => expect(api.stockCounts.updateItem).toHaveBeenCalledWith("sheet", "a",
    { countedQuantity: 0, reviewVersion: 0, revision: 0, stockVersion: 1, scannedCodes: ["000510"] }, expect.any(Function)));
  expect(api.stockCounts.updateItems).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save counts" })).toBeNull());
  expect(button("Submit for review")).toBeDisabled();
  expect(drafts()).toMatchObject({ b: { text: "" } });
});

it("keeps the exact pending observation on a lost reply, reload and retry", async () => {
  const update = vi.mocked<typeof remoteStockCountsApi.updateItem>(api.stockCounts.updateItem);
  update.mockImplementationOnce(async (_id, _line, _input, checkpoint) => {
    checkpoint!(["same-key"]);
    throw new ApiError(0, "LOST", "Lost response");
  });
  const ui = show();
  await ready();
  scan("000510");
  fireEvent.click(button("Save counts"));
  await screen.findByRole("alert");
  expect(button("Clear drafts")).toBeDisabled();
  expect(field("a")).toBeDisabled();
  ui.unmount();
  const saved = { ...count.items[0], countedQuantity: 1, atCount: 10, variance: -9, countedVersion: 1, revision: 1 };
  update.mockImplementationOnce(async (_id, _line, _input, checkpoint) => {
    checkpoint!(["same-key"]);
    return saved;
  });
  show();
  await ready();
  scan("000510");
  expect(field("a")).toHaveValue("1");
  expect(drafts().a.pending.key).toBe("same-key");
  fireEvent.click(button("Save counts"));
  await waitFor(() => expect(drafts()).toEqual({}));
  const calls = vi.mocked(api.stockCounts.updateItem).mock.calls;
  expect(calls[1].slice(0, 3)).toEqual(calls[0].slice(0, 3));
});

it("protects a stale draft until explicit recount and refuses to increment an invalid quantity", async () => {
  const ui = show();
  await ready();
  scan("000510");
  ui.unmount();
  const items = [{ ...count.items[0], revision: 1, stockVersion: 2, currentQuantity: 9 }, ...count.items.slice(1)];
  show(<CountSheet count={{ ...count, items }} onClose={vi.fn()} onSaved={vi.fn()} canAdjust refresh={vi.fn()} />);
  await ready();
  scan("000510");
  expect(field("a")).toBeDisabled();
  expect(drafts().a).toMatchObject({ text: "1", revision: 0, stockVersion: 1 });
  expect(button("Save counts")).toBeDisabled();
  fireEvent.click(button("Recount"));
  expect(field("a")).toHaveFocus();
  expect(field("a")).toHaveValue("");
  fill(field("a"), "999999999");
  scan("000510");
  expect(field("a")).toHaveValue("999999999");
  expect(screen.getByRole("alert")).toHaveTextContent("Check the quantity");
  fill(field("a"), "8");
  expect(drafts().a).toMatchObject({ text: "8", revision: 1, stockVersion: 2 });
  expect(button("Save counts")).toBeEnabled();
});

it("requires a fresh total instead of adding one to an observation followed by a sale", async () => {
  const moved = { ...count.items[0], countedQuantity: 9, countedVersion: 1, atCount: 10, variance: -1,
    stockVersion: 2, currentQuantity: 9, revision: 1 };
  show(<CountSheet count={{ ...count, items: [moved], totalLines: 1, countedLines: 1 }}
    onClose={vi.fn()} onSaved={vi.fn()} canAdjust refresh={vi.fn()} />);
  await ready();
  scan("000510");
  expect(field("a")).toHaveFocus();
  expect(field("a")).toHaveValue("");
  expect(button("Save counts")).toBeDisabled();
  expect(button("Submit for review")).toBeDisabled();
  fill(field("a"), "8");
  expect(drafts().a).toMatchObject({ text: "8", revision: 1, stockVersion: 2, scannedCodes: ["000510"] });
  expect(button("Save counts")).toBeEnabled();
});
