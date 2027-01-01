import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import ProductsPage from "@/features/products/ProductsPage";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Product } from "@/types";

vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ selectedStore: { id: "s" } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: null }), useCurrency: () => "ILS" }));
vi.mock("@/services/api", () => ({ api: {
  products: { list: vi.fn() }, categories: { list: async () => [] },
} }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

it("hides recently cached stock on mount and on window return, including a failed refresh", async () => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "en");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30000, retry: false, refetchOnWindowFocus: false } } });
  const product: Product = { id: "p", storeId: "s", categoryId: "c", name: "Beans", price: 1,
    modifierGroupIds: [], active: true, trackStock: true, stockQty: 7 };
  client.setQueryData(["products", "catalog", "s"], [product]);
  client.setQueryData(["categories"], []);
  let reply!: (products: Product[]) => void;
  vi.mocked(api.products.list).mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([{ ...product, stockQty: 10 }]);
  render(<MemoryRouter><QueryClientProvider client={client}><I18nProvider><ProductsPage /></I18nProvider></QueryClientProvider></MemoryRouter>);
  expect(screen.getByText("Loading…")).toBeVisible();
  expect(screen.getByText(/^7\b/)).not.toBeVisible();
  reply([{ ...product, stockQty: 9 }]);
  await waitFor(() => expect(screen.getByText(/^9\b/)).toBeVisible());
  fireEvent(window, new Event("blur"));
  fireEvent(window, new Event("focus"));
  const alert = await screen.findByRole("alert");
  expect(screen.getByText(/^9\b/)).not.toBeVisible();
  fireEvent.click(alert.querySelector("button")!);
  await waitFor(() => expect(screen.getByText(/^10\b/)).toBeVisible());
});
