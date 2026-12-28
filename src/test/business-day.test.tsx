import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionQueries } from "@/app/SessionQueries";
import { StoreProvider } from "@/app/StoreProvider";
import { AccessNotice } from "@/components/AccessNotice";
import { CustomerPaymentDialog } from "@/features/customer-debts/components/CustomerPaymentDialog";
import DashboardPage from "@/features/dashboard/DashboardPage";
import ExpensesPage from "@/features/expenses/ExpensesPage";
import OrdersPage from "@/features/orders/OrdersPage";
import ReportsPage from "@/features/reports/ReportsPage";
import { NewCountDialog } from "@/features/stock-counts/NewCountDialog";
import SupplierBillsPage from "@/features/supplier-bills/SupplierBillsPage";
import { formatDateTime, I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { makeSettings } from "@/services/api/mockData";
import type { Store } from "@/types";

// Hebron is already in February. The UTC branch is one second from midnight.
const instant = "2026-01-31T23:59:59Z";
const before = "2026-01-31";
const after = "2026-02-01";
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({
  selectedStore: { id: "shop" }, user: { id: "owner", role: "owner" }, abilities: ["*"],
  access: { mode: "grace", graceEndsAt: instant },
}) }));
vi.mock("@/services/api", () => {
  const pending = () => new Promise(() => {});
  return { api: {
    store: { getCurrentStore: vi.fn() },
    orders: { page: vi.fn(pending) },
    expenses: { pendingCreate: () => null, list: vi.fn(pending) },
    reports: { daily: vi.fn(pending), range: vi.fn(pending), entries: vi.fn(pending) },
    cashSessions: { current: vi.fn(pending) }, staffAccess: { listRegisters: pending },
    customerDebts: { opening: vi.fn(pending) }, stockCounts: { create: vi.fn(pending) },
    supplierBills: {
      credits: pending, pendingCreate: () => null, pendingPayment: () => null, totals: pending, listSuppliers: pending,
      list: async () => [{ id: "bill", supplierName: "Vendor", status: "unpaid", remainingAmount: 5, totalAmount: 5,
        paidAmount: 0, payments: [], createdAt: instant, dueDate: before }],
    },
  } };
});

function show(content: React.ReactNode, route = "/") {
  let resolve!: (store: Store) => void;
  vi.mocked(api.store.getCurrentStore).mockReturnValueOnce(new Promise<Store>(done => { resolve = done; }));
  render(<MemoryRouter initialEntries={[route]}><SessionQueries><I18nProvider>
    <StoreProvider>{content}</StoreProvider>
  </I18nProvider></SessionQueries></MemoryRouter>);
  return async (timezone = "UTC") => {
    const settings = makeSettings("Shop", "Market", "en");
    settings.localization.timezone = timezone;
    await act(async () => resolve({ id: "shop", name: "Shop", currency: "ILS", settings }));
  };
}

async function midnight() {
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(instant));
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
});
afterEach(() => {
  cleanup();
  localStorage.removeItem("pos.locale");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("fetches only the branch day for both dashboard panels, then rolls both over", async () => {
  const hydrate = show(<DashboardPage />);
  expect(api.reports.daily).not.toHaveBeenCalled();
  expect(api.orders.page).not.toHaveBeenCalled();
  await hydrate();
  expect(vi.mocked(api.reports.daily).mock.calls).toEqual([[before]]);
  expect(vi.mocked(api.orders.page).mock.calls.map(([filters]) => filters)).toEqual([{ from: before, to: before, limit: 5 }]);
  await midnight();
  expect(vi.mocked(api.reports.daily).mock.calls).toEqual([[before], [after]]);
  expect(vi.mocked(api.orders.page).mock.calls[1][0]).toMatchObject({ from: after, to: after });
});

it("waits for the branch month for reports and drill-down entries, including after resume", async () => {
  const hydrate = show(<ReportsPage />, "/reports?period=month&entries=expense");
  expect(api.reports.range).not.toHaveBeenCalled();
  expect(api.reports.entries).not.toHaveBeenCalled();
  await hydrate();
  const ranges = () => vi.mocked(api.reports.range).mock.calls.map(call => call.slice(0, 2));
  expect(ranges()).toEqual([["2026-01-01", before]]);
  expect(vi.mocked(api.reports.entries).mock.calls.map(call => call.slice(0, 3))).toEqual([["2026-01-01", before, "expense"]]);
  vi.setSystemTime(new Date("2026-02-03T08:00:00Z"));
  fireEvent.focus(window);
  expect(ranges()).toEqual([["2026-01-01", before], [after, "2026-02-03"]]);
});

it("keeps explicit report dates independent of hydration and midnight", async () => {
  const hydrate = show(<ReportsPage />, "/reports?from=2026-01-01&to=2026-01-04");
  expect(api.reports.range).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-01-10" } });
  await hydrate();
  await midnight();
  expect(vi.mocked(api.reports.range).mock.calls.map(call => call.slice(0, 2))).toEqual([
    ["2026-01-01", "2026-01-04"], ["2026-01-01", "2026-01-10"],
  ]);
});

it("starts the drawer lookup immediately and keeps searches while waiting for today's receipts", async () => {
  const hydrate = show(<OrdersPage />);
  expect(api.cashSessions.current).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "R-000123" } });
  expect(api.orders.page).not.toHaveBeenCalled();
  await hydrate();
  expect(api.orders.page).toHaveBeenCalledOnce();
  expect(vi.mocked(api.orders.page).mock.calls[0][0]).toMatchObject({ from: before, to: before, search: "R-000123" });
  fireEvent.click(screen.getByRole("button", { name: "Custom" }));
  expect(screen.getByLabelText("From")).toHaveValue(before);
  await midnight();
  expect(screen.getByLabelText("From")).toHaveValue(after);
  expect(screen.getByLabelText("To")).toHaveValue(after);
  fireEvent.change(screen.getByLabelText("From"), { target: { value: before } });
  vi.setSystemTime(new Date("2026-02-02T01:00:00Z"));
  fireEvent.focus(window);
  expect(screen.getByLabelText("From")).toHaveValue(before);
  expect(screen.getByLabelText("To")).toHaveValue(after);
});

it("can switch from a linked range to all receipts, but waits for the store before switching to today", async () => {
  const hydrate = show(<OrdersPage />, "/orders?from=2026-01-01&to=2026-01-04");
  fireEvent.click(screen.getByRole("button", { name: "All dates" }));
  expect(vi.mocked(api.orders.page).mock.calls[1][0]).toMatchObject({ from: undefined, to: undefined });
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  expect(api.orders.page).toHaveBeenCalledTimes(2);
  await hydrate();
  expect(vi.mocked(api.orders.page).mock.calls[2][0]).toMatchObject({ from: before, to: before });
});

it("starts server-filtered expenses immediately and refreshes at the store's midnight", async () => {
  vi.setSystemTime(new Date("2026-01-31T21:59:59Z"));
  const hydrate = show(<ExpensesPage />);
  expect(api.expenses.list).toHaveBeenCalledWith({ today: true, includeReversed: false });
  await hydrate("Asia/Hebron");
  expect(api.expenses.list).toHaveBeenCalledOnce();
  await midnight();
  expect(api.expenses.list).toHaveBeenCalledTimes(2);
});

it("preserves a linked receipt range across midnight", async () => {
  const hydrate = show(<OrdersPage />, "/orders?from=2026-01-01&to=2026-01-04&kind=sale");
  expect(api.orders.page).toHaveBeenCalledOnce();
  await hydrate();
  await midnight();
  expect(api.orders.page).toHaveBeenCalledOnce();
  expect(vi.mocked(api.orders.page).mock.calls[0][0]).toMatchObject({ from: "2026-01-01", to: "2026-01-04", kind: "sale" });
});

it.each([
  { override: undefined, retry: false },
  { override: "2026-01-20", retry: false },
  { override: undefined, retry: true },
])("posts the displayed opening date with override $override and retry $retry", async ({ override, retry }) => {
  const customer = { id: "buyer", storeId: "shop", name: "Buyer", totalDebt: 0, storeCreditBalance: 0, paymentTermsDays: 0, active: true };
  const hydrate = show(<CustomerPaymentDialog action={{ customer, type: "opening" }} onClose={vi.fn()} onRecorded={vi.fn()} />);
  const date = screen.getByLabelText("Balance date");
  const save = screen.getByRole("button", { name: "Save" });
  fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "8.50" } });
  fireEvent.change(screen.getByLabelText("Debt reference"), { target: { value: "Paper ledger" } });
  expect(save).toBeDisabled();
  await hydrate();
  expect(date).toHaveValue(before);
  expect(save).toBeEnabled();
  if (override) fireEvent.change(date, { target: { value: override } });
  if (retry) {
    vi.mocked(api.customerDebts.opening).mockRejectedValueOnce(new Error("interrupted"));
    await act(async () => { fireEvent.click(save); });
  }
  await midnight();
  expect(date).toHaveAttribute("max", after);
  const effectiveDate = retry ? before : override ?? after;
  expect(date).toHaveValue(effectiveDate);
  await act(async () => { fireEvent.click(save); });
  expect(api.customerDebts.opening).toHaveBeenCalledTimes(retry ? 2 : 1);
  expect(api.customerDebts.opening).toHaveBeenLastCalledWith("buyer", { amount: 8.5, note: "Paper ledger", effectiveDate });
});

it("marks a bill overdue only after the store's midnight", async () => {
  const hydrate = show(<SupplierBillsPage />);
  await hydrate();
  await act(async () => { await vi.advanceTimersByTimeAsync(5); });
  expect(screen.getByText("Vendor")).toBeVisible();
  expect(screen.queryByText("Overdue")).toBeNull();
  await midnight();
  expect(screen.getByText("Overdue")).toBeVisible();
});

it.each(["", "My count"])("uses the current stock count title after midnight with name %s", async name => {
  const hydrate = show(<NewCountDialog onSaved={vi.fn()} onClose={vi.fn()} />);
  const start = screen.getByRole("button", { name: "Start count" });
  expect(start).toBeDisabled();
  await hydrate();
  const input = screen.getByPlaceholderText(/2026-01-31/);
  if (name) fireEvent.change(input, { target: { value: name } });
  await midnight();
  expect(input).toHaveAttribute("placeholder", "Full count · " + after);
  await act(async () => { fireEvent.click(start); });
  expect(api.stockCounts.create).toHaveBeenCalledWith(expect.objectContaining({ name: name || "Full count · " + after }));
});

it("retries the same stock count if the first response is lost before midnight", async () => {
  vi.mocked(api.stockCounts.create).mockRejectedValueOnce(new Error("interrupted"));
  await show(<NewCountDialog onSaved={vi.fn()} onClose={vi.fn()} />)();
  const start = screen.getByRole("button", { name: "Start count" });
  await act(async () => { fireEvent.click(start); });
  await midnight();
  await act(async () => { fireEvent.click(start); });
  expect(vi.mocked(api.stockCounts.create).mock.calls.map(([input]) => input.name)).toEqual([
    "Full count · " + before, "Full count · " + before,
  ]);
});

it("shows the grace cutoff in the branch timezone in Arabic", async () => {
  localStorage.setItem("pos.locale", "ar");
  const hydrate = show(<AccessNotice />);
  const notice = screen.getByTestId("access-notice");
  expect(notice.querySelector("time")).toBeNull();
  await hydrate();
  expect(notice.querySelector("time")).toHaveTextContent(formatDateTime(instant, "ar", "UTC"));
});
