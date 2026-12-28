import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import CustomerDebtsPage from "@/features/customer-debts/CustomerDebtsPage";
import * as i18n from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import type { Customer, CustomerAccount } from "@/types";

const customerDebts = vi.hoisted(() => ({ page: vi.fn(), account: vi.fn(), balances: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { customerDebts } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ abilities: ["pos.sell"], restricted: false }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: null }), useCurrency: () => "ILS" }));

function English() {
  const { setLocale } = i18n.useI18n();
  return <button onClick={() => setLocale("en")}>English</button>;
}

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("keeps loaded account history idle through Arabic search and shows the next customer's refreshed receipt", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "ar");
  const first: Customer = { id: "a", name: "سارة", storeId: "shop", active: true, totalDebt: 90, storeCreditBalance: 0, paymentTermsDays: 0 };
  const next: Customer = { ...first, id: "b", name: "احمد", totalDebt: 0 };
  const row = { createdAt: "2026-01-01T12:00:00Z", storeId: first.storeId, customerId: first.id };
  // Only history rows use 37. The list still needs to format each search result's balance.
  const loaded: CustomerAccount = {
    customer: first,
    movements: Array.from({ length: 500 }, (_, i) => ({
      ...row, id: String(i), type: "charge" as const, customerName: first.name, amount: 37,
    })),
    storeCreditMovements: Array.from({ length: 500 }, (_, i) => ({
      ...row, id: String(i), type: "issue" as const, orderId: String(i), amount: 37, balanceAfter: 37,
    })),
    orders: Array.from({ length: 100 }, (_, i) => ({
      ...row, id: String(i), receiptNumber: "R-" + i, cashierId: "staff", items: [], payments: [],
      status: "completed" as const, subtotal: 37, total: 37, discount: 0,
    })),
  };
  const empty: CustomerAccount = { customer: next, movements: [], storeCreditMovements: [], orders: [] };
  customerDebts.account.mockImplementation(async id => id === first.id ? loaded : empty);
  customerDebts.page.mockImplementation(async ({ search }) => ({ rows: search ? [next] : [first], nextCursor: null }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const dates = vi.spyOn(i18n, "formatDateTime");
  const money = vi.spyOn(i18n, "formatMoney");
  const historyAmounts = () => money.mock.calls.filter(([amount]) => amount === 37).length;
  render(<MemoryRouter initialEntries={["/customer-debts?customer=a"]}>
    <QueryClientProvider client={client}><i18n.I18nProvider><English /><CustomerDebtsPage /></i18n.I18nProvider></QueryClientProvider>
  </MemoryRouter>);
  const field = screen.getByRole("searchbox");
  await tick(1);
  expect(screen.getByRole("heading", { name: first.name })).toBeInTheDocument();
  expect(dates.mock.calls.length).toBeGreaterThanOrEqual(500);
  expect(historyAmounts()).toBeGreaterThanOrEqual(500);
  dates.mockClear();
  money.mockClear();

  for (const value of ["ا", "اح", "احم", "احمد"]) fireEvent.change(field, { target: { value } });
  expect(field).toHaveValue(next.name);
  expect(customerDebts.page).toHaveBeenCalledTimes(1);
  await tick(180);
  await tick(1); // Let React Query publish the settled list.
  const result = within(screen.getByRole("complementary")).getByText(next.name);
  expect(customerDebts.page.mock.calls.map(([filters]) => filters.search)).toEqual(["", next.name]);
  expect(customerDebts.account).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { name: first.name })).toBeInTheDocument();
  expect(dates).not.toHaveBeenCalled();
  expect(historyAmounts()).toBe(0);

  fireEvent.click(result);
  await tick(1);
  expect(customerDebts.account).toHaveBeenLastCalledWith(next.id);
  expect(screen.getByRole("heading", { name: next.name })).toBeInTheDocument();
  expect(screen.queryByText(dictionaries.ar["debts.recordPayment"])).toBeNull();
  fireEvent.click(screen.getByText("English"));
  expect(screen.getByRole("tab", { name: dictionaries.en["debts.statement"] })).toBeInTheDocument();

  client.setQueryData<CustomerAccount>(["customer-account", next.id], {
    ...empty, customer: { ...next, totalDebt: 25 },
    movements: [{ ...row, customerId: next.id, customerName: next.name, id: "paid", type: "payment", amount: 5, referenceNumber: "CP-2" }],
  });
  await tick(1);
  expect(money).toHaveBeenCalledWith(25, "ILS", "en");
  expect(screen.getByText(dictionaries.en["debts.recordPayment"])).toBeEnabled();
  fireEvent.click(screen.getByText("CP-2"));
  const receipt = within(screen.getByRole("dialog"));
  expect(receipt.getByText(next.name)).toBeInTheDocument();
  expect(receipt.getByText("CP-2")).toBeInTheDocument();
  expect(receipt.getByText(dictionaries.en["receipt.copy"])).toBeInTheDocument();
});

it.each(["ar", "en"] as const)("returns from a report to search, then to the selected customer · %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const customer: Customer = { id: "a", name: "رنا", storeId: "shop", active: true, totalDebt: 25, storeCreditBalance: 0, paymentTermsDays: 0 };
  customerDebts.page.mockResolvedValue({ rows: [customer], nextCursor: null });
  customerDebts.account.mockResolvedValue({ customer, movements: [], storeCreditMovements: [], orders: [] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<MemoryRouter initialEntries={["/customer-debts?customer=a"]}>
    <QueryClientProvider client={client}><i18n.I18nProvider><CustomerDebtsPage /></i18n.I18nProvider></QueryClientProvider>
  </MemoryRouter>);

  await screen.findByRole("heading", { name: customer.name });
  const back = screen.getByRole("button", { name: dictionaries[locale]["ledger.previous"] });
  expect(back).toHaveFocus();
  fireEvent.click(back);
  const search = screen.getByRole("searchbox", { name: dictionaries[locale]["debts.search"] });
  expect(search).toHaveFocus();

  const row = await screen.findByRole("button", { name: /رنا/ });
  fireEvent.click(row);
  expect(back).toHaveFocus();
  fireEvent.click(back);
  expect(row).toHaveFocus();
});
