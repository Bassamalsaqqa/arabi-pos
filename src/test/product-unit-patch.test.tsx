import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProductDialog } from "@/features/products/components/ProductDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { Product } from "@/types";

vi.mock("@/config/env", () => ({ runtimeConfig: { apiMode: "remote", apiBaseUrl: "/api/v1" } }));
vi.mock("@/services/authTokens", () => ({ authTokens: { get: () => "test" } }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));

const tea: Product = { id: "tea", storeId: "s", categoryId: "c", name: "Tea", nameAr: "شاي", active: true,
  price: 8, cost: 0.67, modifierGroupIds: [], trackStock: false, unit: "kg", stockQty: 0 };
const enter = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

describe.each(["en", "ar"])("serialized product edits in %s", locale => {
  const ar = locale === "ar";
  const save = () => screen.getByRole("button", { name: ar ? "حفظ" : "Save" });

  function open(product: Product, current = product) {
    vi.stubGlobal("React", React);
    localStorage.setItem("pos.locale", locale);
    const patches: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      if (url === "/api/v1/products/tea" && options.method === "PATCH") {
        const patch = JSON.parse(String(options.body));
        patches.push(patch);
        if (patch.expectedSaleUnit && patch.expectedSaleUnit !== current.unit) {
          return Response.json({ error: { code: "validation_failed", fields: { expectedSaleUnit: ["Changed"] } } }, { status: 422 });
        }
        return Response.json({ data: { ...current, ...patch } });
      }
      return Response.json({ data: url === "/api/v1/products?active=all" ? [current] : [] });
    });
    const onChanged = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><I18nProvider>
      <ProductDialog product={product} categories={[]} onChanged={onChanged} onClose={vi.fn()} />
    </I18nProvider></QueryClientProvider>);
    return { patches, onChanged };
  }

  it("blocks an old kg price after another editor switches to pieces, then reloads the new price", async () => {
    const { patches, onChanged } = open(tea, { ...tea, unit: "piece", price: 1 });
    enter("product-price", ar ? "٩" : "9");
    fireEvent.click(save());
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches).toStrictEqual([{ price: 9, expectedSaleUnit: "kg" }]);
    const reload = await screen.findByRole("button", { name: ar ? "إعادة تحميل المنتج" : "Reload product" });
    expect(save()).toBeDisabled();
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(reload);
    await waitFor(() => expect(document.getElementById("product-price")).toHaveValue("1.00"));
    expect(save()).toBeDisabled();
    enter("product-price", "2");
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(patches[1]).toStrictEqual({ price: 2, expectedSaleUnit: "piece" });
  });

  it.each([[0.125, 0], [5, 0], [5, 2]])("replaces hidden threshold %s with %s when resuming tracking", async (lowStockThreshold, entered) => {
    const { patches, onChanged } = open({ ...tea, unit: "piece", lowStockThreshold });
    fireEvent.click(screen.getByRole("switch", { name: ar ? "تتبع المخزون" : "Track stock" }));
    if (lowStockThreshold === 0.125) expect(save()).toBeDisabled();
    enter("product-threshold", ar && entered === 0 ? "٠" : String(entered));
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(patches).toStrictEqual([{ trackStock: true, lowStockThreshold: entered, expectedSaleUnit: "piece" }]);
  });
});
