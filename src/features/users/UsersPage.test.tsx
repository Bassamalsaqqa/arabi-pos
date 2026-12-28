import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import UsersPage from "./UsersPage";

vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({}) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({}) }));
vi.mock("@/services/api", () => ({ api: {
  store: {
    getRoleCapabilities: async () => [],
    listUsers: async () => Array.from({ length: 7 }, (_, index) => ({
      id: String(index), name: "Rana " + index, username: "rana" + index, role: "cashier", active: true,
    })),
  },
  staffAccess: { listRegisters: async () => [] },
} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it.each([
  ["ar", "ابحث بالاسم أو اسم المستخدم", "مسح البحث"],
  ["en", "Find by name or username", "Clear search"],
])("clears an empty staff search and returns focus for the next lookup in %s", async (locale, label, clear) => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  render(<I18nProvider><QueryClientProvider client={client}><UsersPage /></QueryClientProvider></I18nProvider>);

  const input = await screen.findByRole("searchbox", { name: label });
  expect(screen.queryByRole("button", { name: clear })).toBeNull();
  fireEvent.change(input, { target: { value: "missing" } });
  expect(screen.queryByText("Rana 0")).toBeNull();
  const button = screen.getByRole("button", { name: clear });
  button.focus();
  fireEvent.click(button);
  expect(input).toHaveFocus();
  expect(input).toHaveValue("");
  expect(screen.queryByRole("button", { name: clear })).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(7);
  fireEvent.change(input, { target: { value: "rana2" } });
  expect(screen.getByRole("listitem")).toHaveTextContent("Rana 2");
});
