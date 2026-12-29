import * as React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { dictionaries } from "@/i18n/dictionaries";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { Expense } from "@/types";
import { ExpenseTable } from "./components/ExpenseTable";

vi.mock("@/app/StoreProvider", () => ({
  useCurrency: () => "ILS",
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each(["ar", "en"] as const)("shows cash, closed period and reversed expense states clearly · %s", locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const text = dictionaries[locale];
  const onReverse = vi.fn();
  const rows: Expense[] = [
    {
      id: "e1",
      storeId: "s1",
      category: "Delivery",
      amount: 15,
      paymentMethod: "cash",
      createdAt: "2026-12-20T09:00:00Z",
      createdByUserId: "u1",
      canReverse: true,
    },
    {
      id: "e2",
      storeId: "s1",
      category: "Internet",
      amount: 40,
      paymentMethod: "transfer",
      reference: "TX-12",
      createdAt: "2026-12-19T09:00:00Z",
      createdByUserId: "u1",
      canReverse: false,
    },
    {
      id: "e3",
      storeId: "s1",
      category: "Cleaning",
      amount: 8.5,
      paymentMethod: "card",
      createdAt: "2026-12-20T10:00:00Z",
      createdByUserId: "u1",
      reversedAt: "2026-12-20T11:00:00Z",
      reversalReason: "Duplicate entry",
    },
  ];

  render(
    <I18nProvider>
      <ExpenseTable expenses={rows} zone="Asia/Hebron" updating={false} onReverse={onReverse} />
    </I18nProvider>,
  );

  const table = within(screen.getByRole("table", { name: text["expenses.title"] }));
  expect(table.getByRole("button", { name: `${text["expense.reverse"]} · Delivery` })).toBeEnabled();
  expect(table.getByText(text["expense.periodClosed"], { exact: true })).toBeInTheDocument();
  expect(table.getByText(text["ledger.reversed"])).toBeInTheDocument();
  expect(table.getByText("Duplicate entry")).toBeInTheDocument();
  expect(table.getByText("TX-12")).toBeInTheDocument();
  expect(table.getByText(/15\.00/)).toBeInTheDocument();
  expect(table.getByText(/40\.00/)).toBeInTheDocument();
  expect(table.getByText(/8\.50/)).toBeInTheDocument();
});
