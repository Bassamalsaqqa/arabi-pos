import * as React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "@/App";
import type { ProductListParams } from "@/services/api/products";
import { api } from "@/services/api";
import { SESSION_KEYS } from "@/services/session";
import { setPreferenceScope } from "@/services/preferences";
import { acceptedKey, draftKey, saveDraft, ticketScope } from "@/services/ticketStorage";
import type { AuthSession, SubscriptionAccess } from "@/types";

const scope = ticketScope("store_1", "u_ak_owner");

beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  localStorage.setItem(SESSION_KEYS.tenant, "t_abu_khalaf");
  localStorage.setItem(SESSION_KEYS.store, "store_1");
});

afterEach(() => {
  cleanup();
  setPreferenceScope(null);
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function visit(path: string) {
  window.history.replaceState(null, "", path);
  render(<App />);
}

async function pickMarket() {
  const header = within(await screen.findByTestId("counter-identity"));
  const switcher = header.getAllByRole("button", { name: /Switch branch|تبديل الفرع/ })[0];
  fireEvent.keyDown(switcher, { key: "Enter" });
  const market = await screen.findByRole("menuitem", { name: /Market Branch|فرع السوق/ });
  fireEvent.click(market);
}

it("ignores a late closed-drawer result after the operator has left Sell", async () => {
  let release!: (value: null) => void;
  const shift = vi.spyOn(api.cashSessions, "current").mockReturnValue(new Promise(resolve => { release = resolve; }));
  visit("/pos");
  await waitFor(() => expect(shift).toHaveBeenCalled(), { timeout: 5000 });
  fireEvent.click(screen.getByRole("link", { name: "Products" }));
  await waitFor(() => expect(document.querySelector(".pos-canvas")).toBeNull());
  await act(async () => release(null));
  // The catalog bundle is loaded for the first time in this test.
  await screen.findByText("BEV-001", {}, { timeout: 5000 });
  expect(window.location.pathname).toBe("/products");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("switches catalogs without requesting a drawer or carrying over the product deep link", async () => {
  const drawer = vi.spyOn(api.cashSessions, "current");
  const reads: string[] = [];
  const list = api.products.list;
  vi.spyOn(api.products, "list").mockImplementation((params?: ProductListParams, signal?: AbortSignal) => {
    reads.push(window.location.pathname + window.location.search + window.location.hash);
    return list(params, signal);
  });
  visit("/products?product=p_ak_1#details");
  await screen.findByText("BEV-001");
  await pickMarket();
  await screen.findByText("RTL-100");
  expect(screen.queryByText("BEV-001")).toBeNull();
  expect(reads).toEqual(["/products?product=p_ak_1#details", "/products"]);
  expect(drawer).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["/settings", "/Settings/"])("preserves Arabic edits on %s after cancel and failed selection", async path => {
  localStorage.setItem("pos.locale", "ar");
  const change = vi.spyOn(api.auth, "selectStore").mockRejectedValueOnce(new Error("offline"));
  visit(path);
  const name = await screen.findByLabelText("اسم المتجر");
  expect(name).toHaveValue("Abu Khalaf — Main Branch");
  fireEvent.change(name, { target: { value: "فرع رام الله" } });
  await pickMarket();
  const warning = await screen.findByRole("alertdialog");
  fireEvent.click(within(warning).getByRole("button", { name: "إلغاء" }));
  expect(name).toHaveValue("فرع رام الله");
  expect(change).not.toHaveBeenCalled();
  await pickMarket();
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "تبديل الفرع" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(change).toHaveBeenCalledTimes(1);
  expect(name).toBeInTheDocument();
  expect(name).toHaveValue("فرع رام الله");
  await pickMarket();
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "تبديل الفرع" }));
  await waitFor(() => expect(screen.getByLabelText("اسم المتجر")).toHaveValue("Abu Khalaf — Market Branch"));
  expect(change).toHaveBeenCalledTimes(2);
});

it("offers just one dashboard action for a closed drawer and none during a pause", async () => {
  visit("/");
  await screen.findByText("Open cash session");
  await screen.findByText("Sales before returns");
  expect(screen.getAllByRole("button", { name: /Open cash session/ })).toHaveLength(1);
  act(() => { window.dispatchEvent(new CustomEvent("pos:subscription", { detail: { mode: "restricted", reason: "paused" } })); });
  expect(screen.getByTestId("access-notice")).toHaveTextContent("Trading paused");
  expect(screen.queryByRole("button", { name: /Open cash session/ })).toBeNull();
});

it("rechecks access before mounting the target branch and leaves a cashier on receipts", async () => {
  const choose = api.auth.selectStore;
  vi.spyOn(api.auth, "selectStore").mockImplementation(async id => {
    const session = await choose(id);
    return { ...session, abilities: ["pos.sell"], user: { ...session.user, role: "cashier" } };
  });
  const catalog = vi.spyOn(api.products, "list");
  visit("/products");
  await screen.findByText("BEV-001");
  await pickMarket();
  await screen.findByRole("heading", { name: "Receipts" });
  expect(window.location.pathname).toBe("/orders");
  expect(catalog).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("BEV-001")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("returns to the requested page if session hydration first needs a branch", async () => {
  localStorage.removeItem(SESSION_KEYS.store);
  visit("/products?product=p_ak_1");
  fireEvent.click(await screen.findByRole("button", { name: /Market Branch/ }));
  await screen.findByText("RTL-100");
  expect(window.location.pathname + window.location.search).toBe("/products");
});

it("protects counted cash and keeps the exact recovery journal on the original branch", async () => {
  const change = vi.spyOn(api.auth, "selectStore");
  const product = (await api.products.list({ active: "all" }))[0];
  saveDraft(scope, { commandId: "payment", cashSessionId: "drawer", cashReceived: 10,
    cashText: "10", paymentMethod: "cash", payments: [], changeDue: 0,
    lines: [{ key: "line", product, quantity: 1, modifiers: [] }] });
  const accepted = localStorage.getItem(acceptedKey(scope));
  const draft = sessionStorage.getItem(draftKey(scope));
  expect(accepted).toBeTruthy();
  visit("/products");
  await screen.findByText("BEV-001");
  await pickMarket();
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(change).not.toHaveBeenCalled();
  expect(localStorage.getItem(acceptedKey(scope))).toBe(accepted);
  expect(sessionStorage.getItem(draftKey(scope))).toBe(draft);
  expect(screen.getByText("BEV-001")).toBeVisible();
});

it("keeps the till mounted when an edit could not be journaled", async () => {
  const change = vi.spyOn(api.auth, "selectStore");
  const [register] = await api.staffAccess.listRegisters();
  sessionStorage.setItem("pos.mock.register", JSON.stringify(register));
  const ticket = draftKey(ticketScope("store_1", "u_ak_owner", register.id));
  vi.spyOn(api.cashSessions, "current").mockResolvedValue({
    id: "drawer", storeId: "store_1", status: "open", openingFloat: 0,
    openedByUserId: "u_ak_owner", openedAt: "2027-01-01T00:00:00Z",
  });
  const original = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key === ticket) throw new Error("Storage full");
    original.call(this, key, value);
  });
  visit("/pos");
  const item = await screen.findByRole("button", { name: /^ساندويش جبنة/ }, { timeout: 5000 });
  await waitFor(() => expect(item).toBeEnabled());
  fireEvent.click(item);
  await screen.findByText(/Couldn’t save the ticket/);
  await pickMarket();
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByTestId("ticket-lines")).toHaveTextContent("ساندويش جبنة");
});

it("keeps an unpaid ticket on its original branch without exposing it in the new one", async () => {
  const product = (await api.products.list({ active: "all" }))[0];
  saveDraft(scope, { commandId: "basket", cashSessionId: "drawer", cashReceived: 0,
    cashText: "", paymentMethod: "cash", payments: [], changeDue: 0,
    lines: [{ key: "line", product, quantity: 1, modifiers: [] }] });
  const draft = sessionStorage.getItem(draftKey(scope));
  expect(draft).toBeTruthy();
  visit("/products");
  await screen.findByText("BEV-001");
  await pickMarket();
  await screen.findByText("RTL-100");
  expect(sessionStorage.getItem(draftKey(scope))).toBe(draft);
  expect(sessionStorage.getItem(draftKey(ticketScope("s_ak_market", "u_ak_owner")))).toBeNull();
});

it.each(["owner", "manager", "cashier"] as const)("limits billing notices while keeping practice and pause visible for %s", async role => {
  const initial = (await api.auth.current())!;
  const session: AuthSession = { ...initial, user: { ...initial.user, role },
    tenant: { ...initial.tenant, isPractice: true }, abilities: ["pos.sell"] };
  vi.spyOn(api.auth, "current").mockResolvedValue(session);
  visit("/orders");
  await screen.findByTestId("practice-badge");
  function announce(mode: SubscriptionAccess["mode"], reason: SubscriptionAccess["reason"]) {
    const detail: SubscriptionAccess = { mode, reason, endsAt: null, graceEndsAt: null, serverTime: "2027-01-01T00:00:00Z" };
    act(() => { window.dispatchEvent(new CustomEvent("pos:subscription", { detail })); });
    expect(screen.getByTestId("practice-badge")).toBeVisible();
    return screen.queryByTestId("access-notice");
  }
  for (const [mode, reason] of [["review", "legacy_terms"], ["warning", "trial_ending"],
    ["warning", "renewal"], ["warning", "due"], ["grace", "grace"]] as const) {
    const notice = announce(mode, reason);
    if (role === "owner") expect(notice).toBeVisible();
    else expect(notice).toBeNull();
  }
  expect(announce("restricted", "paused")).toHaveTextContent("Trading paused");
  expect(announce("full", null)).toBeNull();
});
