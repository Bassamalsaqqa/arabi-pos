import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { dictionaries } from "@/i18n/dictionaries";
import { I18nProvider } from "@/i18n/I18nProvider";
import CustomerDebtsPage from "./CustomerDebtsPage";

const mocks = vi.hoisted(() => ({
  page: vi.fn(),
  balances: vi.fn(),
  account: vi.fn(),
}));

vi.mock("@/services/api", () => ({
  api: {
    customerDebts: {
      page: mocks.page,
      balances: mocks.balances,
      account: mocks.account,
      createCustomer: vi.fn(),
      updateCustomer: vi.fn(),
      archiveCustomer: vi.fn(),
      restoreCustomer: vi.fn(),
      statementPage: vi.fn(),
    },
  },
}));
vi.mock("@/app/AuthProvider", () => ({
  useAuth: () => ({ abilities: ["pos.sell", "expenses.write", "reports.read"], restricted: false }),
}));
vi.mock("@/app/StoreProvider", () => ({
  useCurrency: () => "ILS",
  useStore: () => ({ store: { settings: { localization: { timezone: "Asia/Hebron" } } } }),
}));
vi.mock("@/hooks/useLedger", () => ({
  useLedger: () => ({ refresh: vi.fn(), explain: (e: unknown) => String(e) }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
  mocks.page.mockReset();
  mocks.balances.mockReset();
  mocks.account.mockReset();
});

it.each(["ar", "en"] as const)("distinguishes debt and store credit without disclosure arrows · %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const text = dictionaries[locale];
  const customer = {
    id: "cust-1",
    storeId: "store-1",
    name: "سارة خليل",
    phone: "0590000123",
    totalDebt: 45,
    storeCreditBalance: 12.5,
    creditLimit: 100,
    paymentTermsDays: 14,
    active: true,
    aging: { current: 30, days1To30: 15, days31To60: 0, days61Plus: 0, overdue: 15 },
  };
  mocks.page.mockResolvedValue({ rows: [customer], nextCursor: undefined });
  mocks.balances.mockResolvedValue({ debt: 45, overdue: 15, credit: 12.5, customers: 1 });
  mocks.account.mockResolvedValue({
    customer,
    movements: [],
    storeCreditMovements: [],
    orders: [],
    returnPending: false,
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/customer-debts?customer=cust-1"]}>
        <I18nProvider>
          <CustomerDebtsPage />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const row = await screen.findByRole("button", { name: /سارة خليل/ });
  expect(within(row).getByText("0590000123")).toBeInTheDocument();
  expect(within(row).getByText(/45\.00/)).toBeInTheDocument();
  expect(within(row).getByText(/12\.50/)).toBeInTheDocument();

  const heading = await screen.findByRole("heading", { name: "سارة خليل" });
  expect(heading).toBeInTheDocument();
  expect(screen.getByRole("button", { name: text["debts.recordPayment"] })).toBeEnabled();

  const balanceLabel = screen.getAllByText(text["debts.balance"], { exact: true })[0];
  expect(balanceLabel.parentElement?.textContent).toMatch(/45\.00/);

  const summary = container.querySelector("details > summary");
  expect(summary).not.toBeNull();
  expect(summary?.className).toContain("list-none");
  expect(summary?.textContent).toContain(text["debts.paymentTerms"]);
});

it.each(["ar", "en"] as const)("shows calm empty state without select hint when no customers exist · %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const text = dictionaries[locale];
  mocks.page.mockResolvedValue({ rows: [], nextCursor: undefined });
  mocks.balances.mockResolvedValue({ debt: 0, overdue: 0, credit: 0, customers: 0 });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/customer-debts"]}>
        <I18nProvider>
          <CustomerDebtsPage />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByRole("status")).toHaveTextContent(text["debts.emptyCustomers"]);
  expect(screen.queryByText(text["debts.selectHint"])).toBeNull();
});
