import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogImportDialog } from "@/features/products/components/CatalogImportDialog";
import { I18nProvider } from "@/i18n/I18nProvider";
import { categories, products, STORE_ID } from "@/services/api/mockData";
import { SESSION_KEYS } from "@/services/session";

vi.mock("@/services/api", async () => ({ api: { products: (await import("@/services/api/products")).productsApi } }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS" }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));

const category = categories.find(c => c.storeId === STORE_ID && c.active)!;

beforeEach(() => {
  vi.stubGlobal("React", React);
  localStorage.setItem(SESSION_KEYS.user, "u_ak_owner");
  products.unshift({ id: "tea", storeId: STORE_ID, categoryId: category.id, name: "Tea", sku: "CSV-TEA",
    active: true, price: 8, modifierGroupIds: [], unit: "piece", cost: 0.33, costBasis: { amount: 1, quantity: 3 } });
});

afterEach(() => {
  cleanup();
  products.shift();
  localStorage.removeItem(SESSION_KEYS.user);
  localStorage.removeItem("pos.locale");
  vi.unstubAllGlobals();
});

describe.each(["en", "ar"])("CSV purchase cost in %s", locale => {
  const ar = locale === "ar";
  const preview = () => screen.getByRole("button", { name: ar ? "معاينة" : "Preview" });
  const apply = () => screen.getByRole("button", { name: ar ? "تنفيذ الاستيراد" : "Apply import" });

  async function open(cost = "2.00") {
    localStorage.setItem("pos.locale", locale);
    const onChanged = vi.fn();
    render(<I18nProvider>
      <CatalogImportDialog categories={[category]} onClose={vi.fn()} onChanged={onChanged} />
    </I18nProvider>);
    const csv = `name,category,price,sku,Invoice\nTea,${category.name},8,CSV-TEA,${cost}`;
    const file = new File([csv], "tea.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText(ar ? "ملف المنتجات" : "Product file"), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Invoice"), { target: { value: "cost" } });
    fireEvent.click(preview());
    await screen.findByRole("listitem");
    return onChanged;
  }

  it("shows the retained shipment when the file echoes the rounded cost", async () => {
    await open("0.33");
    expect(document.documentElement.dir).toBe(ar ? "rtl" : "ltr");
    expect(screen.getByRole("listitem")).toHaveTextContent(ar ? /التكلفة الحالية.*1\.00.*3 قطعة/ : /Current cost.*1\.00.*3 Piece/);
    expect(screen.queryByText(/0\.33/)).not.toBeInTheDocument();
  });

  it("keeps the file, mapping and update policy but requires review of the newer shipment before applying", async () => {
    const onChanged = await open();
    const row = screen.getByRole("listitem");
    expect(row).toHaveTextContent(ar ? /التكلفة الحالية.*1\.00.*3 قطعة/ : /Current cost.*1\.00.*3 Piece/);
    expect(row).toHaveTextContent(ar ? /التكلفة التي أدخلتها.*2\.00/ : /Your cost.*2\.00/);
    const latest = { amount: 3.01, quantity: 9 };
    products[0].costBasis = latest;
    fireEvent.click(apply());
    expect(await screen.findByRole("alert")).toHaveTextContent(ar ? /راجع المعاينة مجدداً/ : /Preview the file again/);
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(screen.getByText("tea.csv")).toBeVisible();
    expect(screen.getByLabelText("Invoice")).toHaveValue("cost");
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.click(preview());
    const fresh = await screen.findByRole("listitem");
    expect(fresh).toHaveTextContent(ar ? /التكلفة الحالية.*3\.01.*9 قطعة/ : /Current cost.*3\.01.*9 Piece/);
    expect(fresh).toHaveTextContent(/2\.00/);
    expect(products[0]).toMatchObject({ cost: 0.33, costBasis: latest });
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(apply());
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
    expect(products[0]).toMatchObject({ cost: 2, costBasis: undefined });
  });
});
