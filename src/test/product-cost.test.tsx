import { signInCatalogManager } from "./demoCatalog";
import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductDialog } from "@/features/products/components/ProductDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import { productsApi } from "@/services/api/products";
import { products, STORE_ID } from "@/services/api/mockData";
import * as http from "@/services/http";
import { remoteProductsApi } from "@/services/api/products.remote";
import type { Product } from "@/types";

beforeEach(signInCatalogManager);

vi.mock("@/services/api", async () => ({
  api: { products: (await import("@/services/api/products")).productsApi, modifiers: { list: async () => [] } },
}));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));

const tea: Product = { id: "tea", storeId: STORE_ID, categoryId: "c", name: "Tea", nameAr: "شاي", active: true, price: 8,
  modifierGroupIds: [], trackStock: true, unit: "piece", stockQty: 3, cost: 0.33, costBasis: { amount: 1, quantity: 3 } };
const latest = { amount: 3.01, quantity: 9 };
const cost = () => document.getElementById("product-cost")!;
const price = () => document.getElementById("product-price")!;
const enter = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

function open(copy = false) {
  const onChanged = vi.fn();
  const update = vi.spyOn(productsApi, "update");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const editor = () => <QueryClientProvider client={client}><I18nProvider>
    <ProductDialog {...(copy ? { copyFrom: { ...products[0] } } : { product: { ...products[0] } })}
      categories={[]} onClose={vi.fn()} onChanged={onChanged} />
  </I18nProvider></QueryClientProvider>;
  const view = render(editor());
  return { update, onChanged, rerender: () => view.rerender(editor()) };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  products.unshift(structuredClone(tea));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
  products.shift();
});

describe.each(["en", "ar"])("single product cost in %s", locale => {
  const ar = locale === "ar";
  const save = () => screen.getByRole("button", { name: ar ? "حفظ" : "Save" });
  const review = () => screen.getByRole("button", { name: ar ? "عرض التكلفة الحالية" : "Show current cost" });
  beforeEach(() => { localStorage.setItem("pos.locale", locale); });

  const saleUnit = () => screen.getByLabelText(ar ? "وحدة البيع" : "Sale unit");
  const imported = () => {
    Object.assign(products[0], { unit: "kg", trackStock: false, stockQty: 0, cost: 0.67, costBasis: { amount: 1, quantity: 1.5 } });
    return open();
  };

  it.each(["expectedCost", "expectedSaleUnit"])("blocks old amounts after a concurrent unit change via %s", async field => {
    const { update, onChanged } = imported();
    enter(cost(), "2.50");
    Object.assign(products[0], { unit: "piece", cost: 0.67, costBasis: undefined, trackStock: true, lowStockThreshold: 3 });
    update.mockRejectedValueOnce(new http.ApiError(422, "validation_failed", "Changed", { [field]: ["Changed"] }));
    fireEvent.click(save());
    await screen.findByRole("alert");
    if (field === "expectedCost") fireEvent.click(review());
    const reload = () => screen.getByRole("button", { name: ar ? "إعادة تحميل المنتج" : "Reload product" });
    await waitFor(() => expect(reload()).toBeEnabled());
    expect(save()).toBeDisabled();
    expect(cost()).toBeDisabled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(update.mock.calls).toStrictEqual([["tea", { cost: 2.5, expectedSaleUnit: "kg",
      expectedCost: { amountCents: 100, quantityUnits: 1500 } }]]);
    vi.spyOn(productsApi, "list").mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(reload());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(ar ? /تعذّر/ : /Couldn’t reload/));
    expect(save()).toBeDisabled();
    fireEvent.click(reload());
    await waitFor(() => expect(saleUnit()).toHaveValue("piece"));
    expect(cost()).toHaveValue("0.67");
    expect(document.getElementById("product-threshold")).toHaveValue("3");
    expect(save()).toBeDisabled();
    enter(cost(), "1.20");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenLastCalledWith("tea", { cost: 1.2, expectedCost: 67, expectedSaleUnit: "piece" });
  });

  it("repairs an invalid legacy piece threshold without rewriting price or cost", async () => {
    products[0].lowStockThreshold = 0.125;
    const { update, onChanged } = open();
    expect(save()).toBeDisabled();
    enter(document.getElementById("product-threshold")!, "0");
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith("tea", { lowStockThreshold: 0, expectedSaleUnit: "piece" });
  });

  it("resumes tracking with the default threshold and opened sale unit", async () => {
    const { update, onChanged } = imported();
    fireEvent.click(screen.getByRole("switch", { name: ar ? "تتبع المخزون" : "Track stock" }));
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith("tea", { trackStock: true, lowStockThreshold: 0, expectedSaleUnit: "kg" });
  });

  it("re-sends a deliberate unchanged threshold with the tracked unit change", async () => {
    Object.assign(products[0], { stockQty: 0, lowStockThreshold: 2, costBasis: undefined });
    const { update, onChanged } = open();
    enter(saleUnit(), "box");
    expect(save()).toBeDisabled();
    enter(document.getElementById("product-threshold")!, "2");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith("tea", { unit: "box", lowStockThreshold: 2, expectedSaleUnit: "piece" });
  });

  it.each([0, 0.55, undefined])("requires a cost decision when duplicating a paid 4/1000 item, chosen %s", async value => {
    Object.assign(products[0], { cost: 0, costBasis: { amount: 4, quantity: 1000 } });
    const create = vi.spyOn(productsApi, "create").mockResolvedValue(tea);
    const { onChanged } = open(true);
    enter(screen.getByRole("textbox", { name: ar ? "الاسم" : "Name" }), ar ? "شاي أخضر" : "Green tea");
    expect(cost()).toHaveValue("");
    expect(screen.getByRole("dialog")).toHaveTextContent(/4\.00.*1000/);
    expect(save()).toBeDisabled();
    if (value === undefined) fireEvent.click(screen.getByLabelText(ar ? "التكلفة غير معروفة" : "Cost unknown"));
    else enter(cost(), String(value));
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(create.mock.calls[0][0]).toMatchObject({ cost: value, stockQty: 0 });
    expect(create.mock.calls[0][0]).not.toHaveProperty("costBasis");
  });

  it.each([0.67, 0, undefined])("requires deliberate entry of %s for each new unit, including the same rounded cents", async replacement => {
    const { update, onChanged } = imported();
    enter(saleUnit(), "box");
    expect(cost()).toHaveValue("");
    expect(save()).toBeDisabled();
    expect(cost()).toHaveAccessibleDescription(ar ? /الوحدة الجديدة/ : /new unit/i);
    enter(cost(), "2");
    enter(saleUnit(), "piece");
    expect(cost()).toHaveValue("");
    expect(save()).toBeDisabled();
    if (replacement === undefined) fireEvent.click(screen.getByLabelText(ar ? "التكلفة غير معروفة" : "Cost unknown"));
    else enter(cost(), ar && replacement ? "٠٫٦٧" : String(replacement));
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update.mock.calls).toStrictEqual([["tea", { unit: "piece", lowStockThreshold: 0, cost: replacement,
      expectedSaleUnit: "kg", expectedCost: { amountCents: 100, quantityUnits: 1500 } }]]);
  });

  it.each([false, true])("switches back to the original unit without replacing its cost (refreshed %s)", async refresh => {
    const { update, onChanged } = imported();
    enter(price(), "9");
    enter(saleUnit(), "piece");
    enter(cost(), "12");
    if (refresh) {
      for (const [amount, rounded] of [[1.01, 0.34], [1.04, 0.35]]) {
        Object.assign(products[0], { cost: rounded, costBasis: { amount, quantity: 3 } });
        fireEvent.click(save());
        fireEvent.click(await screen.findByRole("button", { name: ar ? "عرض التكلفة الحالية" : "Show current cost" }));
        expect(await screen.findByRole("status")).toHaveTextContent(String(amount));
        expect(cost()).toHaveValue("12");
      }
    }
    enter(saleUnit(), "kg");
    expect(cost()).toHaveValue(refresh ? "0.35" : "0.67");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenLastCalledWith("tea", { price: 9, expectedSaleUnit: "kg" });
  });

  it("holds the opening basis across rerenders and requires fresh review after each shipment", async () => {
    const { update, onChanged, rerender } = open();
    expect(document.documentElement.dir).toBe(ar ? "rtl" : "ltr");
    enter(cost(), ar ? "٢٫٥٠" : "2.50");
    products[0].costBasis = latest;
    rerender();
    fireEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(ar ? /تغيّرت التكلفة/ : /The cost changed/);
    expect(update).toHaveBeenCalledWith("tea", { cost: 2.5, expectedSaleUnit: "piece", expectedCost: { amountCents: 100, quantityUnits: 3000 } });
    expect(cost()).toHaveValue("2.50");
    enter(price(), "9");
    expect(save()).toBeDisabled();
    expect(products[0]).toMatchObject({ price: 8, costBasis: latest });
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(review());
    expect(await screen.findByRole("status")).toHaveTextContent(/3\.01.*9/);
    expect(screen.getByRole("status")).toHaveTextContent(/2\.50/);
    expect(update).toHaveBeenCalledTimes(1);
    products[0].costBasis = { amount: 1.99, quantity: 6 };
    fireEvent.click(save());
    await screen.findByRole("alert");
    expect(update).toHaveBeenLastCalledWith("tea", { price: 9, cost: 2.5, expectedSaleUnit: "piece", expectedCost: { amountCents: 301, quantityUnits: 9000 } });
    fireEvent.click(review());
    expect(await screen.findByRole("status")).toHaveTextContent(/1\.99.*6/);
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(products[0]).toMatchObject({ cost: 2.5, price: 9, costBasis: undefined });
    expect(products[0]).not.toHaveProperty("expectedCost");
  });

  it("retains a cleared cost and other edits through a failed refresh, then lets the operator keep the receipt", async () => {
    products[0].costBasis = undefined;
    const { update, onChanged } = open();
    enter(cost(), "");
    enter(price(), "10");
    products[0].costBasis = latest;
    fireEvent.click(save());
    await screen.findByRole("alert");
    expect(update).toHaveBeenCalledWith("tea", { price: 10, cost: undefined, expectedSaleUnit: "piece", expectedCost: 33 });
    vi.spyOn(productsApi, "list").mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(review());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(ar ? /تعذّر/ : /Couldn’t load/));
    expect(save()).toBeDisabled();
    expect(cost()).toHaveValue("");
    fireEvent.click(review());
    fireEvent.click(await screen.findByRole("button", { name: ar ? "الإبقاء على التكلفة الحالية" : "Keep current cost" }));
    expect(cost()).toHaveValue("0.33");
    expect(price()).toHaveValue("10");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenLastCalledWith("tea", { price: 10, expectedSaleUnit: "piece" });
    expect(products[0]).toMatchObject({ price: 10, costBasis: latest });
  });

  it("leaves an unedited cost out of a price change even after a newer receipt", async () => {
    const { update, onChanged } = open();
    products[0].cost = 4;
    products[0].costBasis = undefined;
    enter(price(), "10");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith("tea", { price: 10, expectedSaleUnit: "piece" });
    expect(products[0].cost).toBe(4);
  });

  it("distinguishes an unknown cost from zero", async () => {
    products[0].cost = products[0].costBasis = undefined;
    const { update, onChanged } = open();
    enter(cost(), "0");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(update).toHaveBeenCalledWith("tea", { cost: 0, expectedSaleUnit: "piece", expectedCost: null });
    expect(products[0].cost).toBe(0);
  });
});

it("rejects unreviewed replacements, stale clears and mixed patches while preserving echoes and retries", async () => {
  const edit = { cost: 1, price: 20 };
  expect(() => productsApi.update("tea", edit)).toThrow(http.ApiError);
  await productsApi.update("tea", { cost: 0.33, price: 9 });
  expect(products[0]).toMatchObject({ price: 9, costBasis: tea.costBasis });
  const reviewed = { ...edit, expectedCost: { amountCents: 100, quantityUnits: 3000 } };
  await productsApi.update("tea", reviewed);
  await productsApi.update("tea", reviewed);
  expect(() => productsApi.update("tea", { ...reviewed, price: 7 })).toThrow(http.ApiError);
  expect(() => productsApi.update("tea", { cost: undefined, expectedCost: 33, price: 7 })).toThrow(http.ApiError);
  expect(products[0]).toMatchObject({ cost: 1, price: 20 });
  await productsApi.update("tea", { cost: undefined, expectedCost: 100 });
  expect(() => productsApi.update("tea", { ...edit, expectedCost: 0 })).toThrow(http.ApiError);
  expect(() => productsApi.update("tea", edit)).toThrow(http.ApiError);
  expect(products[0].cost).toBeUndefined();
});

it("sends explicit null separately from the reviewed cost and omits both on unrelated remote patches", async () => {
  const send = vi.spyOn(http, "apiRequest").mockResolvedValue(tea);
  const expectedCost = { amountCents: 100, quantityUnits: 3000 };
  await remoteProductsApi.update("tea", { cost: undefined, expectedCost });
  await remoteProductsApi.update("tea", { cost: 0, expectedCost: null });
  await remoteProductsApi.update("tea", { price: 10 });
  expect(send.mock.calls.map(([, options]) => options?.body)).toStrictEqual([
    { cost: null, expectedCost }, { cost: 0, expectedCost: null }, { price: 10 },
  ]);
});
