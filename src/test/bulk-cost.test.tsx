import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BulkDialog } from "@/features/products/components/BulkDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";
import type { Product } from "@/types";

const bulkUpdate = vi.hoisted(() => vi.fn());
vi.mock("@/services/api", () => ({ api: { products: { bulkUpdate } } }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));

const product: Product = { id: "tea", storeId: "s", categoryId: "c", name: "Tea", active: true, price: 8,
  modifierGroupIds: [], trackStock: true, unit: "piece", stockQty: 3, cost: 0.33, costBasis: { amount: 1, quantity: 3 } };

function open(row: Product, operation = "adjust_cost_percent") {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider>
    <BulkDialog selected={[row]} onClose={vi.fn()} onChanged={vi.fn()} />
  </I18nProvider></QueryClientProvider>);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: operation } });
  return (value: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

describe.each(["en", "ar"])("bulk cost preview in %s", locale => {
  const save = () => screen.getByRole("button", { name: locale === "ar" ? "حفظ" : "Save" });
  beforeEach(() => {
    vi.stubGlobal("React", React);
    localStorage.setItem("pos.locale", locale);
    bulkUpdate.mockReset().mockResolvedValue([]);
  });

  it("retains the receipt at zero percent and doubles the exact cost before rounding", async () => {
    const enter = open(product);
    enter("0");
    expect(save()).toBeDisabled();
    expect(screen.getAllByText(/1\.00/)).toHaveLength(2);
    enter(locale === "ar" ? "١٠٠" : "100");
    expect(screen.getByText(/0\.67/)).toBeVisible();
    expect(screen.getByText(/1\.00/)).toBeVisible();
    fireEvent.click(save());
    await waitFor(() => expect(bulkUpdate).toHaveBeenCalledWith({ operation: "adjust_cost_percent", value: 100,
      productIds: ["tea"], expectedSaleUnits: { tea: "piece" }, expectedValues: { tea: { amountCents: 100, quantityUnits: 3000 } } }));
  });

  it.each(["adjust_cost_percent", "set_cost"])("previews an explicit zero using %s", async operation => {
    const value = operation === "set_cost" ? 0 : -100;
    open({ ...product, cost: 0, costBasis: { amount: 0.01, quantity: 6 } }, operation)(String(value));
    expect(screen.getByText(/0\.01/)).toBeVisible();
    expect(screen.getByText(/0\.00/)).toBeVisible();
    fireEvent.click(save());
    await waitFor(() => expect(bulkUpdate).toHaveBeenCalledWith({ operation, value, productIds: ["tea"], expectedSaleUnits: { tea: "piece" },
      expectedValues: { tea: { amountCents: 1, quantityUnits: 6000 } } }));
  });

  it("keeps a rejected preview visible and prevents another stale save", async () => {
    bulkUpdate.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Stale", { expectedValues: ["Changed"] }));
    open(product)("100");
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(locale === "ar" ? /تغيّر أحد المنتجات/ : /A product changed/);
    expect(screen.getByText(/0\.67/)).toBeVisible();
    expect(save()).toBeDisabled();
    expect(bulkUpdate).toHaveBeenCalledTimes(1);
  });

  it("keeps the cent-only request for ordinary costs", async () => {
    open({ ...product, costBasis: undefined })("100");
    expect(screen.getByText(/0\.66/)).toBeVisible();
    fireEvent.click(save());
    await waitFor(() => expect(bulkUpdate).toHaveBeenCalledWith({ operation: "adjust_cost_percent", value: 100,
      productIds: ["tea"], expectedSaleUnits: { tea: "piece" }, expectedValues: { tea: 33 } }));
  });

  it("allows the maximum supported result and blocks overflow", () => {
    const enter = open({ ...product, cost: 5000000000, costBasis: { amount: 9999999999.99, quantity: 2 } });
    enter("100");
    expect(save()).toBeEnabled();
    expect(screen.getAllByText(/9,999,999,999\.99/)).toHaveLength(2);
    enter("100.01");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(save()).toBeDisabled();
  });
});
