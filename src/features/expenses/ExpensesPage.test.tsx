import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { dictionaries } from "@/i18n/dictionaries";
import { I18nProvider } from "@/i18n/I18nProvider";
import ExpensesPage from "./ExpensesPage";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: { expenses: { list, pendingCreate: () => null } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/app/StoreProvider", () => ({
  useCurrency: () => "ILS",
  useStore: () => ({ store: { settings: { localization: { timezone: "Asia/Hebron" } } } }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
  list.mockReset();
});

it.each(["en", "ar"] as const)("refreshes today's expenses at branch midnight · %s", async locale => {
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T21:59:45Z"));
  localStorage.setItem("pos.locale", locale);
  const text = dictionaries[locale];
  list.mockResolvedValueOnce([{
    id: "a", category: "Fuel", paymentMethod: "cash", createdAt: "2026-12-10T21:00:00Z", amount: 7, canReverse: true,
  }]).mockResolvedValueOnce([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider><ExpensesPage /></I18nProvider></QueryClientProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const table = within(screen.getByRole("table", { name: text["expenses.title"] }));
  expect(table.getByRole("columnheader", { name: text["common.amount"] })).toBeInTheDocument();
  expect(table.getByRole("rowheader")).toHaveTextContent("Fuel");
  expect(table.getByRole("button")).toBeEnabled();
  expect(table.getByText(/7\.00/)).toBeInTheDocument();

  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(list).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenLastCalledWith({ today: true, includeReversed: false });
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText(text["expense.emptyToday"])).toBeInTheDocument();
});
