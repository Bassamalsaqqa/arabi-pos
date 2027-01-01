import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, createEvent, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import * as network from "@/app/NetworkStatusProvider";
import { TopBarSlotProvider } from "@/app/TopBarSlot";
import PosPage from "@/features/pos/PosPage";
import * as i18n from "@/i18n/I18nProvider";
import { scanEvent, useScannerGuard } from "@/hooks/useScannerGuard";
import { dictionaries } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import { acceptedKey, cashReturnKey, deviceId, loadDraft, readDraft, reviewKey, saveDraft, terminalKey, tenderTab, ticketScope, unsettledTicket } from "@/services/ticketStorage";
import type { Product } from "@/types";
import * as catalog from "@/utils/catalog";
import * as pricing from "@/features/pos/utils/cart";
import * as review from "@/features/pos/utils/catalog";

const products: Product[] = Array.from({ length: 192 }, (_, i) => ({
  id: String(i), storeId: "shop", categoryId: "food", name: "Item " + i, nameAr: "صنف " + i,
  barcode: String(1000 + i), active: true, modifierGroupIds: [], trackStock: true, stockQty: 10,
  // The other 191 prices never appear on the ticket or the cash buttons.
  price: i === 0 ? 7 : 1234,
}));

vi.mock("@/services/api", () => ({ api: {
  products: { list: async () => products, matches: vi.fn() },
  categories: { list: async () => [] },
  customerDebts: { listCustomers: vi.fn() },
  orders: { checkout: vi.fn() },
  cashSessions: { current: async () => ({ id: "shift" }) },
  staffAccess: { listRegisters: async () => [] },
  heldOrders: { count: async () => 0, getById: vi.fn() },
  modifiers: { list: async () => [] },
} }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  user: { id: "owner", role: "owner" }, selectedStore: { id: "shop" }, abilities: ["*"], restricted: false,
}) }));
let cashEnabled = true;
let cardEnabled = false;
vi.mock("@/app/StoreProvider", () => ({
  useStore: () => ({ store: { id: "shop", settings: { operations: {}, payments: { cashEnabled, cardEnabled } } } }),
  useCurrency: () => "ILS",
}));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

afterEach(() => {
  cleanup();
  cashEnabled = true;
  cardEnabled = false;
  vi.mocked(api.products.matches).mockReset();
  vi.mocked(api.customerDebts.listCustomers).mockReset();
  vi.mocked(api.orders.checkout).mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

function openTill(locale: "en" | "ar", seed?: (client: QueryClient) => void) {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  seed?.(client);
  const { container } = render(<MemoryRouter><QueryClientProvider client={client}><i18n.I18nProvider>
    <TopBarSlotProvider><PosPage /></TopBarSlotProvider>
  </i18n.I18nProvider></QueryClientProvider></MemoryRouter>);

  return { container, client, payment: () => within(container.querySelector<HTMLElement>(".till-payment")!) };
}

const scope = ticketScope("shop", "owner");
const customer = {
  id: "customer", storeId: "shop", name: "Maya", totalDebt: 0, storeCreditBalance: 0, active: true, paymentTermsDays: 0,
};
function restoreCash(held = false, customerId?: string) {
  saveDraft(scope, {
    commandId: "sale", cashSessionId: "shift", customerId, paymentMethod: "cash", payments: [],
    cashText: "10.00", cashReceived: 0, changeDue: 0,
    lines: [{ key: "line", product: products[0], quantity: 1, modifiers: [] }],
    ...(held && { heldOrderId: "hold", heldClaimId: "claim", heldClaimKey: "key" }),
  });
}

it.each(["en", "ar"] as const)("keeps an ambiguous legacy review visible on the %s till without directing another payment", async locale => {
  restoreCash();
  const labels = dictionaries[locale];
  const marker = cashReturnKey(scope, "sale");
  localStorage.setItem(marker, JSON.stringify([deviceId(), "10.00"]));
  localStorage.setItem(reviewKey(scope), deviceId() + ".sale");
  const original = localStorage.getItem(acceptedKey(scope));
  const { container } = openTill(locale);
  await screen.findByText(locale === "ar" ? "صنف 0" : "Item 0");
  expect(screen.getByText(labels["pos.reviewOpen"])).toBeVisible();
  expect(screen.queryByText(labels["pos.finishOtherTab"])).toBeNull();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  fireEvent.keyDown(window, { key: "F8" });
  expectNoCashReturn(locale);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(original);
  expect(localStorage.getItem(marker)).not.toBeNull();
  expect(unsettledTicket(scope)).toBe(true);
});

it.each(["en", "ar"] as const)("keeps the %s terminal lock through a restored legacy payment reversal", async locale => {
  const labels = dictionaries[locale];
  const request = vi.fn((_name: string, _options: unknown, enter: (lock: object) => Promise<void>) => enter({}));
  if (locale === "en") vi.stubGlobal("navigator", { locks: { request } });
  restoreCash();
  const payment = { method: "card" as const, amount: 2, terminalConfirmed: true, terminalReference: "CARD-TWO" };
  saveDraft(scope, { ...loadDraft(scope)!, previousCommandId: "unpaid", cashText: "", payments: [payment] });
  openTill(locale);
  const methods = await screen.findByText(labels["pos.otherMethods"]);
  await waitFor(() => expect(methods).toBeEnabled());
  fireEvent.click(methods);
  const remove = labels["pos.split.remove"];
  const button = await screen.findByRole("button", { name: new RegExp(remove + " " + labels["receipt.method.card"]) });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(loadDraft(scope)?.pendingRemoval).toBe(0);
  expect(localStorage.getItem(terminalKey(scope))).toBe(tenderTab);
  const warning = screen.getByRole("alertdialog");
  expect(warning).toHaveTextContent(payment.terminalReference);
  fireEvent.click(within(warning).getByRole("button", { name: remove }));
  expect(loadDraft(scope)?.payments).toEqual([]);
  if (locale === "en") expect(request.mock.calls.filter(([key]) => key === terminalKey(scope))).toHaveLength(1);
  expect(localStorage.getItem(terminalKey(scope))).toBe(tenderTab);
  cleanup();
  await waitFor(() => expect(localStorage.getItem(terminalKey(scope))).toBeNull());
});

function expectNoCashReturn(locale: "en" | "ar") {
  const labels = dictionaries[locale];
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect(screen.queryByText(labels["pos.clearTender"])).toBeNull();
  expect(screen.queryByText(labels["pos.returnBeforeEdit"])).toBeNull();
  expect(screen.queryByText(labels["pos.changeBack"])).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
}

it.each([["en", "0", "0"], ["ar", "٠٫٠٠", "0.00"], ["en", ".", "."], ["ar", "١٠٫٠٠١", "10.001"]] as const)(
  "keeps %s cash entry %s editable as an unpaid draft when stock changes", async (locale, text, normalized) => {
    const labels = dictionaries[locale];
    vi.spyOn(api.products, "list").mockResolvedValueOnce([products[0]]).mockResolvedValue([{ ...products[0], stockQty: 0 }]);
    const { client } = openTill(locale);
    fireEvent.click((await screen.findByText(locale === "ar" ? "صنف 0" : "Item 0")).closest("button")!);
    const cash = screen.getByLabelText(labels["pos.cashTender"]);
    fireEvent.change(cash, { target: { value: text } });
    expect(cash).toHaveValue(normalized);
    void client.invalidateQueries({ queryKey: ["products", "pos"] });
    await waitFor(() => expect(cash).toBeDisabled());
    await screen.findByText(labels["pos.adjustBeforePayment"]);
    fireEvent.keyDown(window, { key: "F8" });
    expectNoCashReturn(locale);
    expect(unsettledTicket(scope)).toBe(false);
    expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    expect(Object.keys(localStorage).some(k => k.includes(".cash-return."))).toBe(false);
    cleanup();
    const { container } = openTill(locale);
    await screen.findByText(labels["pos.adjustBeforePayment"]);
    expectNoCashReturn(locale);
    expect(screen.getByLabelText(labels["pos.cashTender"])).toHaveValue(normalized);
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    fireEvent.click(screen.getByText(locale === "ar" ? "ما استلمت نقد" : "No cash taken"));
    expect(loadDraft(scope)?.cashText).toBe("");
    fireEvent.click(within(screen.getByTestId("ticket-lines")).getByLabelText(new RegExp(labels["common.delete"])));
    expect(loadDraft(scope)).toBeNull();
  },
);

it.each([["en", "0.00"], ["ar", "١٠٫٠٠١"]] as const)(
  "clears %s entry %s after a 100% discount without offering change", async (locale, entry) => {
    const labels = dictionaries[locale];
    const ar = locale === "ar";
    vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
    const { container } = openTill(locale);
    fireEvent.click((await screen.findByText(ar ? "صنف 0" : "Item 0")).closest("button")!);
    fireEvent.change(screen.getByLabelText(labels["pos.cashTender"]), { target: { value: entry } });
    fireEvent.click(within(container.querySelector<HTMLElement>("header.till-head")!).getByText(labels["pos.discount"]));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.keyDown(dialog.getByLabelText(ar ? "نوع الخصم" : "Discount type"), { key: ar ? "ن" : "p" });
    fireEvent.change(dialog.getByLabelText(ar ? "القيمة" : "Value"), { target: { value: "100" } });
    fireEvent.click(dialog.getByText(ar ? "تطبيق الخصم" : "Apply discount"));
    expect(loadDraft(scope)?.orderDiscount).toMatchObject({ type: "percentage", value: 100 });
    expectNoCashReturn(locale);
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    expect(screen.getByLabelText(labels["pos.cashTender"])).toBeDisabled();
    const clear = ar ? "ما استلمت نقد" : "No cash taken";
    fireEvent.click(screen.getByRole("button", { name: clear }));
    expect(loadDraft(scope)).toMatchObject({ cashText: "", orderDiscount: { value: 100 } });
    expect(screen.queryByText(clear)).toBeNull();
    expectNoCashReturn(locale);
    expect(unsettledTicket(scope)).toBe(false);
  },
);

// jsdom does not insert printable characters on keydown. Use the native setter
// so each character also goes through React's controlled input and real storage.
function typeScan(field: HTMLInputElement, digits: string, gaps: Record<number, number> = {}, code = "Digit") {
  React.act(() => { field.focus(); field.select(); });
  let time = 0;
  function key(key: string, gap = 5, target = field.disabled ? document.body : field) {
    const event = createEvent.keyDown(target, { key, code: key.length === 1 ? code + key : key });
    Object.defineProperty(event, "timeStamp", { value: time += gap });
    const allowed = fireEvent(target, event);
    if (allowed && key.length === 1 && target === field && !field.disabled) {
      field.setRangeText(key, field.selectionStart!, field.selectionEnd!, "end");
      fireEvent.input(field);
      // Chromium moves focus to the body when a failed save disables cash.
      if (field.disabled) fireEvent.focusOut(field, { relatedTarget: null });
    }
    return allowed;
  }
  for (const [i, digit] of [...digits].entries()) key(digit, gaps[i]);
  return key;
}

it.each([
  // The Enter gaps were measured. For Tab only the 128 ms total was known.
  ["", "Enter", 47, 8, 73, "Digit"],
  ["", "Enter", 25, 54, 19, "Digit"],
  ["10.00", "Tab", 47, 8, 73, "Digit"],
  ["10.00", "Tab", 73, 8, 47, "Digit"],
  ["10.00", "Tab", 8, 73, 47, "Digit"],
  ["10.00", "Tab", 60, 60, 8, "Digit"],
  ["10.00", "Tab", 60, 8, 60, "Digit"],
  ["10.00", "Tab", 70, 35, 23, "Numpad"],
] as const)("restores %j after 007 and %s with gaps %i, %i, %i ms on %s through reopen", async (original, suffix, first, second, end, code) => {
  const product = { ...products[0], price: 3 };
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  fireEvent.click((await screen.findByText(product.name)).closest("button")!);
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  if (original) fireEvent.change(field, { target: { value: original } });
  const key = typeScan(field, "007", { 1: first, 2: second }, code);
  expect(loadDraft(scope)).toMatchObject({ cashText: "", unconfirmedCashText: "007" });
  expect(key(suffix, end)).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  expect(field).toHaveFocus();
  const check = (root: HTMLElement) => {
    expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue(original);
    expect(root.querySelector<HTMLButtonElement>(".pos-action-primary")?.disabled).toBe(!original);
    const draft = loadDraft(scope)!;
    expect(draft.cashText).toBe(original);
    expect(draft.priorCashText).toBeUndefined();
    expect(draft.unconfirmedCashText).toBeUndefined();
    expect(draft.payments).toEqual([]);
    expect(unsettledTicket(scope)).toBe(!!original);
    if (original) {
      expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe(original);
      expect(screen.getByTestId("change-due")).toHaveTextContent("7.00");
    } else expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check(container);
  cleanup();
  const reopened = openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  check(reopened.container);
});

it.each([
  ["", undefined, false], ["0.00", undefined, false], ["10.009", undefined, false],
  ["10.00", undefined, false], ["", "10.00", false], ["0", "10.00", true],
  ["", undefined, true],
] as const)("rolls a wrong-field scan back to %j with previous cash %j and split %s", async (cashText, priorCashText, split) => {
  const payments = split ? [{ method: "cash" as const, amount: 2, tenderedAmount: 2, changeAmount: 0 }] : [];
  const product = { ...products[0], barcode: "000003" };
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText, priorCashText, cashReceived: 0, changeDue: 0,
    lines: pricing.addProductLine([], product),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const journal = unsettledTicket(scope);
  const key = typeScan(field, "000003", split ? { 3: 125 } : undefined);
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(key(split ? "Tab" : "Enter")).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  expect(field).toHaveValue(cashText);
  const restored = loadDraft(scope)!;
  expect(restored.cashText).toBe(cashText);
  expect(restored.priorCashText).toBe(priorCashText);
  expect(restored.payments).toEqual(payments);
  expect(unsettledTicket(scope)).toBe(journal);
  expect(api.orders.checkout).not.toHaveBeenCalled();
  if (!journal && !cashText) {
    expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    fireEvent.keyDown(field, { key: "F2" });
    const search = container.querySelector<HTMLInputElement>("[data-barcode]")!;
    await waitFor(() => expect(search).toHaveFocus());
    fireEvent.change(search, { target: { value: "000003" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(loadDraft(scope)?.lines[0].quantity).toBe(2));
  } else if (cashText === "10.00") {
    fireEvent.change(field, { target: { value: "" } });
    expect(loadDraft(scope)?.priorCashText).toBe("10.00");
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  }
});

function failCashWrite(failKey: string, failText: string) {
  const set = Storage.prototype.setItem;
  const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, raw) {
    const entry = key.endsWith(failKey) && JSON.parse(raw);
    if (entry && (entry.unconfirmedCashText ?? entry.cashText) === failText) {
      failure.mockRestore();
      throw new Error("full");
    }
    set.call(this, key, raw);
  });
}

it.each([
  ["000003", 6, false, "", undefined, "Enter"],
  ["000003A", 6, false, "", undefined, "Enter"],
  ["000003-1", 6, false, "", undefined, "Enter"],
  ["000003/A+7", 6, false, "", undefined, "Tab"],
  ["000003-1", 1, true, "", "10.00", "Tab"],
  ["000003", "suffix", false, "", undefined, "Enter"],
  ["000003", 3, false, "", undefined, "Tab"],
  ["000003", 1, true, "", "10.00", "Tab"],
  ["000003", 4, true, "", "10.00", "Enter"],
  ["123456", 3, true, "10.00", undefined, "Tab"],
  ["000003", 6, true, "", undefined, "Enter"],
] as const)("rejects %s after write %s fails (split %s, cash %j, prior %j, suffix %s)", async (digits, failAt, split, cashText, priorCashText, suffix) => {
  const product = { ...products[0], price: 3 };
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText, priorCashText, cashReceived: 0, changeDue: 0,
    lines: [{ key: "line", product, quantity: 1, modifiers: [] }],
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  failCashWrite(split || failAt === 6 ? ".accepted" : ".draft", failAt === "suffix" ? "" : digits.slice(0, failAt));
  const key = typeScan(field, digits, split && digits.startsWith("0") ? { 2: 125 } : undefined);
  expect(field.disabled).toBe(failAt !== "suffix");
  const before = loadDraft(scope);
  expect(before?.cashText).toBe("");
  expect(key(suffix, failAt === 4 ? 125 : 5)).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  expect(field).toHaveValue(cashText);
  expect(field).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(loadDraft(scope)).toEqual(before);
  expect(screen.getByText(dictionaries.en["pos.keepCashOpen"])).toBeVisible();
  fireEvent.click(screen.getByText(dictionaries.en["common.retry"]));
  const restored = loadDraft(scope)!;
  expect(restored.cashText).toBe(cashText);
  expect(restored.priorCashText).toBe(priorCashText);
  expect(restored.payments).toEqual(payments);
  expect(unsettledTicket(scope)).toBe(split);
  if (!split) expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
  if (!cashText) expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  cleanup();
  openTill("en");
  const reopened = screen.getByLabelText(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(reopened).toBeEnabled());
  expect(reopened).toHaveValue(cashText);
  expect(loadDraft(scope)?.payments).toEqual(payments);
  expect(loadDraft(scope)?.priorCashText).toBe(priorCashText);
});

it.each(["failed write", "refresh pending", "refresh finished"])("keeps a rejected scan out of cash during customer revalidation (%s)", async mode => {
  const failed = mode === "failed write";
  const product = { ...products[0], price: 3 };
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", customerId: customer.id,
    paymentMethod: "cash", payments: [], cashText: "", cashReceived: 0, changeDue: 0,
    lines: pricing.addProductLine([], product),
  }, undefined, true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([customer]).mockImplementationOnce(async () => {
    await gate;
    return [customer];
  });
  const scanner = renderHook(useScannerGuard);
  const { container, client } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  const complete = container.querySelector(".pos-action-primary")!;
  await waitFor(() => expect(field).toBeEnabled());
  if (failed) failCashWrite(".accepted", "000003");
  const key = typeScan(field, "000003");
  expect(field.disabled).toBe(failed);
  const before = loadDraft(scope);
  void client.invalidateQueries({ queryKey: ["customers", "ticket"] });
  await screen.findByText(dictionaries.en["common.loading"]);
  expect(field).toBeDisabled();
  if (!failed) fireEvent.focusOut(field, { relatedTarget: null });
  expect(complete).toBeDisabled();
  if (mode === "refresh finished") {
    release();
    await waitFor(() => expect(field).toBeEnabled());
  }
  // Once the disabled field loses focus, subsequent keys go to the body
  // even if the lookup returns before the scanner sends Enter.
  expect(key("Enter", 5, document.body)).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  expect(field).toHaveValue("");
  expect(complete).toBeDisabled();
  if (mode !== "refresh finished") {
    expect(loadDraft(scope)?.cashText).toBe("");
    expect(loadDraft(scope)).toEqual(before);
    const retry = screen.getByText(dictionaries.en["common.retry"]);
    expect(retry).toBeDisabled();
    release();
    await waitFor(() => expect(retry).toBeEnabled());
    expect(complete).toBeDisabled();
    fireEvent.click(retry);
  }
  expect(loadDraft(scope)).toMatchObject({ cashText: "", customerId: customer.id });
  expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
  expect(field).toBeEnabled();
  expect(complete).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each([
  ["customer", false], ["customer", true], ["catalog", false], ["shift", true],
  ["rollback failure", false], ["digit failure", true], ["before suffix", false],
] as const)("cannot restore scanned cash after %s (split %s)", async (reason, split) => {
  const product = { ...products[0], price: 3 };
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  const productsList = vi.spyOn(api.products, "list").mockResolvedValue([product]);
  const current = vi.spyOn(api.cashSessions, "current");
  const customers = vi.mocked(api.customerDebts.listCustomers).mockResolvedValue([customer]);
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", customerId: customer.id,
    paymentMethod: "cash", payments, cashText: "", cashReceived: 0, changeDue: 0,
    lines: pricing.addProductLine([], product),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { client, container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const failed = reason === "digit failure";
  if (failed) failCashWrite(".accepted", "123");
  const key = typeScan(field, failed ? "123456" : "000003");
  const refresh = reason === "customer" || reason === "catalog" || reason === "shift";
  if (refresh) {
    const stalled = new Promise<never>(() => {});
    if (reason === "customer") customers.mockReturnValueOnce(stalled);
    if (reason === "catalog") productsList.mockReturnValueOnce(stalled);
    if (reason === "shift") current.mockReturnValueOnce(stalled);
    void client.invalidateQueries({ queryKey: [reason === "customer" ? "customers" : reason === "catalog" ? "products" : "session"] });
    await waitFor(() => expect(field).toBeDisabled());
    fireEvent.focusOut(field, { relatedTarget: null });
  }
  if (reason === "rollback failure") failCashWrite(".draft", "");
  if (reason !== "before suffix") {
    expect(key("Enter")).toBe(false);
    expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  }
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  cleanup();
  const reopened = openTill("en");
  const input = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(input).toBeEnabled());
  expect(input).toHaveValue("");
  expect(reopened.container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(loadDraft(scope)).toMatchObject({ cashText: "", payments });
  expectNoCashReturn("en");
  if (reason === "before suffix") {
    expect(loadDraft(scope)?.unconfirmedCashText).toBe("000003");
    renderHook(useScannerGuard);
    const rescan = typeScan(input, "000004");
    expect(rescan("Enter")).toBe(false);
    expect(loadDraft(scope)?.unconfirmedCashText).toBe("000003");
    fireEvent.click(screen.getByText("No cash taken"));
    expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
    expect(unsettledTicket(scope)).toBe(false);
  }
  fireEvent.keyDown(window, { key: "F8" });
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["10", "100", "1.05", "007"])("saves keyboard cash %s on manual confirmation and survives reopen", async text => {
  restoreCash();
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, text, text === "007" ? { 1: 70, 2: 70 } : undefined);
  expect(key("Tab", text === "007" ? 73 : 5)).toBe(true);
  expect(loadDraft(scope)?.cashText).toBe(text);
  cleanup();
  openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue(text));
});

it.each([
  ["F8", 1, "10.00", false, "Enter"], ["F8", 2, "", true, "Tab"], ["F8", 3, "10.00", true, "Enter"],
  ["F8", 4, "", false, "Tab"], ["F8", 5, "", false, "Enter"], ["F8", 5, "10.00", false, "Enter"],
  ["F5", 5, "10.00", true, "Enter"], ["pointer", 4, "", true, "Tab"], ["Ctrl+R", 5, "", false, "Enter"],
] as const)("rejects 000003 interrupted by %s after %i digits over %j (split %s, %s) through reopen", async (action, at, original, split, suffix) => {
  const product = { ...products[0], price: 3 };
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText: original, cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], product),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const journal = unsettledTicket(scope);
  const digits = "000003";
  const key = typeScan(field, digits.slice(0, at));
  if (action === "pointer") fireEvent.pointerDown(document.body);
  else if (action === "Ctrl+R") fireEvent.keyDown(field, { key: "r", ctrlKey: true });
  else if (action === "F8") expect(key(action)).toBe(false);
  else key(action);
  for (const digit of digits.slice(at)) key(digit);
  expect(key(suffix)).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  const check = () => {
    expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue(original);
    const draft = loadDraft(scope)!;
    expect(draft).toMatchObject({ cashText: original, payments });
    expect(draft.unconfirmedCashText).toBeUndefined();
    expect(draft.priorCashText).toBeUndefined();
    expect(unsettledTicket(scope)).toBe(journal);
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check();
  cleanup();
  openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  check();
});

it.each([
  ["000", "Tab", 2, 2, false, 5], ["1234", "F8", 2, 2, false, 5], ["1234", "Enter", 1, 2, true, 5],
  ["007", "Tab", 2, 2, false, 5], ["000003", "Enter", 2, 2, false, 5], ["007", "F8", 2, 2, false, 5],
  ["007", "Tab", 0, 2, false, 5], ["000003", "Enter", 0, 2, true, 5], ["007", "F8", 0, 2, true, 5],
  ["007", "Enter", 1, 1, true, 5], ["007", "Tab", 1, 2, false, 5], ["007", "F8", 0, 1, false, 5],
  ["07", "Tab", 2, 2, false, 5], ["07", "Enter", 1, 2, true, 5], ["007", "Tab", 2, 2, true, 73],
  ["007", "F8", 1, 2, false, 73], ["000003", "Enter", 0, 0, true, 120],
  ["96385074", "Enter", 0, 2, false, 5], ["96385074", "Tab", 1, 1, true, 70],
] as const)("guards numpad scan %s before %s over confirmed 10 at %i..%i (split %s, gap %i) through reopen", async (digits, end, start, stop, split, gap) => {
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText: "10", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], products[0]),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "", {}, "Numpad");
  field.setSelectionRange(start, stop);
  for (const [index, digit] of [...digits].entries()) key(digit, index === 1 ? gap : 5);
  expect(key(end)).toBe(false);
  if (end !== "F8") expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  const check = (root: HTMLElement) => {
    const draft = loadDraft(scope)!;
    expect(draft.payments).toEqual(payments);
    expect(draft.cashText).toBe(end === "F8" ? "" : "10");
    expect(draft.cashChoice).toBeUndefined();
    expect(screen.queryByRole("group", { name: "How much cash did you receive?" })).toBeNull();
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe(draft.cashText);
    if (end !== "F8") expect(screen.getByTestId("change-due")).toHaveTextContent(split ? "4.00" : "3.00");
    expect(draft.priorCashText).toBe(end === "F8" ? "10" : undefined);
    expect(draft.unconfirmedCashText).toBe(end === "F8" ? "10".slice(0, start) + digits + "10".slice(stop) : undefined);
    expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue(draft.cashText);
    expect(root.querySelector<HTMLButtonElement>(".pos-action-primary")?.disabled).toBe(end === "F8");
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check(container);
  cleanup();
  const reopened = openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  check(reopened.container);
});

it.each([
  // Chromium lost the 0 after a failed save of 170, then received Tab 8.1 ms later.
  ["70", "Tab", 1, 1, false, 72.8],
  ["70", "Tab", 1, 1, false, 56], ["70", "Tab", 1, 1, true, 73],
  ["70", "Tab", 1, 1, false, 120], ["23", "Enter", 0, 1, true, 550],
  ["31", "Tab", 1, 2, false, 81], ["45", "Enter", 0, 2, true, 120],
  ["56", "Tab", 2, 2, true, 79], ["67", "Enter", 0, 0, false, 200],
  ["88", "Enter", 0, 1, false, 70], ["99", "Tab", 1, 1, true, 550],
  ["12", "Tab", 1, 1, true, 120], ["81", "Enter", 0, 2, false, 700],
  ["07", "Tab", 1, 1, false, 5], ["07", "Enter", 0, 0, true, 5],
  ["07", "Tab", 1, 1, false, 56], ["07", "Tab", 1, 1, true, 73],
  ["07", "Tab", 1, 1, false, 120], ["07", "Enter", 0, 1, true, 120],
  ["007", "Tab", 1, 1, true, 73], ["000003", "Enter", 1, 1, false, 73],
  ["007", "Enter", 0, 1, false, 73], ["000003", "Tab", 0, 1, true, 73],
  ["007", "Tab", 2, 2, false, 73], ["000003", "Enter", 0, 2, true, 73],
] as const)("keeps 10 after interrupted insertion of %s and %s at %i..%i (split %s, gap %s), Retry and reopen", async (digits, suffix, start, stop, split, gap) => {
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText: "10", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], products[0]),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "", {}, "Numpad");
  field.setSelectionRange(start, stop);
  failCashWrite(".accepted", "10".slice(0, start) + digits[0] + "10".slice(stop));
  key(digits[0]);
  expect(field).toBeDisabled();
  // Let the real idle timer elapse on the longer delays as well.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, gap)); });
  for (const [index, digit] of [...digits.slice(1)].entries()) expect(key(digit, index ? 5 : gap)).toBe(false);
  const suffixGap = gap === 72.8 ? 8.1 : 5;
  await act(async () => { await new Promise(resolve => setTimeout(resolve, suffixGap)); });
  expect(key(suffix, suffixGap)).toBe(false);
  expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  expect(field).toHaveValue("10.00");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(screen.getByText(dictionaries.en["pos.keepCashOpen"])).toBeVisible();
  fireEvent.click(screen.getByText(dictionaries.en["common.retry"]));
  const check = () => {
    expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue("10");
    expect(screen.getByTestId("change-due")).toHaveTextContent(split ? "4.00" : "3.00");
    const restored = loadDraft(scope)!;
    expect(restored).toMatchObject({ cashText: "10", payments });
    expect(restored.priorCashText).toBeUndefined();
    expect(restored.unconfirmedCashText).toBeUndefined();
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe("10");
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check();
  cleanup();
  openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  check();
});

it.each(["Enter", "pointer", "idle"] as const)("ends numpad continuation when 10 is confirmed by %s", async end => {
  restoreCash();
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "10", {}, "Numpad");
  if (end === "pointer") fireEvent.pointerDown(field);
  else if (end === "Enter") key("Enter");
  await waitFor(() => expect(loadDraft(scope)?.cashText).toBe("10"));
  for (const digit of "000") key(digit);
  expect(key("Tab")).toBe(false);
  expect(loadDraft(scope)?.cashText).toBe("10");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each([
  ["1000", 1, "F8", false], ["1000", 1, "Tab", false], ["12000", 2, "Enter", false], ["10000", 1, "F8", false],
  ["1000", 1, "F8", true], ["1000", 2, "Tab", true],
] as const)("continues manual numpad %s after a pause at digit %i before %s (split %s) through reopen", async (amount, pause, end, split) => {
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText: "10.00", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], products[0]),
  }, undefined, true);
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, amount, { 1: 35, 2: 35, 3: 35, 4: 35, [pause]: 70 }, "Numpad");
  if (end === "F8") vi.mocked(api.orders.checkout).mockRejectedValueOnce(new Error("offline"));
  key(end);
  expect(loadDraft(scope)?.cashText).toBe(amount);
  expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
  if (end === "F8") {
    await waitFor(() => expect(api.orders.checkout).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.orders.checkout).mock.calls[0][0].payments).toMatchObject([...payments, { method: "cash", tenderedAmount: Number(amount) }]);
  } else expect(api.orders.checkout).not.toHaveBeenCalled();
  cleanup();
  openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toHaveValue(amount);
  expect(loadDraft(scope)?.payments).toEqual(payments);
});

it.each([
  [70, "Tab", false, "en"], [70, "F8", false, "en"],
  [120, "Tab", true, "en"], [550, "F8", true, "en"],
] as const)("checks numpad 1 then 000 after %i ms on the till before %s (already confirmed %s, %s)", async (pause, end, confirmed, locale) => {
  const labels = dictionaries[locale];
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments: [],
    cashText: confirmed ? "1" : "", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], products[0]),
  }, undefined, true);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill(locale);
  const field = screen.getByLabelText<HTMLInputElement>(labels["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const continuous = !confirmed && pause === 70;
  if (continuous && end === "F8") vi.mocked(api.orders.checkout).mockRejectedValueOnce(new Error("offline"));
  // Advance the actual guard timers as well as the synthetic keyboard clock.
  vi.useFakeTimers();
  try {
    const key = typeScan(field, confirmed ? "" : "1", {}, "Numpad");
    if (confirmed) field.setSelectionRange(1, 1);
    act(() => { vi.advanceTimersByTime(pause); });
    expect(loadDraft(scope)?.cashText).toBe(continuous ? "" : "1");
    key("0", pause);
    for (const gap of [35, 35]) {
      act(() => { vi.advanceTimersByTime(gap); });
      key("0", gap);
    }
    expect(loadDraft(scope)).toMatchObject({ cashText: "", unconfirmedCashText: "1000" });
    act(() => { vi.advanceTimersByTime(5); });
    const allowed = key(end);
    if (!continuous) expect(allowed).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  } finally {
    vi.useRealTimers();
  }
  if (continuous) {
    expect(loadDraft(scope)?.cashText).toBe("1000");
    if (end === "F8") {
      await waitFor(() => expect(api.orders.checkout).toHaveBeenCalledTimes(1));
      expect(vi.mocked(api.orders.checkout).mock.calls[0][0].payments).toMatchObject([{ method: "cash", tenderedAmount: 1000, changeAmount: 993 }]);
    } else expect(api.orders.checkout).not.toHaveBeenCalled();
    return;
  }
  expect(api.orders.checkout).not.toHaveBeenCalled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(field).toHaveFocus();
  if (end === "Tab") {
    expect(loadDraft(scope)?.cashText).toBe("1");
    expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
    expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
    expect(scanner.result.current.warning?.cashCorrection).toBe(true);
  } else {
    expect(loadDraft(scope)).toMatchObject({ cashText: "", priorCashText: "1", unconfirmedCashText: "1000" });
    expect(container.querySelector(".till-amounts")).toHaveTextContent("1.00");
    expect(screen.getByText(labels["pos.scan.correctCash"])).toBeVisible();
  }
  if (confirmed) {
    cleanup();
    const reopened = openTill(locale);
    await waitFor(() => expect(screen.getByLabelText(labels["pos.cashTender"])).toBeEnabled());
    expect(screen.getByLabelText(labels["pos.cashTender"])).toHaveValue(end === "Tab" ? "1" : "");
    expect(reopened.container.querySelector(".pos-action-primary")).toBeDisabled();
    if (end === "F8") expect(screen.getByText(labels["pos.scan.correctCash"])).toBeVisible();
  }
  fireEvent.click(screen.getByLabelText(labels["pos.keypad.open"]));
  const keypad = within(screen.getByRole("dialog"));
  if (end === "Tab") fireEvent.click(keypad.getByText(labels["pos.keypad.clear"]));
  for (const digit of "1000") fireEvent.click(keypad.getByLabelText(digit));
  fireEvent.click(keypad.getByText(labels["pos.keypad.done"]));
  expect(loadDraft(scope)?.cashText).toBe("1000");
  expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
  expect(loadDraft(scope)?.priorCashText).toBeUndefined();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  cleanup();
  openTill(locale);
  await waitFor(() => expect(screen.getByLabelText(labels["pos.cashTender"])).toHaveValue("1000"));
  expect(screen.getByTestId("change-due")).toHaveTextContent("993.00");
});

async function cashOnOneUnitSale(split: boolean, locale: "en" | "ar") {
  const product = { ...products[0], price: split ? 2 : 1 };
  vi.spyOn(api.products, "list").mockResolvedValue([product]);
  const payments = split ? [{ method: "cash" as const, amount: 1, tenderedAmount: 1, changeAmount: 0 }] : [];
  saveDraft(scope, {
    commandId: "sale", ticketId: "ticket", cashSessionId: "shift", paymentMethod: "cash", payments,
    cashText: "", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], product),
  }, undefined, true);
  renderHook(useScannerGuard);
  const view = openTill(locale);
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries[locale]["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  return { ...view, field, payments };
}

it.each([
  ["Enter", false, {}, undefined], ["Tab", true, { 4: 70 }, undefined],
  ["Tab", false, { 1: 70, 2: 70, 3: 70, 4: 70, 5: 70, 6: 70, 7: 70 }, undefined],
  ["F8", false, {}, undefined], ["idle", true, {}, undefined],
  ["Enter", true, { 4: 120 }, "9638"], ["Tab", false, { 5: 120, 6: 180 }, "96385"],
] as const)("keeps a numpad EAN-8 out of cash on %s and reopen (split %s, delays %j)", async (end, split, gaps, prior) => {
  const { field, container, payments } = await cashOnOneUnitSale(split, "en");
  const digits = "96385074";
  vi.useFakeTimers();
  try {
    const key = typeScan(field, "", {}, "Numpad");
    for (const [index, digit] of [...digits].entries()) {
      const delay = (gaps as Record<number, number>)[index] ?? 5;
      act(() => { vi.advanceTimersByTime(delay); });
      key(digit, delay);
    }
    expect(loadDraft(scope)).toMatchObject({ cashText: "", unconfirmedCashText: digits, payments });
    if (end === "idle") act(() => { vi.advanceTimersByTime(550); });
    else expect(key(end)).toBe(false);
    key("F8");
  } finally {
    vi.useRealTimers();
  }
  const check = (root: HTMLElement) => {
    const saved = loadDraft(scope)!;
    expect(saved).toMatchObject({ cashText: "", cashReceived: 0, changeDue: 0, payments });
    expect(saved.unconfirmedCashText).toBe(end === "idle" || end === "F8" || prior ? digits : undefined);
    expect(saved.priorCashText).toBe(prior);
    expect(root.querySelector(".pos-action-primary")).toBeDisabled();
    if (prior) expect(root.querySelector(".till-amounts")).toHaveTextContent("Previous entry");
    else if (split) {
      expect(screen.getByText(dictionaries.en["pos.stillDue"])).toBeVisible();
      expect(screen.getByTestId("change-due")).toHaveTextContent("1.00");
    } else expect(screen.queryByTestId("change-due")).toBeNull();
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check(container);
  cleanup();
  const reopened = openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  check(reopened.container);
});

it("keeps a slow barcode-length integer unconfirmed across checkout and reload", async () => {
  const { field, container } = await cashOnOneUnitSale(false, "en");
  vi.useFakeTimers();
  try {
    const key = typeScan(field, "", {}, "Numpad");
    for (const digit of "96385074") {
      act(() => { vi.advanceTimersByTime(120); });
      key(digit, 120);
    }
    act(() => { vi.advanceTimersByTime(600); });
    key("Tab");
    key("F8");
  } finally {
    vi.useRealTimers();
  }
  expect(api.orders.checkout).not.toHaveBeenCalled();
  expect(loadDraft(scope)).toMatchObject({ cashText: "", cashReceived: 0, unconfirmedCashText: "96385074" });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  cleanup();
  const reopened = openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  expect(reopened.container.querySelector(".pos-action-primary")).toBeDisabled();
});

it.each([
  // Chromium posted 10 with 9 change for the first sequence. Last gap is to Tab.
  ["10", [69.1, 120.9, 34.6, 17.6], false],
  ["10", [56, 120, 35, 5], false], ["10", [70, 120, 35, 5], true],
  ["10", [73, 120, 35, 5], false], ["10", [79, 120, 35, 5], true],
  ["27", [120, 120, 35, 5], true], ["32", [550, 120, 70, 5], false],
  ["498", [56, 79, 550, 35, 5], false], ["762", [120, 70, 120, 35, 5], true],
] as const)("protects fresh %s00 with mixed pauses %j and Tab then F8 (split %s) through reopen", async (prefix, gaps, split) => {
  const { field, container, payments } = await cashOnOneUnitSale(split, "en");
  const amount = prefix + "00";
  vi.useFakeTimers();
  try {
    const key = typeScan(field, amount[0], {}, "Numpad");
    for (const [index, gap] of gaps.entries()) {
      act(() => { vi.advanceTimersByTime(gap); });
      if (index === prefix.length - 1) expect(loadDraft(scope)?.cashText).toBe(prefix);
      key(amount[index + 1] ?? "Tab", gap);
    }
    key("F8");
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  } finally {
    vi.useRealTimers();
  }
  const check = (root: HTMLElement) => {
    const protectedCash = { cashText: "", priorCashText: prefix, unconfirmedCashText: amount, cashChoice: true, payments };
    expect(loadDraft(scope)).toMatchObject(protectedCash);
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject(protectedCash);
    expect(root.querySelector(".pos-action-primary")).toBeDisabled();
    expect(screen.queryByTestId("change-due")).toBeNull();
    const choices = within(root).getByRole("group", { name: "How much cash did you receive?" });
    expect(within(choices).getByRole("button", { name: /Use .*\.00/ })).toBeEnabled();
    expect(within(choices).getByRole("button", { name: /Keep .*\.00/ })).toBeEnabled();
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check(container);
  cleanup();
  renderHook(useScannerGuard);
  const reopened = openTill("en");
  const tender = screen.getByLabelText(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(tender).toBeEnabled());
  fireEvent.keyDown(tender, { key: "F8" });
  check(reopened.container);
});

it.each(["rapid digits", "failed digit", "before suffix", "failed idle save"] as const)(
  "never makes a fresh prefix payable after %s, Retry and reopen", async mode => {
    const { field, container, payments } = await cashOnOneUnitSale(true, "en");
    vi.useFakeTimers();
    try {
      const key = typeScan(field, "1", {}, "Numpad");
      if (mode === "failed idle save") failCashWrite(".accepted", "1");
      act(() => { vi.advanceTimersByTime(120); });
      if (mode === "failed digit" || mode === "before suffix") failCashWrite(".accepted", "17");
      expect(key("7", 120)).toBe(mode !== "failed idle save");
      if (mode !== "rapid digits") expect(field).toBeDisabled();
      for (const digit of "892") {
        act(() => { vi.advanceTimersByTime(35); });
        key(digit, 35);
      }
      if (mode !== "before suffix") key("Tab");
      if (mode !== "rapid digits") {
        const retry = screen.getByText(dictionaries.en["common.retry"]);
        expect(retry).toBeEnabled();
        fireEvent.click(retry);
        expect(field).toBeEnabled();
      }
      key("F8");
      await act(async () => { await vi.advanceTimersByTimeAsync(5); });
    } finally {
      vi.useRealTimers();
    }
    const check = (root: HTMLElement) => {
      expect(loadDraft(scope)).toMatchObject({ cashText: "", payments });
      expect(loadDraft(scope)?.cashChoice).toBeUndefined();
      expect(root.querySelector(".pos-action-primary")).toBeDisabled();
      expect(api.orders.checkout).not.toHaveBeenCalled();
    };
    check(container);
    cleanup();
    const reopened = openTill("en");
    await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
    check(reopened.container);
  },
);

async function pausedCash(pause: number, end: string, split = false, locale: "en" | "ar" = "en", failAt?: string) {
  const view = await cashOnOneUnitSale(split, locale);
  vi.useFakeTimers();
  try {
    const key = typeScan(view.field, "1", {}, "Numpad");
    act(() => { vi.advanceTimersByTime(pause); });
    expect(loadDraft(scope)?.cashText).toBe("1");
    if (failAt) failCashWrite(".accepted", failAt);
    key("0", pause);
    // Chromium's measured one-unit sale, including the final gap to Tab.
    const [second, third, suffix] = pause === 119.6 ? [34.9, 34.8, 11.3] : [35, 35, 5];
    for (const gap of [second, third]) {
      act(() => { vi.advanceTimersByTime(gap); });
      key("0", gap);
    }
    act(() => { vi.advanceTimersByTime(suffix); });
    if (end === "idle") act(() => { vi.advanceTimersByTime(550); });
    else expect(key(end, suffix)).toBe(false);
    if (!failAt) {
      const saved = loadDraft(scope);
      key(end === "F8" ? "Enter" : "F8");
      expect(loadDraft(scope)).toEqual(saved);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  } finally {
    vi.useRealTimers();
  }
  return view;
}

it.each([
  [119.6, "Tab", false, "en", true],
  [81.3, "F8", false, "en", true], [82, "Tab", false, "en", false],
  [120, "Tab", true, "ar", true], [120, "F8", false, "ar", false],
  [550, "Tab", false, "en", true], [550, "F8", true, "en", false],
  [120, "Enter", true, "en", true], [120, "idle", false, "en", false],
] as const)("requires a cash choice after %s ms and %s (split %s, %s, use %s)", async (pause, end, split, locale, use) => {
  const { container, payments } = await pausedCash(pause, end, split, locale);
  const label = dictionaries[locale]["pos.cashTender"];
  const useLabel = locale === "ar" ? /استخدم.*1,000\.00/ : /Use.*1,000\.00/;
  const keepLabel = locale === "ar" ? /احتفظ.*1\.00/ : /Keep.*1\.00/;
  const check = (root: HTMLElement) => {
    const saved = loadDraft(scope)!;
    expect(saved).toMatchObject({ cashText: "", priorCashText: "1", unconfirmedCashText: "1000", cashChoice: true, payments });
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject({ cashText: "", priorCashText: "1", unconfirmedCashText: "1000" });
    expect(screen.getByLabelText(label)).toHaveValue("");
    expect(screen.queryByTestId("change-due")).toBeNull();
    expect(root.querySelector(".pos-action-primary")).toBeDisabled();
    expect(screen.getByRole("button", { name: useLabel })).toBeEnabled();
    expect(screen.getByRole("button", { name: keepLabel })).toBeEnabled();
    fireEvent.keyDown(screen.getByLabelText(label), { key: "F8" });
    fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" });
    expect(loadDraft(scope)).toEqual(saved);
    expect(api.orders.checkout).not.toHaveBeenCalled();
  };
  check(container);
  cleanup();
  renderHook(useScannerGuard);
  const reopened = openTill(locale);
  await waitFor(() => expect(screen.getByLabelText(label)).toBeEnabled());
  check(reopened.container);
  fireEvent.click(screen.getByRole("button", { name: use ? useLabel : keepLabel }));
  const amount = use ? "1000" : "1";
  expect(loadDraft(scope)).toMatchObject({ cashText: amount, payments });
  expect(loadDraft(scope)?.priorCashText).toBeUndefined();
  expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
  expect(screen.getByTestId("change-due")).toHaveTextContent(use ? "999.00" : "0.00");
  expect(reopened.container.querySelector(".pos-action-primary")).toBeEnabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  cleanup();
  openTill(locale);
  await waitFor(() => expect(screen.getByLabelText(label)).toHaveValue(amount));
  expect(screen.queryByRole("button", { name: useLabel })).toBeNull();
  if (pause === 119.6) {
    vi.mocked(api.orders.checkout).mockRejectedValueOnce(new Error("offline"));
    fireEvent.keyDown(screen.getByLabelText(label), { key: "F8" });
    await waitFor(() => expect(api.orders.checkout).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.orders.checkout).mock.calls[0][0].payments).toMatchObject([
      { method: "cash", amount: 1, tenderedAmount: 1000, changeAmount: 999 },
    ]);
  }
});

it.each(["10", "100", "1000"])("retries a paused numpad write at %s only as an unconfirmed choice", async failAt => {
  const { container, payments } = await pausedCash(120, "Tab", true, "en", failAt);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(screen.queryByRole("button", { name: /Use.*1,000/ })).toBeNull();
  fireEvent.click(screen.getByText(dictionaries.en["common.retry"]));
  expect(loadDraft(scope)).toMatchObject({ cashText: "", cashChoice: true, priorCashText: "1", unconfirmedCashText: "1000", payments });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(screen.getByRole("button", { name: /Use.*1,000/ })).toBeEnabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["Use", "Keep"])("retries only the chosen cash amount after %s fails", async action => {
  const { container, payments } = await pausedCash(120, "F8", true);
  const amount = action === "Use" ? "1000" : "1";
  failCashWrite(".accepted", amount);
  fireEvent.click(screen.getByRole("button", { name: new RegExp("^" + action + ".*1") }));
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(loadDraft(scope)).toMatchObject({ cashText: "", cashChoice: true, payments });
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getByRole("textbox")).toHaveValue(amount + ".00");
  fireEvent.click(dialog.getByText(dictionaries.en["common.retry"]));
  expect(loadDraft(scope)).toMatchObject({ cashText: amount, payments });
  expect(loadDraft(scope)?.cashChoice).toBeUndefined();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["amount", "ticket", "split", "line", "access", "claim"])("rejects a stale cash choice after a change of %s before notification", async change => {
  const { container } = await pausedCash(120, "Tab", true);
  const button = screen.getByRole("button", { name: /Use.*1,000/ });
  const accepted = loadDraft(scope)!;
  if (change === "access") localStorage.setItem(terminalKey(scope), "another-tab");
  else if (change === "claim") localStorage.setItem(cashReturnKey(scope, accepted.commandId), JSON.stringify([deviceId(), ""]));
  else {
    if (change === "amount") accepted.unconfirmedCashText = "10000";
    if (change === "ticket") accepted.ticketId = "different-ticket";
    if (change === "split") accepted.payments = [];
    if (change === "line") accepted.lines[0].quantity = 2;
    localStorage.setItem(acceptedKey(scope), JSON.stringify(accepted));
  }
  const before = localStorage.getItem(acceptedKey(scope));
  fireEvent.click(button);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(before);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("keeps the keypad available for a different amount without replaying a paused choice", async () => {
  const { container } = await pausedCash(120, "Tab");
  const old = screen.getByRole("button", { name: /Use.*1,000/ });
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.keypad.open"]));
  const pad = within(screen.getByRole("dialog"));
  fireEvent.click(pad.getByLabelText("5"));
  fireEvent.click(pad.getByText(dictionaries.en["pos.keypad.done"]));
  expect(old).not.toBeInTheDocument();
  fireEvent.click(old);
  expect(loadDraft(scope)?.cashText).toBe("5");
  expect(loadDraft(scope)?.cashChoice).toBeUndefined();
  expect(container.querySelector(".pos-action-primary")).toBeEnabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["paste", "refocus", "idle"])("accepts a new manual edit by %s after an interrupted scan", async action => {
  restoreCash();
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "00000");
  expect(key("F8")).toBe(false);
  expect(loadDraft(scope)?.unconfirmedCashText).toBe("00000");
  if (action === "paste") {
    fireEvent.paste(field);
    fireEvent.input(field, { target: { value: "20" }, inputType: "insertFromPaste" });
  } else {
    if (action === "refocus") act(() => { field.blur(); field.focus(); });
    else await act(async () => { await new Promise(resolve => setTimeout(resolve, 550)); });
    key("2");
    key("0");
  }
  expect(key("Tab")).toBe(true);
  expect(loadDraft(scope)?.cashText).toBe("20");
  expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["F5", "Ctrl+R", "pointer", "F8", "idle", "failed write", "F8 over previous cash"] as const)(
  "keeps a rapid cash scan unconfirmed across %s and reopen", async action => {
    const product = { ...products[0], price: 3 };
    vi.spyOn(api.products, "list").mockResolvedValue([product]);
    renderHook(useScannerGuard);
    const { container } = openTill("en");
    fireEvent.click((await screen.findByText(product.name)).closest("button")!);
    const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
    const selected = action === "F8 over previous cash";
    if (selected) fireEvent.change(field, { target: { value: "10.00" } });
    if (action === "failed write") failCashWrite(".accepted", "000003");
    const digits = selected ? "007" : "000003";
    const key = typeScan(field, digits, selected ? { 1: 60, 2: 60 } : undefined);
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    if (action === "Ctrl+R") fireEvent.keyDown(field, { key: "r", ctrlKey: true });
    else if (action === "pointer") fireEvent.pointerDown(document.body);
    else if (action === "idle") await act(async () => { await new Promise(resolve => setTimeout(resolve, 550)); });
    else if (action === "failed write") {
      fireEvent.pointerDown(document.body);
      fireEvent.click(screen.getByText(dictionaries.en["common.retry"]));
    } else if (selected) key("F8", 8);
    else key(action);
    if (action === "F8" || selected) expect(screen.getByText("No cash taken")).toBeVisible();
    expect(api.orders.checkout).not.toHaveBeenCalled();
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    fireEvent(window, new Event("pagehide"));
    expect(loadDraft(scope)?.cashText).toBe("");
    if (action !== "failed write") expect(loadDraft(scope)?.unconfirmedCashText).toBe(digits);
    if (selected) expect(loadDraft(scope)?.priorCashText).toBe("10.00");
    cleanup();
    const reopened = openTill("en");
    const input = screen.getByLabelText(dictionaries.en["pos.cashTender"]);
    await waitFor(() => expect(input).toBeEnabled());
    expect(input).toHaveValue("");
    expect(reopened.container.querySelector(".pos-action-primary")).toBeDisabled();
    expectNoCashReturn("en");
  },
);

it.each([
  ["100", "Digit", "pointer", 0], ["1.05", "Digit", "F5", 0], ["1000", "Numpad", "F8", 0],
  ["100", "Digit", "F8", 1], ["10.00", "Digit", "F8", 3],
] as const)("accepts manual %s on %s input before %s with a pause at %i", async (amount, code, action, pause) => {
  restoreCash();
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, amount, pause ? { [pause]: 70 } : {}, code);
  if (action === "F8") vi.mocked(api.orders.checkout).mockRejectedValueOnce(new Error("offline"));
  if (action === "pointer") fireEvent.pointerDown(document.body);
  else key(action);
  expect(loadDraft(scope)?.cashText).toBe(amount);
  if (action === "F8") await waitFor(() => expect(api.orders.checkout).toHaveBeenCalledTimes(1));
});

it.each(["Enter", "timeout", "F8"] as const)("keeps typed cash guarded until %s and confirms only the manual amount", async end => {
  restoreCash();
  renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "20");
  expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject({
    cashText: "", priorCashText: "10.00", unconfirmedCashText: "20",
  });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  if (end === "F8") vi.mocked(api.orders.checkout).mockRejectedValueOnce(new Error("offline"));
  if (end !== "timeout") key(end);
  await waitFor(() => expect(loadDraft(scope)?.cashText).toBe("20"));
  expect(loadDraft(scope)?.unconfirmedCashText).toBeUndefined();
  expect(loadDraft(scope)?.priorCashText).toBeUndefined();
  if (end === "F8") {
    await waitFor(() => expect(api.orders.checkout).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.orders.checkout).mock.calls[0][0].payments).toMatchObject([{ method: "cash", tenderedAmount: 20 }]);
  } else expect(container.querySelector(".pos-action-primary")).toBeEnabled();
});

it.each(["Enter", "timeout"] as const)("does not replace a peer's cash during scanner %s", async end => {
  restoreCash();
  renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "000003");
  const draft = loadDraft(scope)!;
  saveDraft(scope, { ...draft, commandId: "peer", previousCommandId: draft.commandId, cashText: "25.00",
    priorCashText: undefined, unconfirmedCashText: undefined }, draft.commandId);
  if (end === "Enter") expect(key(end)).toBe(false);
  else await act(async () => { await new Promise(resolve => setTimeout(resolve, 550)); });
  expect(loadDraft(scope)).toMatchObject({ commandId: "peer", cashText: "25.00" });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["1.05", "000003"])("keeps immediate reload safe for keyboard input %s", async text => {
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  renderHook(useScannerGuard);
  openTill("en");
  fireEvent.click((await screen.findByText("Item 0")).closest("button")!);
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  typeScan(field, text);
  expect(field).toHaveValue(text);
  fireEvent(window, new Event("pagehide"));
  expect(loadDraft(scope)?.cashText).toBe(text === "000003" ? "" : text);
});

it("never restores a decimal barcode prefix when writing the next character fails", async () => {
  restoreCash();
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  failCashWrite(".accepted", "12.50A");
  const key = typeScan(field, "12.50A");
  expect(field).toBeDisabled();
  expect(key("Enter")).toBe(false);
  cleanup();
  const { container } = openTill("en");
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
});

it.each(["short", "paste", "focus", "idle", "timeout", "slow", "backspace"] as const)("retries a failed manual cash entry only if no keys were lost on %s interruption", async reason => {
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  const scanner = renderHook(useScannerGuard);
  const { container } = openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  const amount = reason === "slow" ? "0" : "8";
  const key = typeScan(field, amount);
  expect(field).toBeDisabled();
  if (reason === "backspace") key("Backspace");
  if (reason === "paste") fireEvent.paste(document.body);
  if (reason === "focus") {
    const search = container.querySelector<HTMLInputElement>("[data-barcode]")!;
    React.act(() => { search.focus(); search.blur(); });
  }
  if (reason === "slow") {
    for (const digit of "00003") key(digit, 70);
  } else if (reason === "idle") {
    // A failed edit is still safe to retry after idle if no key was lost.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 120)); });
  } else if (reason !== "short") {
    for (const digit of "125") key(digit, reason === "timeout" ? 700 : 5);
  }
  key("Enter");
  const lost = reason === "slow" || reason === "timeout";
  if (lost) expect(scanner.result.current.warning?.key).toBe("pos.scan.wrongField");
  else expect(scanner.result.current.warning).toBeUndefined();
  await waitFor(() => expect(screen.getByText(dictionaries.en["common.retry"])).toBeEnabled());
  fireEvent.click(screen.getByText(dictionaries.en["common.retry"]));
  expect(loadDraft(scope)?.cashText).toBe(lost ? "10.00" : amount);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("retries the original correction when saving a wrong-field scan rollback fails", async () => {
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  renderHook(useScannerGuard);
  const { container } = openTill("ar");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.ar["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: "" } });
  const key = typeScan(field, "١٢٣٤٥٦");
  const before = localStorage.getItem(acceptedKey(scope));
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  expect(key("Enter")).toBe(false);
  expect(field).toHaveValue("");
  expect(field).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(before);
  expect(screen.getByText(dictionaries.ar["pos.keepCashOpen"])).toBeVisible();
  expect(container.querySelector(".till-amounts")).toHaveTextContent("10.00");
  expect(container.querySelector(".till-amounts")).not.toHaveTextContent(/123,?456/);
  fireEvent.click(screen.getByText(dictionaries.ar["common.retry"]));
  expect(loadDraft(scope)).toMatchObject({ cashText: "", priorCashText: "10.00" });
  expectNoCashReturn("ar");
});

it("does not roll back a replacement paste after rapid cash digits", async () => {
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  renderHook(useScannerGuard);
  openTill("en");
  const field = screen.getByLabelText<HTMLInputElement>(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const key = typeScan(field, "12345");
  fireEvent.paste(field);
  fireEvent.input(field, { target: { value: "12.50" }, inputType: "insertFromPaste" });
  expect(key("Tab")).toBe(true);
  expect(loadDraft(scope)?.cashText).toBe("12.50");
  expect(field).toHaveValue("12.50");
});

it("protects the first positive cent after a zero prefix and restores it on a new tab", async () => {
  const labels = dictionaries.ar;
  vi.spyOn(api.products, "list").mockResolvedValueOnce([products[0]]).mockResolvedValue([{ ...products[0], stockQty: 0 }]);
  openTill("ar");
  fireEvent.click((await screen.findByText("صنف 0")).closest("button")!);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  for (const value of ["٠", "٠٫", "٠٫٠"]) {
    fireEvent.change(cash, { target: { value } });
    expect(unsettledTicket(scope)).toBe(false);
  }
  fireEvent.change(cash, { target: { value: "٠٫٠١" } });
  expect(unsettledTicket(scope)).toBe(true);
  cleanup();
  sessionStorage.clear();
  const { container } = openTill("ar");
  await screen.findByText(labels["pos.returnFullCash"]);
  expect(container.querySelector(".till-amounts")).toHaveTextContent("0.01");
  expect(screen.getByText(labels["pos.clearTender"])).toBeEnabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
});

it("keeps a recorded split when clearing unusable cash during a correction", async () => {
  restoreCash();
  const payment = { method: "cash" as const, amount: 2, tenderedAmount: 2, changeAmount: 0 };
  saveDraft(scope, { ...loadDraft(scope)!, payments: [payment], cashText: "1.234" });
  vi.spyOn(api.products, "list").mockResolvedValue([{ ...products[0], stockQty: 0 }]);
  const { container } = openTill("en");
  await screen.findByText(dictionaries.en["pos.checkBeforeEdit"]);
  expectNoCashReturn("en");
  fireEvent.click(screen.getByText("No cash taken"));
  expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject({ cashText: "", payments: [payment] });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(screen.getByText(dictionaries.en["pos.otherMethods"]).closest("button")).toBeEnabled();
});

it("clears only the stray entry when recorded payments cover the balance", async () => {
  restoreCash();
  const payments = [2, 5].map(amount => ({ method: "cash" as const, amount, tenderedAmount: amount, changeAmount: 0 }));
  saveDraft(scope, { ...loadDraft(scope)!, payments, cashText: "10.001" });
  const { container } = openTill("ar");
  const clear = await screen.findByText("ما استلمت نقد");
  expectNoCashReturn("ar");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  fireEvent.click(clear);
  expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject({ cashText: "", payments });
  expect(container.querySelector(".pos-action-primary")).toBeEnabled();
  expect(screen.getByText(dictionaries.ar["pos.clearCart"]).closest("button")).toBeDisabled();
  expectNoCashReturn("ar");
});

it.each([["en", "0.00"], ["en", ""], ["ar", ""]] as const)("checks a legacy %s cash return for %j before clearing the entry", async (locale, cashText) => {
  restoreCash();
  const saved = JSON.stringify({ ...loadDraft(scope), cashText });
  localStorage.setItem(acceptedKey(scope), saved);
  const key = cashReturnKey(scope, "sale");
  const marker = JSON.stringify([deviceId(), cashText]);
  localStorage.setItem(key, marker);
  openTill(locale);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
  cleanup();
  sessionStorage.clear();
  const { container } = openTill(locale);
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).not.toHaveTextContent(/return|أعدت/i);
  expect(dialog).toHaveTextContent(locale === "ar" ? "تأكّد من النقد" : "Check the cash");
  expect(dialog).toHaveTextContent(locale === "ar" ? "لا تدفع أي مبلغ" : "Don’t pay out any cash");
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.keyDown(window, { key: "F8" });
  expect(dialog).toBeVisible();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(localStorage.getItem(key)).toBe(marker);
  fireEvent.click(within(dialog).getByText(locale === "ar" ? "ما استلمت نقد" : "No cash taken"));
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["en", "ar"] as const)("returns focus to the open %s legacy check when clearing is cancelled", async locale => {
  const labels = dictionaries[locale];
  const none = locale === "ar" ? "ما استلمت نقد" : "No cash taken";
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  openTill(locale);
  const field = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: "" } });
  const saved = localStorage.getItem(acceptedKey(scope));
  const ticket = loadDraft(scope)!;
  expect(ticket).toMatchObject({ cashText: "", priorCashText: "10.00" });
  cleanup();
  // Only an older till can leave a two-field marker on an uncertain ticket.
  const key = cashReturnKey(scope, ticket.commandId);
  const marker = JSON.stringify([deviceId(), ticket.cashText]);
  localStorage.setItem(key, marker);
  const { container } = openTill(locale);
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "8.25" } });
  dialog.getByText(none).focus();
  fireEvent.click(dialog.getByText(none));
  const cancel = dialog.getByText(labels["common.cancel"]);
  expect(cancel).toHaveFocus();
  fireEvent.click(cancel);
  expect(dialog.getByText(none)).toHaveFocus();
  expect(dialog.getByRole("textbox")).toHaveValue("8.25");
  expect(localStorage.getItem(key)).toBe(marker);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["en", "ar"] as const)("shows the discounted %s split balance beside the previous cash entry", async locale => {
  const ar = locale === "ar";
  const labels = dictionaries[locale];
  restoreCash();
  saveDraft(scope, {
    ...loadDraft(scope)!, orderDiscount: { type: "fixed", value: 1.25, reasonCode: "promotion" },
    payments: [{ method: "cash", amount: 2, tenderedAmount: 2, changeAmount: 0 }],
  });
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  const { container } = openTill(locale);
  const field = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: "0" } });
  const amounts = container.querySelector(".till-amounts")!;
  expect(amounts).toHaveTextContent("10.00");
  expect(amounts).toHaveTextContent(labels["pos.saleDue"]);
  expect(amounts).toHaveTextContent("3.75");
  expect(screen.queryByTestId("change-due")).toBeNull();
  expectNoCashReturn(locale);
  fireEvent.click(screen.getByText(ar ? "ما استلمت نقد" : "No cash taken"));
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).toHaveTextContent(labels["pos.saleDue"]);
  expect(dialog).toHaveTextContent("3.75");
  expect(dialog).toHaveTextContent("10.00");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
});

it.each(["en", "ar"] as const)("blocks %s ticket edits when an empty entry conflicts with a saved return", async locale => {
  restoreCash();
  const saved = JSON.stringify({ ...loadDraft(scope), cashText: "" });
  localStorage.setItem(acceptedKey(scope), saved);
  const key = cashReturnKey(scope, "sale");
  const marker = JSON.stringify([deviceId(), "10.00"]);
  localStorage.setItem(key, marker);
  const { container } = openTill(locale);
  const labels = dictionaries[locale];
  fireEvent.click((await screen.findByText(locale === "ar" ? "صنف 1" : "Item 1")).closest("button")!);
  fireEvent.keyDown(window, { key: "F8" });
  expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
  expect(localStorage.getItem(key)).toBe(marker);
  expect(loadDraft(scope)?.commandId).toBe("sale");
  expect(screen.getByText(labels["pos.storageFailed"])).toBeVisible();
  expect(screen.getByText(labels["pos.clearCart"]).closest("button")).toBeDisabled();
  expect(screen.getByLabelText(labels["pos.cashTender"])).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expectNoCashReturn(locale);
});

async function expectNeutralCash(container: HTMLElement, locale: "en" | "ar") {
  // The initial drawer/register checks also hide cash actions. Wait until those have settled.
  await waitFor(() => expect(container.querySelector(".pos-canvas")).toHaveAttribute("data-scan-ready", "true"));
  const labels = dictionaries[locale];
  const amounts = container.querySelector(".till-amounts");
  expect(amounts).toHaveTextContent(labels["pos.cashTender"]);
  expect(amounts).toHaveTextContent("10.00");
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect(screen.queryByText(labels["pos.clearTender"])).toBeNull();
  expect(screen.queryByText(labels["pos.returnBeforeEdit"])).toBeNull();
  expect(screen.queryByTestId("change-due")).toBeNull();
  expect(screen.getByLabelText(labels["pos.cashTender"])).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe("10.00");
}

it.each(["products", "cached products", "options", "held claim", "customer", "cached customer", "cached shift", "cached registers"])(
  "keeps counted cash neutral on reload until the till verifies %s", async dependency => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const held = dependency === "held claim";
    const attached = dependency.endsWith("customer");
    restoreCash(held, attached ? customer.id : undefined);
    if (dependency === "cached shift") {
      const current = api.cashSessions.current;
      vi.spyOn(api.cashSessions, "current").mockImplementation(() => gate.then(current));
    }
    if (dependency === "cached registers") vi.spyOn(api.staffAccess, "listRegisters").mockImplementation(() => gate.then(() => []));
    if (attached) vi.mocked(api.customerDebts.listCustomers).mockImplementationOnce(async () => {
      await gate;
      return [customer];
    });
    const product = dependency === "options" ? { ...products[0], modifierGroupIds: ["extras"] } : products[0];
    vi.spyOn(api.products, "list").mockImplementation(async () => {
      if (dependency === "products" || dependency === "cached products") await gate;
      return [product];
    });
    vi.spyOn(api.modifiers, "list").mockImplementation(async () => {
      await gate;
      return [{ id: "extras", storeId: "shop", name: "Extras", required: false, selectionType: "multiple", options: [] }];
    });
    if (held) vi.mocked(api.heldOrders.getById, { partial: true }).mockImplementationOnce(async () => {
      await gate;
      return { claim: { id: "claim", operator: "owner", claimedAt: "2026-12-28" } };
    });
    const { container } = openTill("en", client => {
      if (dependency === "cached products") client.setQueryData(["products", "pos", "shop"], [{ ...product, stockQty: 0 }]);
      if (dependency === "cached customer") client.setQueryData(["customers", "ticket", "shop", customer.id], null);
      if (dependency === "cached shift") client.setQueryData(["session", "current"], { id: "shift" });
      if (dependency === "cached registers") client.setQueryData(["registers"], []);
    });
    await expectNeutralCash(container, "en");
    release();
    expect(await screen.findByTestId("change-due")).toHaveTextContent("3.00");
    expect(container.querySelector(".pos-action-primary")).toBeEnabled();
  },
);

it("does not offer to return counted cash just because the till is offline", async () => {
  restoreCash();
  vi.spyOn(network, "useNetworkStatus").mockReturnValue({ status: "offline", retry: vi.fn() });
  const { container } = openTill("en");
  await expectNeutralCash(container, "en");
});

it("keeps cash neutral after a catalogue error and returns the full tender only after retry confirms sold-out stock", async () => {
  restoreCash();
  vi.spyOn(api.products, "list").mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce([{ ...products[0], stockQty: 0 }]);
  const { container } = openTill("ar");
  const retry = await screen.findByText(dictionaries.ar["common.retry"]);
  await expectNeutralCash(container, "ar");
  fireEvent.click(retry);
  expect(await screen.findByText(dictionaries.ar["pos.returnFullCash"])).toBeVisible();
  expect(container.querySelector(".till-amounts")).toHaveTextContent("10.00");
  expect(screen.getByText(dictionaries.ar["pos.clearTender"])).toBeEnabled();
  expect(screen.queryByTestId("change-due")).toBeNull();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
});

it("waits for a successful customer lookup after an error before offering a cash return", async () => {
  restoreCash(false, customer.id);
  vi.mocked(api.customerDebts.listCustomers).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce([]);
  const { container, payment } = openTill("ar");
  const retry = await screen.findByText(dictionaries.ar["common.retry"]);
  await expectNeutralCash(container, "ar");
  fireEvent.click(retry);
  expect(await payment().findByText(dictionaries.ar["pos.clearTender"])).toBeEnabled();
  expect(container.querySelector(".till-amounts")).toHaveTextContent(dictionaries.ar["pos.returnFullCash"]);
  expect(screen.queryByTestId("change-due")).toBeNull();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
});

it("withholds handback instructions if the decision cannot be saved", async () => {
  restoreCash(false, customer.id);
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockResolvedValue([customer]);
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.includes(".cash-return.")) throw new Error("full");
    write.call(this, key, value);
  });
  const { container, client } = openTill("en");
  await screen.findByText(dictionaries.en["pos.storageFailed"]);
  await expectNeutralCash(container, "en");
  void client.invalidateQueries({ queryKey: ["customers", "ticket"] });
  await screen.findByText(customer.name);
  await expectNeutralCash(container, "en");
  fireEvent.keyDown(window, { key: "F8" });
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("rechecks a peer’s cash return before the storage event reaches the till", async () => {
  restoreCash(false, customer.id);
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockResolvedValue([customer]);
  openTill("en");
  await screen.findByText(dictionaries.en["pos.returnFullCash"]);
  cleanup();
  const key = Object.keys(localStorage).find(name => name.includes(".cash-return."))!;
  const marker = localStorage.getItem(key)!;
  localStorage.removeItem(key);
  const { container } = openTill("en");
  const complete = container.querySelector(".pos-action-primary")!;
  await waitFor(() => expect(complete).toBeEnabled());
  localStorage.setItem(key, marker);
  fireEvent.keyDown(window, { key: "F8" });
  fireEvent.click(complete);
  for (const value of ["12", "0", "12.345"]) {
    fireEvent.change(screen.getByLabelText(dictionaries.en["pos.cashTender"]), { target: { value } });
  }
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  expect(api.orders.checkout).not.toHaveBeenCalled();
  fireEvent(window, new StorageEvent("storage", { key, newValue: marker }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("10.00");
  expect(complete).toBeDisabled();
});

it.each(["same ticket", "other device", "other ticket"])("saves the decision before showing the full amount and checks identity on reload (%s)", async scenario => {
  restoreCash(false, customer.id);
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockResolvedValue([customer]);
  const initial = openTill("en");
  await initial.payment().findByText(dictionaries.en["pos.returnFullCash"]);
  expect(screen.getByLabelText(dictionaries.en["common.note"])).toBeDisabled();
  cleanup();
  if (scenario === "other device") localStorage.setItem("pos.v2.device", "replacement");
  if (scenario === "other ticket") {
    const original = loadDraft(scope)!;
    saveDraft(scope, { ...original, previousCommandId: original.commandId, commandId: "other" });
  }
  const { container } = openTill("en");
  await screen.findByText(customer.name);
  const complete = container.querySelector(".pos-action-primary")!;
  if (scenario === "other ticket") {
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(complete).toBeEnabled();
  } else if (scenario === "other device") {
    expect(screen.getByText(dictionaries.en["pos.storageFailed"])).toBeVisible();
    await expectNeutralCash(container, "en");
  } else {
    expect(complete).toBeDisabled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("10.00");
  }
});

it.each(["en", "ar"] as const)("requires an explicit decision in %s after reload even when the customer is now valid", async locale => {
  const labels = dictionaries[locale];
  restoreCash(false, customer.id);
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockResolvedValue([customer]);
  const initial = openTill(locale);
  fireEvent.click(await initial.payment().findByText(labels["pos.clearTender"]));
  await screen.findByRole("alertdialog");
  cleanup();
  sessionStorage.clear();
  const { container } = openTill(locale);
  await screen.findByText(customer.name);
  const complete = container.querySelector(".pos-action-primary")!;
  expect(complete).toBeDisabled();
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).toHaveTextContent("10.00");
  expect(dialog).not.toHaveTextContent(labels["pos.cashInHand"]);
  fireEvent.keyDown(dialog, { key: "Escape" });
  fireEvent.keyDown(window, { key: "F8" });
  fireEvent.click(complete);
  expect(dialog).toBeVisible();
  expect(screen.queryByTestId("change-due")).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  const kept = locale === "en";
  const decision = within(dialog).getByRole("button", { name: kept ? /I still have the cash/ : labels["pos.returnedTender"] });
  await waitFor(() => expect(decision).toBeEnabled());
  if (kept) {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("blocked"); });
    fireEvent.click(decision);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(labels["pos.storageFailed"]);
    expect(complete).toBeDisabled();
  }
  fireEvent.click(decision);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(loadDraft(scope)?.cashText).toBe(kept ? "10.00" : "");
  cleanup();
  const next = openTill(locale);
  await screen.findByText(customer.name);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await waitFor(() => expect(next.container.querySelector(".pos-action-primary")).toHaveProperty("disabled", !kept));
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

function blockHandbackReads(blocked: "marker" | "accepted" | "both" = "marker") {
  const get = Storage.prototype.getItem;
  return vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    if ((blocked !== "accepted" && key.includes(".cash-return.")) || (blocked !== "marker" && key.endsWith(".accepted"))) {
      throw new Error("blocked");
    }
    return get.call(this, key);
  });
}

it.each(["ar", "en"] as const)("rechecks %s card storage inside the locked dialog without recording or repeating approval", async locale => {
  cardEnabled = true;
  const labels = dictionaries[locale];
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  openTill(locale);
  fireEvent.click((await screen.findByText(locale === "ar" ? "صنف 0" : "Item 0")).closest("button")!);
  fireEvent.click(screen.getByText(labels["pos.otherMethods"]));
  const modal = await screen.findByRole("dialog");
  const dialog = within(modal);
  const reference = await dialog.findByLabelText(labels["pos.terminalRef"]);
  fireEvent.change(reference, { target: { value: "CARD-007" } });
  const approved = dialog.getByRole("checkbox");
  fireEvent.click(approved);
  const record = dialog.getByRole("button", { name: new RegExp(labels["pos.applyPart"]) });
  expect(record).toBeEnabled();
  const journal = localStorage.getItem(acceptedKey(scope));
  const payment = { method: "card", amount: 7, terminalConfirmed: true, terminalReference: "CARD-007" };
  expect(readDraft(journal)?.payments).toEqual([payment]);
  const blocked = blockHandbackReads("accepted");
  fireEvent(window, new Event("pos:payment-access"));
  fireEvent.keyDown(modal, { key: "Escape" });
  expect(modal).toBeVisible();
  expect(record).toBeDisabled();
  expect(approved).toBeChecked();
  expect(approved).toBeDisabled();
  expect(reference).toHaveValue("CARD-007");
  expect(dialog.getByRole("status")).toHaveTextContent(locale === "ar" ? "لا تمرّر البطاقة" : "Do not run the card again");
  const retry = dialog.getByRole("button", { name: labels["common.retry"] });
  const write = vi.spyOn(Storage.prototype, "setItem");
  const remove = vi.spyOn(Storage.prototype, "removeItem");
  fireEvent.click(retry);
  fireEvent.keyDown(retry, { key: "F8" });
  expect(record).toBeDisabled();
  expect(retry).toBeEnabled();
  expect(write).not.toHaveBeenCalled();
  blocked.mockRestore();
  if (locale === "ar") {
    localStorage.setItem(terminalKey(scope), "peer");
    write.mockClear();
    fireEvent.click(retry);
    expect(record).toBeDisabled();
    expect(localStorage.getItem(terminalKey(scope))).toBe("peer");
    expect(write).not.toHaveBeenCalled();
    localStorage.setItem(terminalKey(scope), tenderTab);
    write.mockClear();
    fireEvent(window, new Event("storage"));
  } else fireEvent.click(retry);
  expect(record).toBeEnabled();
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  expect(localStorage.getItem(terminalKey(scope))).toBe(tenderTab);
  expect(reference).toHaveValue("CARD-007");
  expect(approved).toBeChecked();
  fireEvent.click(record);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(loadDraft(scope)?.payments).toEqual([payment]);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("offers a storage recheck without a prior decision and respects a peer claim on recovery", async () => {
  restoreCash();
  const labels = dictionaries.en;
  const { container } = openTill("en");
  const complete = container.querySelector(".pos-action-primary")!;
  await waitFor(() => expect(complete).toBeEnabled());
  const blocked = blockHandbackReads();
  fireEvent(window, new Event("pos:payment-access"));
  expect(complete).toBeDisabled();
  const retry = screen.getByText(labels["common.retry"]);
  fireEvent.click(retry);
  expect(complete).toBeDisabled();
  expect(retry).toBeEnabled();
  blocked.mockRestore();
  const key = cashReturnKey(scope, "sale");
  const marker = JSON.stringify([deviceId(), "10.00", "peer"]);
  localStorage.setItem(key, marker);
  fireEvent.click(retry);
  await screen.findByRole("alertdialog");
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect(complete).toBeDisabled();
  expect(localStorage.getItem(key)).toBe(marker);
  expect(loadDraft(scope)?.cashText).toBe("10.00");
});

it("keeps the returned decision reachable after failed admission and failed customer verification", async () => {
  restoreCash(false, customer.id);
  const labels = dictionaries.en;
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline"));
  const { container, client } = openTill("en");
  fireEvent.click(await screen.findByText(labels["pos.clearTender"]));
  const dialog = within(await screen.findByRole("alertdialog"));
  const returned = dialog.getByText(labels["pos.returnedTender"]);
  vi.spyOn(indexedDB, "open").mockImplementationOnce(() => { throw new Error("blocked"); });
  fireEvent.click(returned);
  expect(await dialog.findByRole("alert")).toHaveTextContent(labels["pos.keepCashOpen"]);
  void client.invalidateQueries({ queryKey: ["customers", "ticket"] });
  await within(container).findByText(labels["common.retry"]);
  expect(dialog.getByText("I still have the cash")).toBeDisabled();
  expect(returned).toBeEnabled();
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  fireEvent.click(returned);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["marker", "both"] as const)("keeps a confirmed amount retry reachable through persistent marker read errors (%s)", async journal => {
  restoreCash();
  const labels = dictionaries.en;
  vi.spyOn(api.products, "list").mockResolvedValueOnce([products[0]]).mockResolvedValue([{ ...products[0], stockQty: 0 }]);
  const { client, container } = openTill("en");
  const field = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  fireEvent.change(field, { target: { value: "10.009" } });
  void client.invalidateQueries({ queryKey: ["products", "pos"] });
  fireEvent.click(await screen.findByText("Correct amount"));
  const dialog = within(screen.getByRole("alertdialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "10.00" } });
  const blocked = blockHandbackReads(journal);
  fireEvent.click(dialog.getByText("Confirm amount"));
  const retry = dialog.getByText(labels["common.retry"]);
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  expect(dialog.getByRole("textbox")).toHaveValue("10.00");
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  blocked.mockRestore();
  expect(loadDraft(scope)).toMatchObject({ cashText: "10.009", priorCashText: "10.00" });
  fireEvent.click(retry);
  if (journal === "both") {
    expect(loadDraft(scope)?.cashText).toBe("10.009");
    expect(dialog.getByRole("textbox")).toHaveValue("10.00");
    expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
    fireEvent.click(retry);
  }
  expect(await screen.findByText(labels["pos.returnFullCash"])).toBeVisible();
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("keeps an Arabic return retry reachable through persistent marker read errors", async () => {
  restoreCash(false, customer.id);
  const labels = dictionaries.ar;
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]);
  openTill("ar");
  fireEvent.click(await screen.findByText(labels["pos.clearTender"]));
  const dialog = within(await screen.findByRole("alertdialog"));
  const blocked = blockHandbackReads();
  const returned = dialog.getByText(labels["pos.returnedTender"]);
  fireEvent.click(returned);
  expect(returned).toBeDisabled();
  expect(await dialog.findByRole("alert")).toHaveTextContent(labels["pos.keepCashOpen"]);
  await waitFor(() => expect(returned).toBeEnabled());
  expect(dialog.getByText("النقد لسه معي")).toBeDisabled();
  fireEvent.click(returned);
  await waitFor(() => expect(returned).toBeEnabled());
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  blocked.mockRestore();
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  fireEvent.click(returned);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["accepted", "both"] as const)("rechecks %s journals in the Arabic return dialog without applying a decision", async blockedKey => {
  restoreCash(false, customer.id);
  const labels = dictionaries.ar;
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]);
  const { container } = openTill("ar");
  fireEvent.click(await screen.findByText(labels["pos.clearTender"]));
  const dialog = within(await screen.findByRole("alertdialog"));
  const marker = cashReturnKey(scope, "sale");
  const original = localStorage.getItem(marker);
  const blocked = blockHandbackReads(blockedKey);
  fireEvent.click(dialog.getByText(labels["pos.returnedTender"]));
  const retry = await dialog.findByText(labels["common.retry"]);
  const returned = dialog.getByText(labels["pos.returnedTender"]);
  const held = dialog.getByText("النقد لسه معي");
  expect(screen.queryByText(labels["pos.finishOtherTab"])).toBeNull();
  expect(returned).toBeDisabled();
  expect(held).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  fireEvent.click(retry);
  expect(retry).toBeEnabled();
  expect(returned).toBeDisabled();
  expect(held).toBeDisabled();
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  blocked.mockRestore();
  fireEvent.click(retry);
  await waitFor(() => expect(returned).toBeEnabled());
  expect(held).toBeDisabled();
  expect(localStorage.getItem(marker)).toBe(original);
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  fireEvent.click(returned);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(localStorage.getItem(marker)).toBeNull();
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["peer claim", "missing device"])("keeps a read-only recheck safe after both journals were unreadable (%s)", async change => {
  restoreCash(false, customer.id);
  const labels = dictionaries.en;
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]);
  openTill("en");
  fireEvent.click(await screen.findByText(labels["pos.clearTender"]));
  const dialog = within(await screen.findByRole("alertdialog"));
  const blocked = blockHandbackReads("both");
  fireEvent.click(dialog.getByText(labels["pos.returnedTender"]));
  const retry = await dialog.findByText(labels["common.retry"]);
  blocked.mockRestore();
  const key = cashReturnKey(scope, "sale");
  const device = deviceId();
  if (change === "peer claim") localStorage.setItem(key, JSON.stringify([device, "10.00", "peer"]));
  else localStorage.removeItem("pos.v2.device");
  const before = { ...localStorage };
  fireEvent.click(retry);
  if (change === "peer claim") await screen.findByText(labels["pos.reload"]);
  else await screen.findByText(labels["pos.storageFailed"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect({ ...localStorage }).toEqual(before);
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  if (change === "missing device") {
    localStorage.setItem("pos.v2.device", device);
    fireEvent.click(screen.getByText(labels["common.retry"]));
    const recovered = within(await screen.findByRole("alertdialog"));
    await waitFor(() => expect(recovered.getByText(labels["pos.returnedTender"])).toBeEnabled());
    expect(recovered.getByText("I still have the cash")).toBeDisabled();
    expect(localStorage.getItem(key)).toBe(before[key]);
    expect(loadDraft(scope)?.cashText).toBe("10.00");
  }
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("retains an ordinary cash entry through a failed handback marker read", async () => {
  restoreCash();
  const labels = dictionaries.en;
  const { container } = openTill("en");
  const field = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(field).toBeEnabled());
  const get = Storage.prototype.getItem;
  const failure = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    if (key === cashReturnKey(scope, "sale")) {
      failure.mockRestore();
      throw new Error("blocked");
    }
    return get.call(this, key);
  });
  fireEvent.change(field, { target: { value: "۱۰٫۰۰۹" } });
  expect(field).toHaveValue("10.009");
  expect(field).toBeDisabled();
  expect(screen.getByText(labels["pos.keepCashOpen"])).toBeVisible();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  fireEvent.click(screen.getByText(labels["common.retry"]));
  expect(loadDraft(scope)).toMatchObject({ priorCashText: "10.00", cashText: "10.009" });
  expectNoCashReturn("en");
});

it.each(["en", "ar"] as const)("rechecks %s ownership and keeps only the returned decision after failed admission", async locale => {
  restoreCash();
  const labels = dictionaries[locale];
  const key = cashReturnKey(scope, "sale");
  localStorage.setItem(key, JSON.stringify([deviceId(), "10.00", "closed-owner"]));
  vi.spyOn(indexedDB, "deleteDatabase").mockImplementationOnce(() => { throw new Error("blocked"); });
  const { container } = openTill(locale);
  const dialog = within(await screen.findByRole("alertdialog"));
  const held = dialog.getByText(locale === "ar" ? "النقد لسه معي" : "I still have the cash");
  const returned = dialog.getByText(labels["pos.returnedTender"]);
  expect(held).toBeDisabled();
  expect(returned).toBeDisabled();
  fireEvent.click(dialog.getByText(labels["common.retry"]));
  await waitFor(() => expect(returned).toBeEnabled());
  await waitFor(() => expect(held).toBeEnabled());
  expect(dialog.queryByRole("alert")).toBeNull();
  vi.spyOn(indexedDB, "open").mockImplementationOnce(() => { throw new Error("blocked"); });
  fireEvent.click(returned);
  expect(await dialog.findByRole("alert")).toHaveTextContent(labels["pos.keepCashOpen"]);
  expect(held).toBeDisabled();
  expect(returned).toBeEnabled();
  fireEvent.click(held);
  fireEvent.keyDown(window, { key: "F8" });
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expect(loadDraft(scope)?.cashText).toBe("10.00");
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  fireEvent.click(returned);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(localStorage.getItem(key)).toBeNull();
  expect(loadDraft(scope)?.cashText).toBe("");
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it.each(["confirm", "retry save", "cash still held"])("keeps a cash return open across customer revalidation until explicit %s", async action => {
  restoreCash(false, customer.id);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(api.customerDebts.listCustomers).mockResolvedValueOnce([]).mockImplementationOnce(async () => {
    await gate;
    return [customer];
  });
  const { container, client } = openTill("en");
  const complete = container.querySelector(".pos-action-primary")!;
  fireEvent.click(await screen.findByText(dictionaries.en["pos.clearTender"]));
  const dialog = await screen.findByRole("alertdialog");
  void client.invalidateQueries({ queryKey: ["customers", "ticket"] });
  await screen.findByText(dictionaries.en["common.loading"]);
  expect(dialog).toBeVisible();
  release();
  await screen.findByText(customer.name);
  expect(dialog).toBeVisible();
  expect(dialog).toHaveTextContent("10.00");
  expect(screen.queryByTestId("change-due")).toBeNull();
  expect(complete).toBeDisabled();
  fireEvent.keyDown(window, { key: "F8" });
  fireEvent.click(complete);
  expect(api.orders.checkout).not.toHaveBeenCalled();
  expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe("10.00");
  const decision = within(dialog).getByText(action === "cash still held" ? "I still have the cash" : dictionaries.en["pos.returnedTender"]);
  if (action === "retry save") {
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
    fireEvent.click(decision);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(dictionaries.en["pos.storageFailed"]);
    expect(dialog).toHaveTextContent(dictionaries.en["pos.keepCashOpen"]);
    expect(loadDraft(scope)?.cashText).toBe("10.00");
    expect(complete).toBeDisabled();
  }
  fireEvent.click(decision);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  if (action !== "cash still held") {
    expect(localStorage.getItem(acceptedKey(scope))).toBeNull();
    expect(loadDraft(scope)?.cashText).toBe("");
    expect(complete).toBeDisabled();
  } else {
    expect(loadDraft(scope)?.cashText).toBe("10.00");
    expect(screen.getByTestId("change-due")).toHaveTextContent("3.00");
    expect(complete).toBeEnabled();
  }
});

it.each(["en", "ar"] as const)("clears %s product search and restores scanner focus without changing the ticket", async locale => {
  const labels = dictionaries[locale];
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  openTill(locale);
  fireEvent.click((await screen.findByText(locale === "ar" ? "صنف 0" : "Item 0")).closest("button")!);
  const search = screen.getByLabelText(labels["pos.searchPlaceholder"]);
  fireEvent.change(search, { target: { value: "0007" } });
  fireEvent.click(screen.getByLabelText(locale === "ar" ? "مسح البحث" : "Clear search"));
  expect(search).toHaveFocus();
  expect(search).toHaveValue("");
  expect(loadDraft(scope)?.lines).toMatchObject([{ quantity: 1 }]);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("updates ticket quantities and recent order without rebuilding the visible catalog on each pick", async () => {
  const page = vi.spyOn(products, "slice");
  const { container } = openTill("en");
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
  fireEvent.click(screen.getByText("Show more", { selector: "button" }));
  expect(page).toHaveBeenCalledWith(0, 48);
  page.mockClear();

  const first = grid.querySelector("button")!;
  first.focus();
  fireEvent.click(first);
  fireEvent.click(first);
  expect(first).toHaveFocus();
  expect(first.querySelector(".till-quantity")).toHaveTextContent("2");
  fireEvent.click(grid.children[1].querySelector("button")!);
  expect(page).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(dictionaries.en["pos.recent"]));
  expect(grid.childElementCount).toBe(2);
  expect(grid.firstElementChild).toHaveTextContent("Item 1");
  fireEvent.click(first);
  expect(grid.firstElementChild).toContainElement(first);
  expect(first.querySelector(".till-quantity")).toHaveTextContent("3");
});

it("renders only new or changed Arabic tiles and keeps all 192 idle during cash entry", async () => {
  const saved = () => readDraft(localStorage.getItem(acceptedKey(scope)));
  const tiles = vi.spyOn(catalog, "catalogImage"); // Once per tile, including tiles without images.
  const money = vi.spyOn(i18n, "formatMoney");
  const tilePrices = (price = 1234) => money.mock.calls.filter(([amount]) => amount === price).length;
  const resetWork = () => {
    tiles.mockClear();
    money.mockClear();
  };
  const { container, client } = openTill("ar");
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
  expect(grid.childElementCount).toBe(96);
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
  expect(ticket.getByText(dictionaries.ar["pos.saleDue"])).toBeVisible();
  expect(ticket.queryByTestId("change-due")).toBeNull();
  for (const [value, stored, label, balance] of [
    ["١", "1", "pos.stillDue", 6],
    ["١٠", "10", "pos.changeBack", 3],
    ["١٠٠", "100", "pos.changeBack", 93],
  ] as const) {
    resetWork();
    expect(cash).toBeEnabled();
    fireEvent.change(cash, { target: { value } });
    expect(tiles).not.toHaveBeenCalled();
    expect(tilePrices()).toBe(0);
    expect(saved()?.cashText).toBe(stored);
    const changeDue = ticket.getByTestId("change-due");
    expect(changeDue).toBeVisible();
    expect(ticket.getByText(dictionaries.ar[label])).toBeVisible();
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

it.each(["en", "ar"] as const)("refuses a third %s keypad decimal and explains how to edit", async locale => {
  const labels = dictionaries[locale];
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  openTill(locale);
  const trigger = screen.getByLabelText(labels["pos.keypad.open"]);
  await waitFor(() => expect(trigger).toBeEnabled());
  const accepted = localStorage.getItem(acceptedKey(scope));
  fireEvent.click(trigger);
  const keypad = within(screen.getByRole("dialog"));
  fireEvent.click(keypad.getByLabelText("9"));
  expect(keypad.getByText("10.00", { selector: "output" })).toBeVisible();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
  expect(keypad.getByRole("alert")).toHaveTextContent(locale === "ar" ? "منزلتين" : "2 decimals");
  expect(keypad.getByRole("alert")).toHaveTextContent(labels["pos.keypad.backspace"]);
  fireEvent.click(keypad.getByLabelText(labels["pos.keypad.backspace"]));
  expect(keypad.queryByRole("alert")).toBeNull();
  fireEvent.click(keypad.getByLabelText("9"));
  expect(loadDraft(scope)?.cashText).toBe("10.09");
});

it.each(["en", "ar"] as const)("retries only the failed %s entry over an uncertain amount", async locale => {
  const ar = locale === "ar";
  const labels = dictionaries[locale];
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  const { container } = openTill(locale);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled());
  fireEvent.change(cash, { target: { value: "" } });
  const journal = localStorage.getItem(acceptedKey(scope));
  if (ar) fireEvent.click(screen.getByLabelText(labels["pos.keypad.open"]));
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  if (ar) fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("9"));
  else fireEvent.change(cash, { target: { value: "12.50" } });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(cash).toBeDisabled();
  expect(cash).toHaveValue(ar ? "9.00" : "12.50");
  expect(screen.getByText(labels["pos.keepCashOpen"])).toBeVisible();
  expect(screen.queryByText(ar ? "صحّح المبلغ" : "Correct amount")).toBeNull();
  expect(screen.queryByText(ar ? "ما استلمت نقد" : "No cash taken")).toBeNull();
  expect(container.querySelector(".till-notes")).toBeNull();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expectNoCashReturn(locale);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  fireEvent.click(screen.getByText(labels["common.retry"]));
  expect(loadDraft(scope)?.cashText).toBe(ar ? "9" : "12.50");
  expect(loadDraft(scope)?.priorCashText).toBeUndefined();
  expect(screen.getByTestId("change-due")).toHaveTextContent(ar ? "2.00" : "5.50");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["en", "ar"] as const)("checks before discarding a prior %s tender with the main field editable", async locale => {
  const ar = locale === "ar";
  const labels = dictionaries[locale];
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  const { container } = openTill(locale);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled());
  fireEvent.change(cash, { target: { value: "0" } });
  const journal = localStorage.getItem(acceptedKey(scope));
  expect(cash).toBeEnabled();
  expect(screen.queryByText(ar ? "صحّح المبلغ" : "Correct amount")).toBeNull();
  const none = screen.getByText(ar ? "ما استلمت نقد" : "No cash taken");
  fireEvent.click(none);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  const dialog = screen.getByRole("alertdialog");
  expect(dialog).toHaveTextContent("10.00");
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  expect(within(dialog).getByText(labels["common.cancel"])).toHaveFocus();
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(none).toHaveFocus());
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expectNoCashReturn(locale);
  fireEvent.click(none);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByText(ar ? "أكّد عدم استلام نقد" : "Confirm no cash"));
  expect(unsettledTicket(scope)).toBe(false);
});

it.each([["en", "10.009", "10.009"], ["ar", "١٠٫٠٠٩", "10.009"], ["ar", "۱۰٫۰۰۹", "10.009"],
  ["en", ".", "."], ["ar", "٠", "0"], ["en", "0.00", "0.00"], ["en", "", ""]] as const)(
  "protects 10.00 after %s edit %j across tab closure and price correction", async (locale, text, normalized) => {
    const labels = dictionaries[locale];
    restoreCash();
    vi.spyOn(api.products, "list").mockResolvedValueOnce([products[0]]).mockResolvedValue([{ ...products[0], price: 8 }]);
    const { container } = openTill(locale);
    const cash = screen.getByLabelText(labels["pos.cashTender"]);
    await waitFor(() => expect(cash).toBeEnabled());
    fireEvent.change(cash, { target: { value: text } });
    expect(cash).toHaveValue(normalized);
    expect(unsettledTicket(scope)).toBe(true);
    expectNoCashReturn(locale);
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    expect(screen.getByText(labels["pos.clearCart"]).closest("button")).toBeDisabled();
    expect(screen.getByText(labels["pos.otherMethods"]).closest("button")).toBeDisabled();
    cleanup();
    sessionStorage.clear();
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))).toMatchObject({ cashText: normalized, priorCashText: "10.00" });
    expect(unsettledTicket(scope)).toBe(true);
    openTill(locale);
    await screen.findByText(labels["pos.changedPrice"]);
    expect(screen.getByLabelText(labels["pos.cashTender"])).toHaveValue(normalized);
    fireEvent.keyDown(window, { key: "F8" });
    expectNoCashReturn(locale);
    fireEvent.click(screen.getByText(locale === "ar" ? "ما استلمت نقد" : "No cash taken"));
    expect(unsettledTicket(scope)).toBe(true);
    fireEvent.click(within(screen.getByRole("alertdialog")).getByText(locale === "ar" ? "أكّد عدم استلام نقد" : "Confirm no cash"));
    expect(loadDraft(scope)?.cashText).toBe("");
    expect(unsettledTicket(scope)).toBe(false);
    expect(screen.getByText(labels["pos.usePrices"])).toBeEnabled();
    expectNoCashReturn(locale);
  },
);

it.each(["en", "ar"] as const)("only offers the confirmed %s correction when cash was disabled, including after a failed save", async locale => {
  const ar = locale === "ar";
  const labels = dictionaries[locale];
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  openTill(locale);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled());
  fireEvent.change(cash, { target: { value: "10.009" } });
  const saved = localStorage.getItem(acceptedKey(scope));
  cleanup();
  cashEnabled = false;
  const correct = ar ? "صحّح المبلغ" : "Correct amount";
  const { container } = openTill(locale);
  fireEvent.click(await screen.findByText(correct));
  const dialog = within(screen.getByRole("alertdialog"));
  const amount = dialog.getByRole("textbox");
  const confirm = dialog.getByText(ar ? "أكّد المبلغ" : "Confirm amount");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("10.00");
  expect(screen.getByRole("alertdialog")).toHaveTextContent("7.00");
  expect(amount).toHaveValue("");
  const trigger = dialog.getByLabelText(labels["pos.keypad.open"]);
  fireEvent.click(trigger);
  const keypad = screen.getByRole("dialog");
  fireEvent.click(within(keypad).getByLabelText("0"));
  fireEvent.keyDown(keypad, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(amount).toHaveValue("0");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(amount).toHaveAccessibleDescription(ar ? /ما استلمت نقد/ : /No cash taken/);
  expect(confirm).toBeDisabled();
  for (const value of ["", ".", "0", "10.009", "1", ar ? "۱۲٫۰۰" : "12.00"]) {
    fireEvent.change(amount, { target: { value } });
    if (["1", "12.00", "۱۲٫۰۰"].includes(value)) expect(confirm).toBeEnabled();
    else expect(confirm).toBeDisabled();
    fireEvent.keyDown(window, { key: "F8" });
    expect(container.querySelector(".pos-action-primary")).toBeDisabled();
    expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
    expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
    expect(api.orders.checkout).not.toHaveBeenCalled();
  }
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  fireEvent.click(confirm);
  expect(dialog.getByRole("alert")).toHaveTextContent(labels["pos.storageFailed"]);
  expect(dialog.getByRole("textbox")).toHaveValue("12.00");
  expect(dialog.getByRole("textbox")).toHaveAttribute("readonly");
  expect(localStorage.getItem(acceptedKey(scope))).toBe(saved);
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByText(labels["common.retry"]));
  await screen.findByText(labels["pos.returnFullCash"]);
  expect(container.querySelector(".till-amounts")).toHaveTextContent("12.00");
  expect(loadDraft(scope)?.priorCashText).toBeUndefined();
  fireEvent.click(screen.getByText(labels["pos.clearTender"]));
  fireEvent.click(screen.getByText(labels["pos.returnedTender"]));
  await waitFor(() => expect(loadDraft(scope)?.cashText).toBe(""));
  expect(unsettledTicket(scope)).toBe(false);
  expect(api.orders.checkout).not.toHaveBeenCalled();
});

it("keeps a failed paste visible and retries against the last saved tender without a payout", async () => {
  restoreCash();
  vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
  const { container } = openTill("en");
  const labels = dictionaries.en;
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled());
  const journal = localStorage.getItem(acceptedKey(scope));
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("full"); });
  fireEvent.change(cash, { target: { value: "۱۰٫۰۰۹" } });
  expect(cash).toHaveValue("10.009");
  expect(screen.getByText(labels["pos.storageFailed"])).toBeVisible();
  expect(screen.getByText(labels["pos.keepCashOpen"])).toBeVisible();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  expectNoCashReturn("en");
  fireEvent.click(screen.getByText(labels["common.retry"]));
  expect(screen.queryByText(labels["pos.storageFailed"])).toBeNull();
  expect(loadDraft(scope)).toMatchObject({ cashText: "10.009", priorCashText: "10.00" });
  expectNoCashReturn("en");
  fireEvent.change(cash, { target: { value: "10.00" } });
  expect(screen.getByTestId("change-due")).toHaveTextContent("3.00");
  expect(container.querySelector(".pos-action-primary")).toBeEnabled();
});

it.each([
  ["en", false, "10.00", "10.00"], ["ar", true, "۱۲٫۰۰", "12.00"],
  ["en", false, "10", "10"], ["ar", true, "۱۲٫۰", "12.0"],
  ["ar", false, "", ""], ["en", true, "", ""],
] as const)("retains a failed %s stock correction in this tab (prior tender %s, decision %j)", async (locale, prior, decision, raw) => {
  const labels = dictionaries[locale];
  const ar = locale === "ar";
  const none = ar ? "ما استلمت نقد" : "No cash taken";
  vi.spyOn(api.products, "list").mockResolvedValueOnce([products[0]]).mockResolvedValue([{ ...products[0], stockQty: 0 }]);
  const { container, client } = openTill(locale);
  fireEvent.click((await screen.findByText(ar ? "صنف 0" : "Item 0")).closest("button")!);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  if (prior) fireEvent.change(cash, { target: { value: "10.00" } });
  fireEvent.change(cash, { target: { value: "10.009" } });
  void client.invalidateQueries({ queryKey: ["products", "pos"] });
  await screen.findByText(labels["pos.changedPrice"]);
  const original = loadDraft(scope);
  const journal = localStorage.getItem(acceptedKey(scope));
  const remove = within(screen.getByTestId("ticket-lines")).getByLabelText(new RegExp(labels["common.delete"]));
  const clear = screen.getByText(labels["pos.clearCart"]).closest("button")!;
  const other = screen.getByText(labels["pos.otherMethods"]).closest("button")!;
  if (decision) {
    fireEvent.click(screen.getByText(ar ? "صحّح المبلغ" : "Correct amount"));
    fireEvent.change(within(screen.getByRole("alertdialog")).getByRole("textbox"), { target: { value: decision } });
  }
  const write = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.endsWith(decision ? ".accepted" : ".draft")) throw new Error("full");
    write.call(this, key, value);
  });
  fireEvent.click(screen.getByText(decision ? (ar ? "أكّد المبلغ" : "Confirm amount") : none));
  if (prior && !decision) fireEvent.click(within(screen.getByRole("alertdialog")).getByText(ar ? "أكّد عدم استلام نقد" : "Confirm no cash"));
  expect.soft(remove).toBeDisabled();
  expect.soft(clear).toBeDisabled();
  const retry = screen.getByRole("alertdialog");
  const actual = prior ? "12.00" : "10.00";
  if (decision) expect(within(retry).getByRole("textbox")).toHaveValue(actual);
  else expect(retry).toHaveTextContent(none);
  expect(retry).toHaveTextContent(labels["pos.storageFailed"]);
  fireEvent.keyDown(retry, { key: "Escape" });
  fireEvent.keyDown(window, { key: "F8" });
  fireEvent.click(remove);
  fireEvent.click(clear);
  expect(other).toBeDisabled();
  expect(container.querySelector(".pos-action-primary")).toBeDisabled();
  fireEvent.click(within(retry).getByText(labels["common.retry"]));
  expect(retry).toBeVisible();
  expect(loadDraft(scope)).toEqual(original);
  expect(localStorage.getItem(acceptedKey(scope))).toBe(journal);
  expect(Object.keys(localStorage).some(key => key.includes(".cash-return."))).toBe(false);
  expect(screen.queryByText(labels["pos.returnFullCash"])).toBeNull();
  expect(screen.queryByText(labels["pos.returnBeforeEdit"])).toBeNull();
  expect(api.orders.checkout).not.toHaveBeenCalled();
  full.mockRestore();
  fireEvent.click(within(retry).getByText(labels["common.retry"]));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  if (decision) {
    await screen.findByText(labels["pos.returnFullCash"]);
    expect(container.querySelector(".till-amounts")).toHaveTextContent(actual);
    expect(cash).toHaveValue(actual);
    expect(loadDraft(scope)?.cashText).toBe(raw);
    expect(remove).toBeDisabled();
    fireEvent.click(screen.getByText(labels["pos.clearTender"]));
    fireEvent.click(screen.getByText(labels["pos.returnedTender"]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  }
  expectNoCashReturn(locale);
  expect(unsettledTicket(scope)).toBe(false);
  expect(loadDraft(scope)).toMatchObject({ cashText: "", lines: original?.lines });
  expect(remove).toBeEnabled();
});

it.each(["search", "category"])("ignores a queued pagination callback after switching %s", async change => {
  let intersect!: () => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = () => callback([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  });
  vi.spyOn(api.categories, "list").mockResolvedValue([
    { id: "drinks", storeId: "shop", name: "Drinks", active: true, sortOrder: 1 },
  ]);
  vi.spyOn(api.products, "list").mockResolvedValue(products.map((p, i) =>
    i < 96 ? p : { ...p, categoryId: "drinks" }));
  const { container } = openTill("en");
  const category = (await screen.findByText("Drinks")).closest("button")!;
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  expect(grid.childElementCount).toBe(24);
  const stale = intersect;
  if (change === "search") {
    fireEvent.change(screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]), { target: { value: "Item 1" } });
  } else {
    category.scrollIntoView = vi.fn();
    fireEvent.click(category);
  }
  expect(grid.firstElementChild).toHaveTextContent(change === "search" ? "Item 1" : "Item 96");
  act(stale);
  expect(grid.childElementCount).toBe(24);
  act(intersect);
  expect(grid.childElementCount).toBe(48);
});

it("checks only one page plus the next match during broad searches and keeps all results reachable", async () => {
  const build = vi.spyOn(review, "buildCatalog");
  const { container } = openTill("ar");
  const search = screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"]);
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled(), { container: grid });
  const reads = vi.spyOn(build.mock.results[build.mock.results.length - 1].value.search, "get");
  const queries = vi.spyOn(document, "querySelector");
  for (const key of "1000") fireEvent.keyDown(search, { key });
  expect.soft(queries).not.toHaveBeenCalled();
  queries.mockRestore();

  fireEvent.change(search, { target: { value: "صنف" } });
  expect(grid.childElementCount).toBe(24);
  expect.soft(reads).toHaveBeenCalledTimes(25);
  const more = screen.getByText("عرض المزيد", { selector: "button" });
  fireEvent.click(more);
  expect(grid.childElementCount).toBe(48);
  fireEvent.click(more);
  fireEvent.click(more);
  fireEvent.click(more);
  expect(grid.childElementCount).toBe(products.length);
  expect(grid.lastElementChild).toHaveTextContent("صنف 191");
  expect(more).not.toBeInTheDocument();

  reads.mockClear();
  grid.parentElement!.scrollTop = 250;
  fireEvent.change(search, { target: { value: "صنف ١" } });
  expect(grid.parentElement!.scrollTop).toBe(0);
  expect(grid.childElementCount).toBe(24);
  expect.soft(reads.mock.calls.length).toBeLessThan(products.length);
  fireEvent.change(search, { target: { value: "صنف ١٩١" } });
  expect(grid.childElementCount).toBe(1);
  expect(grid).toHaveTextContent("صنف 191");
});

it.each(["en", "ar"] as const)("narrows complete %s searches and resets candidates on edits and catalog refresh", async locale => {
  const build = vi.spyOn(review, "buildCatalog");
  const { container, client } = openTill(locale);
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  const search = screen.getByLabelText(dictionaries[locale]["pos.searchPlaceholder"]);
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled(), { container: grid });
  const reads = vi.spyOn(build.mock.results[build.mock.results.length - 1].value.search, "get");
  search.focus();
  const type = (value: string) => fireEvent.change(search, { target: { value } });
  type(locale === "ar" ? "صنف ١٩" : "Item 19");
  expect(grid.childElementCount).toBe(3);
  reads.mockClear();
  const query = locale === "ar" ? "صنف ١٩١" : "Item 191";
  type(query);
  expect(grid.childElementCount).toBe(1);
  expect(grid).toHaveTextContent("191");
  expect.soft(reads.mock.calls.length).toBe(3);
  type(query + "0");
  expect(grid.childElementCount).toBe(0);
  type(query);
  expect(grid.childElementCount).toBe(1);
  client.setQueryData(["products", "pos", "shop"], [...products, { ...products[191], id: "new", barcode: "9900" }]);
  await waitFor(() => expect(grid.childElementCount).toBe(2), { container: grid });
  expect(search).toHaveFocus();
});

it("reviews stock once across a large ticket on consecutive scans", async () => {
  const lines = products.map(product => pricing.addProductLine([], product)[0]);
  saveDraft(scope, { commandId: "basket", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0, lines });
  const { container } = openTill("en");
  const search = container.querySelector<HTMLInputElement>("[data-barcode]")!;
  await waitFor(() => expect(search).toBeEnabled(), { container: search });
  await waitFor(() => expect(container.querySelector(".till-grid button")).toBeEnabled(), { container: search });
  search.focus();
  const totals = vi.spyOn(review, "ticketUnits");
  for (const code of ["1000", "1000"]) act(() => { window.dispatchEvent(new CustomEvent(scanEvent, { detail: code })); });
  expect(totals).toHaveBeenCalledTimes(2);
  expect(loadDraft(scope)?.lines[0].quantity).toBe(3);
  expect(container.querySelector(".till-grid .till-quantity")).toHaveTextContent(/^On ticket 3$/);
  expect(search).toHaveFocus();
});

it("keeps unchanged ticket rows idle through incremental search, a scan and cash entry", async () => {
  const labels = dictionaries.ar;
  const lines = products.slice(0, 30).map(product => pricing.addProductLine([], product)[0]);
  saveDraft(scope, { commandId: "basket", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0, lines });
  const { container, client } = openTill("ar");
  const search = screen.getByLabelText(labels["pos.searchPlaceholder"]);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  const first = screen.getByTestId("ticket-lines").querySelector("article")!;
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(cash).toBeEnabled(), { container: cash });
  search.focus();
  const rows = vi.spyOn(pricing, "lineNetTotal");
  const reviews = vi.spyOn(review, "reviewModifiers");
  const catalogChecks = vi.spyOn(products, "some");
  const modifiers = vi.spyOn(api.modifiers, "list");
  const reads = vi.spyOn(Storage.prototype, "getItem");
  const work = () => {
    const result = { rows: rows.mock.calls.length, reviews: reviews.mock.calls.length,
      tenderReads: reads.mock.calls.filter(([key]) => key === acceptedKey(scope)).length };
    rows.mockClear();
    reviews.mockClear();
    reads.mockClear();
    return result;
  };
  for (const text of ["ص", "صن", "صنف", "صنف ١", "صنف ١٩", "صنف ١٩١"]) {
    fireEvent.change(search, { target: { value: text } });
  }
  expect(grid.childElementCount).toBe(1);
  expect(grid).toHaveTextContent("صنف 191");
  for (const text of ["١", "١٠", "١٠٠", "١٠٠٠"]) fireEvent.change(search, { target: { value: text } });
  expect.soft(work()).toEqual({ rows: 0, reviews: 0, tenderReads: 0 });
  const changes = new MutationObserver(() => {});
  const decrease = within(first).getByRole("button", { name: /^إنقاص الكمية/ });
  expect(decrease).toBeDisabled();
  changes.observe(screen.getByTestId("ticket-lines"), { attributes: true, subtree: true, attributeFilter: ["disabled"] });
  fireEvent.keyDown(search, { key: "Enter" });
  // Only the scanned row changes. Its minus becomes available at quantity two.
  expect(changes.takeRecords().map(record => record.target)).toEqual([decrease]);
  expect(decrease).toBeEnabled();
  changes.disconnect();
  await waitFor(() => expect(first).toHaveTextContent("14.00"), { container: first });
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  expect(loadDraft(scope)?.lines[0]).toMatchObject({ quantity: 2, scannedCodes: ["1000"] });
  expect.soft(work()).toMatchObject({ rows: 1, reviews: lines.length });
  for (const text of ["4", "40", "400", "4000", "40000"]) {
    fireEvent.change(cash, { target: { value: text } });
    expect(readDraft(localStorage.getItem(acceptedKey(scope)))?.cashText).toBe(text);
    expect(first.querySelector("button")).toBeDisabled();
  }
  expect(screen.getByTestId("change-due")).toHaveTextContent("4,200.00");
  expect.soft(work()).toMatchObject({ rows: 0, reviews: 0 });
  expect(catalogChecks).not.toHaveBeenCalled();
  expect(modifiers).not.toHaveBeenCalled();
  client.setQueryData(["products", "pos", "shop"], products.map(p =>
    p.id === "191" ? { ...p, modifierGroupIds: ["extras"] } : p));
  await waitFor(() => expect(modifiers).toHaveBeenCalledOnce());
});

function delayScanLookup() {
  let finish!: (matches: Product[]) => void;
  const lookup = new Promise<Product[]>(resolve => { finish = resolve; });
  vi.mocked(api.products.matches).mockReturnValueOnce(lookup);
  return finish;
}

it("keeps a local scan behind an unresolved lookup and checks combined stock before adding more", async () => {
  const item = { ...products[0], stockQty: 3 };
  const discount = { type: "percentage", value: 50, reasonCode: "damaged" } as const;
  saveDraft(scope, { commandId: "split", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0,
    lines: [{ ...pricing.addProductLine([], item)[0], discount }] });
  const other = products[1];
  vi.spyOn(api.products, "list").mockResolvedValueOnce([item]).mockResolvedValue([item, other]);
  const finish = delayScanLookup();
  const { container, client } = openTill("en");
  const search = screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"]);
  const scan = (product: Product) => window.dispatchEvent(new CustomEvent(scanEvent, { detail: product.barcode }));
  const ticket = screen.getByTestId("ticket-lines");
  await waitFor(() => expect(container.querySelector(".till-grid button")).toBeEnabled());
  act(() => { scan(other); scan(item); });
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith(other.barcode));
  expect(ticket.querySelectorAll("article")).toHaveLength(1);
  const step = within(ticket).getByLabelText(/^Increase quantity/);
  expect(step).toBeDisabled();
  fireEvent.click(step);
  expect(loadDraft(scope)?.lines[0].quantity).toBe(1);
  expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeDisabled();
  await act(async () => { finish([other]); });
  await waitFor(() => expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled());
  expect(loadDraft(scope)?.lines.map(line => line.product.id)).toEqual([item.id, other.id, item.id]);
  vi.mocked(toast.error).mockClear();
  act(() => { scan(item); scan(item); });
  expect(loadDraft(scope)?.lines.map(line => line.quantity)).toEqual([1, 1, 2]);
  expect(toast.error).toHaveBeenCalledWith(dictionaries.en["pos.stock.out"]);
  expect(search).toHaveValue("");

  // Both rows fit separately. Recheck them together when another till sells a unit.
  client.setQueryData(["products", "pos", "shop"], [{ ...item, stockQty: 2 }, other]);
  await screen.findByText(dictionaries.en["pos.adjustBeforePayment"]);
  expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeDisabled();
  fireEvent.click(within(ticket).getAllByLabelText(/^Decrease quantity/)[2]);
  expect(loadDraft(scope)?.lines.map(line => line.quantity)).toEqual([1, 1, 1]);
  expect(screen.getByLabelText(dictionaries.en["pos.cashTender"])).toBeEnabled();
});

it.each(["untouched", "typing", "cleared", "another scan"])(
  "restores a delayed unmatched barcode only while the search is untouched (%s)", async action => {
    vi.spyOn(api.products, "list").mockResolvedValue([products[0]]);
    const finish = delayScanLookup();
    const { container } = openTill("ar");
    await waitFor(() => expect(container.querySelector(".till-grid button")).toBeEnabled());
    const search = screen.getByLabelText(dictionaries.ar["pos.searchPlaceholder"]);
    search.focus();
    fireEvent.change(search, { target: { value: "٠٠٧" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith("007"));
    expect(search).toHaveValue("");
    if (action === "typing" || action === "cleared") fireEvent.change(search, { target: { value: "١٠" } });
    if (action === "cleared") fireEvent.change(search, { target: { value: "" } });
    if (action === "another scan") fireEvent(window, new CustomEvent(scanEvent, { detail: "1000" }));
    vi.mocked(toast.error).mockClear();
    await act(async () => { finish([]); });
    expect(toast.error).toHaveBeenCalledWith(dictionaries.ar["pos.scan.notFound"]);
    expect(search).toHaveFocus();
    expect(search).toHaveValue(action === "untouched" ? "007" : action === "typing" ? "١٠" : "");
    expect(loadDraft(scope)?.lines[0].scannedCodes).toEqual(action === "another scan" ? ["1000"] : undefined);
  },
);

it("uses the committed stock when a queued scan follows a slow lookup", async () => {
  const item = { ...products[0], stockQty: 2 };
  saveDraft(scope, { commandId: "one", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0, lines: pricing.addProductLine([], item) });
  vi.spyOn(api.products, "list").mockResolvedValue([item]);
  const finish = delayScanLookup();
  const { container, client } = openTill("en");
  const cash = screen.getByLabelText(dictionaries.en["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled());
  const original = loadDraft(scope);
  fireEvent(window, new CustomEvent(scanEvent, { detail: "007" }));
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith("007"));
  fireEvent(window, new CustomEvent(scanEvent, { detail: item.barcode }));
  client.setQueryData(["products", "pos", "shop"], [{ ...item, stockQty: 1 }]);
  await waitFor(() => expect(container.querySelector(".till-grid")).toHaveTextContent("Low stock · 1"));
  expect(cash).toBeDisabled();
  vi.mocked(toast.error).mockClear();
  await act(async () => { finish([]); });
  expect(loadDraft(scope)).toEqual(original);
  expect(toast.error).toHaveBeenCalledWith(dictionaries.en["pos.stock.out"]);
  expect(api.products.matches).toHaveBeenCalledTimes(1);
  expect(cash).toBeEnabled();
});

it("rechecks the chosen barcode match if stock runs out with the choice open", async () => {
  const first = products[0];
  const second = { ...products[1], sku: first.barcode };
  vi.spyOn(api.products, "list").mockResolvedValue([first, second]);
  const { container, client } = openTill("en");
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
  fireEvent(window, new CustomEvent(scanEvent, { detail: first.barcode }));
  const dialog = within(await screen.findByRole("dialog"));
  client.setQueryData(["products", "pos", "shop"], [first, { ...second, stockQty: 0 }]);
  await waitFor(() => expect(within(grid).getByText(second.name).closest("button")).toBeDisabled());
  vi.mocked(toast.error).mockClear();
  fireEvent.click(dialog.getByText(second.name));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(dictionaries.en["pos.stock.out"]));
  expect(loadDraft(scope)).toBeNull();
  expect(api.products.matches).not.toHaveBeenCalled();
});

function scanCode(code: string) {
  fireEvent(window, new CustomEvent(scanEvent, { detail: code }));
}

it.each(["reassigned", "ambiguous", "different unit", "different options"])(
  "requires a fresh scan when a queued barcode changes (%s) and keeps the next scan", async change => {
    const [item, replacement, next] = products;
    vi.spyOn(api.products, "list").mockResolvedValue([item, next]);
    const finish = delayScanLookup();
    const { container, client } = openTill("en");
    const grid = container.querySelector<HTMLElement>(".till-grid")!;
    await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
    scanCode("007");
    await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith("007"));
    scanCode("1000");
    scanCode("1002");
    const moved = { ...replacement, barcode: item.barcode };
    const updated = change === "reassigned" ? [moved] : change === "ambiguous" ? [item, moved]
      : change === "different unit" ? [{ ...item, unit: "box" }] : [{ ...item, modifierGroupIds: ["size"] }];
    client.setQueryData(["products", "pos", "shop"], [...updated, { ...next, stockQty: 1 }]);
    await waitFor(() => expect(grid).toHaveTextContent("Low stock · 1"));
    vi.mocked(toast.error).mockClear();
    await act(async () => { finish([]); });
    expect(loadDraft(scope)?.lines.map(line => line.product.id)).toEqual([next.id]);
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/1000.*scan again/i));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.products.matches).toHaveBeenCalledTimes(1);
    if (change === "reassigned") {
      scanCode("1000");
      expect(loadDraft(scope)?.lines.map(line => line.product.id)).toEqual([next.id, replacement.id]);
    }
  },
);

it.each(["en", "ar"] as const)("requires the refreshed price on an ambiguous scan before advancing the queue · %s", async locale => {
  const [item, other, next] = products;
  const sibling = { ...other, sku: item.barcode };
  vi.spyOn(api.products, "list").mockResolvedValue([item, sibling, next]);
  const { container, client } = openTill(locale);
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
  scanCode("1000");
  const offered = await screen.findByRole("dialog");
  const row = within(offered).getByText(locale === "ar" ? item.nameAr! : item.name).closest("button")!;
  expect(row).toHaveTextContent("7.00");
  scanCode("1002");
  client.setQueryData(["products", "pos", "shop"], [{ ...item, price: 9, stockQty: 1 }, sibling, next]);
  await waitFor(() => expect(grid).toHaveTextContent("9.00"));
  await act(async () => { fireEvent.click(row); });
  expect(loadDraft(scope)).toBeNull();
  const confirm = await screen.findByRole("dialog");
  expect(confirm).toHaveTextContent("9.00");
  await act(async () => { fireEvent.click(within(confirm).getByText(/9\.00/)); });
  expect(loadDraft(scope)?.lines).toMatchObject([
    { product: { id: item.id, price: 9 }, chosenCodes: ["1000"], quantity: 1 },
    { product: { id: next.id }, scannedCodes: ["1002"] },
  ]);
  expect(api.products.matches).not.toHaveBeenCalled();
});

it.each([0, 1])("skips the price prompt when a queued item has no stock left to add (%i on hand)", async stockQty => {
  const [item, next] = products;
  vi.spyOn(api.products, "list").mockResolvedValue([item, next]);
  const finish = delayScanLookup();
  const { container, client } = openTill("en");
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  const tile = () => within(grid).getByText(item.name).closest("button")!;
  await waitFor(() => expect(tile()).toBeEnabled());
  scanCode("007");
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith("007"));
  scanCode("1000");
  scanCode("1001");
  // A tap during lookup can consume the last unit after the scan was queued.
  if (stockQty) fireEvent.click(tile());
  client.setQueryData(["products", "pos", "shop"], [{ ...item, price: 9, stockQty }, next]);
  await waitFor(() => expect(grid).toHaveTextContent("9.00"));
  vi.mocked(toast.error).mockClear();
  await act(async () => { finish([]); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(toast.error).toHaveBeenCalledWith(dictionaries.en["pos.stock.out"]);
  const lines = loadDraft(scope)?.lines;
  expect(lines?.map(line => line.product.id)).toEqual(stockQty ? [item.id, next.id] : [next.id]);
  expect(lines?.every(line => line.quantity === 1)).toBe(true);
});

it("checks stock again after a queued single match needs a new price confirmed", async () => {
  const [item, next] = products;
  vi.spyOn(api.products, "list").mockResolvedValue([item, next]);
  const finish = delayScanLookup();
  const { container, client } = openTill("en");
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
  scanCode("007");
  await waitFor(() => expect(api.products.matches).toHaveBeenCalledWith("007"));
  scanCode("1000");
  scanCode("1001");
  client.setQueryData(["products", "pos", "shop"], [{ ...item, price: 9 }, next]);
  await waitFor(() => expect(grid).toHaveTextContent("9.00"));
  await act(async () => { finish([]); });
  const confirm = await screen.findByRole("dialog");
  expect(confirm).toHaveTextContent(dictionaries.en["pos.scan.priceChanged"]);
  expect(loadDraft(scope)).toBeNull();
  client.setQueryData(["products", "pos", "shop"], [{ ...item, price: 9, stockQty: 0 }, next]);
  await waitFor(() => expect(within(grid).getByText(item.name).closest("button")).toBeDisabled());
  vi.mocked(toast.error).mockClear();
  await act(async () => { fireEvent.click(within(confirm).getByText(/9\.00/)); });
  expect(toast.error).toHaveBeenCalledWith(dictionaries.en["pos.stock.out"]);
  expect(loadDraft(scope)?.lines.map(line => line.product.id)).toEqual([next.id]);
});

it("keeps the weight through a price change and rechecks the barcode on confirmation", async () => {
  const item = { ...products[0], unit: "kg" as const };
  const next = products[1];
  vi.spyOn(api.products, "list").mockResolvedValue([item, next]);
  const { container, client } = openTill("en");
  const grid = container.querySelector<HTMLElement>(".till-grid")!;
  await waitFor(() => expect(grid.querySelector("button")).toBeEnabled());
  scanCode("1000");
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "500" } });
  scanCode("1001");
  client.setQueryData(["products", "pos", "shop"], [{ ...item, price: 9 }, next]);
  await waitFor(() => expect(grid).toHaveTextContent("9.00"));
  fireEvent.click(dialog.getByText(/3\.50/));
  expect(loadDraft(scope)).toBeNull();
  expect(dialog.getByRole("textbox")).toHaveValue("500");
  expect(dialog.getByText(/4\.50/)).toBeVisible();
  client.setQueryData(["products", "pos", "shop"], [{ ...products[2], barcode: "1000" }, next]);
  await waitFor(() => expect(grid).toHaveTextContent(products[2].name));
  vi.mocked(toast.error).mockClear();
  fireEvent.click(dialog.getByText(/4\.50/));
  await waitFor(() => expect(loadDraft(scope)?.lines.map(line => line.product.id)).toEqual([next.id]));
  expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/1000.*scan again/i));
  expect(screen.getByLabelText(dictionaries.en["pos.searchPlaceholder"])).toHaveFocus();
});

it.each(["en", "ar"] as const)("confirms the regular row for repeated scans and rapid A/B/A in %s", async locale => {
  const labels = dictionaries[locale];
  const lines = products.slice(0, 29).map(item => pricing.addProductLine([], item)[0]);
  lines.unshift({ ...lines[0], key: "damaged", discount: { type: "percentage", value: 50, reasonCode: "damaged" } });
  saveDraft(scope, { commandId: "basket", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0, lines });
  openTill(locale);
  const search = screen.getByLabelText(labels["pos.searchPlaceholder"]);
  const cash = screen.getByLabelText(labels["pos.cashTender"]);
  await waitFor(() => expect(cash).toBeEnabled(), { container: cash });
  const list = screen.getByTestId("ticket-lines");
  list.scrollTop = 2000;
  search.focus();
  const scan = (code: string) => window.dispatchEvent(new CustomEvent(scanEvent, { detail: code }));
  const name = locale === "ar" ? "صنف 0" : "Item 0";
  vi.mocked(toast.error).mockClear();
  act(() => { scan("1000"); });
  const status = screen.getByTestId("ticket-add");
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveTextContent(name);
  expect(status).toHaveTextContent("1000");
  expect(status).toHaveTextContent(/2$/);
  act(() => { scan("1000"); scan("1001"); scan("1000"); });
  expect(status).toHaveTextContent(name);
  expect(status).toHaveTextContent(/4$/);
  expect(loadDraft(scope)?.lines.slice(0, 3).map(row => row.quantity)).toEqual([1, 4, 2]);
  expect(search).toHaveFocus();
  expect(list.scrollTop).toBe(2000);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

function largeTicket(size: number) {
  const items = Array.from({ length: 202 }, (_, i) => ({
    ...products[0], id: String(i), barcode: String(1000 + i), name: "Item " + i, nameAr: "صنف " + i,
  }));
  const lines = items.slice(0, size).map(item => pricing.addProductLine([], item)[0]);
  lines[0].discount = { type: "percentage", value: 50, reasonCode: "damaged" };
  saveDraft(scope, { commandId: "large", cashSessionId: "shift", paymentMethod: "cash",
    payments: [], cashText: "", cashReceived: 0, changeDue: 0, lines });
  return items;
}

it.each(["en", "ar"] as const)("keeps a full ticket payable after refusing a discounted scan and a tile in %s", async locale => {
  const items = largeTicket(200);
  vi.spyOn(api.products, "list").mockResolvedValue([items[200], ...items.slice(0, 200)]);
  const { container } = openTill(locale);
  const cash = container.querySelector<HTMLInputElement>("#cash-received")!;
  await waitFor(() => expect(cash).toBeEnabled(), { container: cash });
  const search = container.querySelector<HTMLInputElement>(".till-search input")!;
  act(() => search.focus());
  act(() => { window.dispatchEvent(new CustomEvent(scanEvent, { detail: "1000" })); });
  const warning = container.querySelector('[role="alert"]')!;
  expect(warning).toHaveTextContent(locale === "ar" ? "لم يُضف" : "Not added");
  expect(warning).toHaveTextContent(locale === "ar" ? "صنف 0" : "Item 0");
  expect(warning).toHaveTextContent("200");
  expect(search).toHaveFocus();
  fireEvent.click(container.querySelector(".till-grid button")!);
  expect(warning).toHaveTextContent(locale === "ar" ? "صنف 200" : "Item 200");
  expect(loadDraft(scope)?.commandId).toBe("large");
  expect(loadDraft(scope)?.lines).toHaveLength(200);
  expect(within(container.querySelector<HTMLElement>(".till-actions")!).getByText(dictionaries[locale]["pos.holdCart"])).toBeEnabled();
  fireEvent.click(container.querySelector(".cash-chip")!);
  expect(container.querySelector(".pos-action-primary")).toBeEnabled();
  expect(loadDraft(scope)?.cashText).toBe("1396.50");
}, 15000);

it("accepts the last measured option, rejects another option and a queued scan, and merges the same option", async () => {
  const items = largeTicket(199);
  const weighed: Product = { ...items[199], unit: "kg", modifierGroupIds: ["extra"] };
  vi.spyOn(api.products, "list").mockResolvedValue([weighed, items[200], ...items.slice(0, 199)]);
  vi.spyOn(api.modifiers, "list").mockResolvedValue([{
    id: "extra", storeId: "shop", name: "Flavour", required: true, selectionType: "single",
    options: ["Mint", "Lime"].map(name => ({ id: name, groupId: "extra", name, priceDelta: 0 })),
  }]);
  const { container } = openTill("en");
  const tile = () => container.querySelector(".till-grid button")!;
  const search = container.querySelector<HTMLInputElement>(".till-search input")!;
  await waitFor(() => expect(tile()).toBeEnabled(), { container: search });
  const add = (flavour: string, queued = false) => {
    fireEvent.click(tile());
    const dialog = within(document.querySelector<HTMLElement>("[data-modifier-options]")!);
    fireEvent.change(document.getElementById("measured-quantity")!, { target: { value: "125" } });
    fireEvent.click(dialog.getByText(flavour));
    if (queued) act(() => { window.dispatchEvent(new CustomEvent(scanEvent, { detail: "1200" })); });
    fireEvent.click(dialog.getByText("Add to ticket"));
  };
  add("Mint", true);
  const status = screen.getByTestId("ticket-add");
  expect(status).toHaveTextContent(/Mint.*125 g/);
  await waitFor(() => expect(container.querySelector('[role="alert"]')).toHaveTextContent("Item 200"), { container: status });
  expect(search).toHaveFocus();
  const full = loadDraft(scope)!;
  expect(full.lines).toHaveLength(200);
  add("Lime");
  expect(container.querySelector('[role="alert"]')).toHaveTextContent(/Item 199.*Lime/);
  expect(loadDraft(scope)?.commandId).toBe(full.commandId);
  add("Mint");
  expect(status).toHaveTextContent(/Mint.*250 g/);
  expect(loadDraft(scope)?.lines[199]).toMatchObject({ quantity: 0.25, modifiers: [{ name: "Mint" }] });
  expect(loadDraft(scope)?.lines).toHaveLength(200);
}, 15000);

it("explains a restored oversized ticket and re-enables hold and payment after removing the excess", async () => {
  const items = largeTicket(201);
  vi.spyOn(api.products, "list").mockResolvedValue(items);
  const { container } = openTill("en");
  const cash = container.querySelector("#cash-received")!;
  const hold = within(container.querySelector<HTMLElement>(".till-actions")!).getByText(dictionaries.en["pos.holdCart"]);
  const alert = container.querySelector<HTMLElement>('[role="alert"]')!;
  await waitFor(() => expect(container.querySelector(".till-grid button")).toBeEnabled(), { container: alert });
  expect(alert).toHaveTextContent(/201.*Remove.*200.*hold or pay/);
  expect(cash).toBeDisabled();
  expect(hold).toBeDisabled();
  const last = screen.getByTestId("ticket-lines").querySelectorAll("article")[200];
  fireEvent.click(within(last).getByLabelText(/^Delete/));
  expect(alert).not.toBeInTheDocument();
  expect(loadDraft(scope)?.lines).toHaveLength(200);
  expect(cash).toBeEnabled();
  expect(hold).toBeEnabled();
}, 15000);
