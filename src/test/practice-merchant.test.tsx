import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessNotice } from "@/components/AccessNotice";
import { CsvExport } from "@/components/CsvExport";
import LoginPage from "@/features/auth/LoginPage";
import { ShiftReportDialog } from "@/features/cash-sessions/components/ShiftReportDialog";
import { CustomerPaymentReceiptDialog } from "@/features/customer-debts/components/CustomerPaymentReceiptDialog";
import { Receipt } from "@/features/pos/components/Receipt";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { CatalogTools } from "@/features/products/components/CatalogTools";
import { productsToCsv } from "@/features/products/utils/catalogCsv";
import { OnlineMenuSettings } from "@/features/settings/components/OnlineMenuSettings";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Order, StoreOnlineMenu } from "@/types";

const tenant = { companyCode: "sample", plan: "trial", isPractice: true as boolean | undefined };
const access = { mode: "full" };
const login = vi.fn();
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ tenant, access, login, restricted: access.mode === "restricted" }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));
vi.mock("@/app/StoreProvider", () => ({ useCurrency: () => "ILS", useStore: () => ({ store: { id: "shop", name: "Shop" } }) }));

const createdAt = "2026-12-29T08:00:00Z";
const order: Order = { id: "sale", storeId: "shop", receiptNumber: "S-1", cashierId: "staff", status: "completed",
  items: [], payments: [], subtotal: 8, total: 8, discount: 0, createdAt };
const published: StoreOnlineMenu = {
  available: true, enabled: true, revision: "one", slug: "sample", publicUrl: "https://example.test/sample",
  serviceModes: ["pickup"], schedule: {}, defaultLocale: "ar", timezone: "Asia/Hebron", availabilityOverride: "open",
  appearance: { primary: "#166534", accent: "#f59e0b", background: "#f4f6f2", surface: "#ffffff", text: "#172019" },
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  tenant.isPractice = true;
  access.mode = "full";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function mount(children: React.ReactNode, locale = "en", client = new QueryClient()) {
  localStorage.setItem("pos.locale", locale);
  return render(<QueryClientProvider client={client}><I18nProvider>{children}</I18nProvider></QueryClientProvider>);
}

function Destination() {
  const { pathname, search, state } = useLocation();
  return <output>{pathname + search + (state?.destination ?? "")}</output>;
}

it.each([
  [true, "sample", "owner", true, "/pos"],
  [true, "sample", "owner", false, "/select-store/pos"],
  [false, "sample", "owner", true, "/products?new=1"],
  [undefined, "sample", "owner", true, "/products?new=1"],
  [true, "other", "owner", true, "/reports"],
  [true, "sample", "cashier", true, "/reports"],
] as const)("uses authenticated practice %s, company %s, role %s and branch selection %s for setup", async (isPractice, companyCode, role, selected, path) => {
  login.mockResolvedValueOnce({ tenant: { ...tenant, isPractice, companyCode }, user: { role }, selectedStore: selected ? { id: "shop" } : null });
  mount(<MemoryRouter initialEntries={[{ pathname: "/login", search: "?setup=sample&owner=1&practice=1", state: { from: { pathname: "/reports" } } }]}>
    <Routes><Route path="/login" element={<LoginPage />} /><Route path="*" element={<Destination />} /></Routes>
  </MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fixture" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect((await screen.findByRole("status")).textContent).toBe(path);
});

for (const [locale, label] of [["ar", "تجربة فقط"], ["en", "Practice only"]]) {
  it("marks full access, restricted trading and sale/refund copies · " + locale, () => {
    mount(<><AccessNotice /><Receipt order={order} /><Receipt order={{ ...order, refundOfOrderId: "sale", total: -8 }} isReprint /></>, locale);
    expect(screen.getByTestId("practice-badge")).toHaveTextContent(label);
    const receipts = document.querySelectorAll("[data-receipt]");
    expect(receipts).toHaveLength(2);
    receipts.forEach(receipt => expect(receipt).toHaveTextContent(label));
    cleanup();
    access.mode = "restricted";
    mount(<AccessNotice />, locale);
    expect(screen.getByTestId("access-notice")).toContainElement(screen.getByTestId("practice-badge"));
    expect(screen.getByTestId("access-notice")).toHaveTextContent(locale === "ar" ? "البيع متوقف مؤقتًا" : "Trading paused");
  });

  it("prevents a cached live menu from exposing publication or sharing · " + locale, () => {
    const client = new QueryClient();
    client.setQueryData(["settings", "online-menu", "shop"], published);
    const load = vi.spyOn(api.store, "getOnlineMenu").mockResolvedValue(published);
    mount(<OnlineMenuSettings onDirty={vi.fn()} />, locale, client);
    expect(screen.getByText(locale === "ar" ? /المتجر التجريبي/ : /practice shops/)).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });
}

it("preserves a published showcase and an unmarked trial's receipts", async () => {
  tenant.isPractice = undefined;
  vi.spyOn(api.store, "getOnlineMenu").mockResolvedValue(published);
  mount(<><AccessNotice /><Receipt order={order} /><OnlineMenuSettings onDirty={vi.fn()} /></>);
  expect(await screen.findByRole("link")).toHaveAttribute("href", published.publicUrl);
  expect(screen.queryByText("Practice only")).toBeNull();
});

it.each([
  ["ar", "للأسفل", "للأعلى", "طباعة الإيصال"],
  ["en", "Down", "Top", "Print receipt"],
])("keeps paging linked to the receipt as it resizes · %s", (locale, down, top, print) => {
  const resize = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private update: () => void) {}
    observe(target: Element) { resize.set(target, this.update); }
    disconnect() { resize.clear(); }
  });
  const item = { id: "i", productId: "p", name: "Water", nameAr: "مياه", sku: "MKT-100", quantity: 1, unitPrice: 8, lineTotal: 8, modifiers: [] };
  mount(<ReceiptDialog order={{ ...order, items: [item] }} onClose={vi.fn()} />, locale);
  const region = screen.getByRole("region");
  expect(region.id).toBeTruthy();
  expect(screen.queryByRole("button", { name: down })).toBeNull();
  expect(screen.getByText("MKT-100").matches("td > div > bdi")).toBe(true);
  let height = 300;
  Object.defineProperties(region, { clientHeight: { get: () => height }, scrollHeight: { value: 556 } });
  act(() => resize.get(region.querySelector("[data-receipt]")!)!());
  expect(region).not.toContainElement(screen.getByRole("button", { name: print }));
  const page = screen.getByRole("button", { name: down });
  expect(page).toHaveAttribute("aria-controls", region.id);
  expect(region).not.toContainElement(page);
  fireEvent.click(page);
  expect(region.scrollTop).toBe(256);
  fireEvent.scroll(region);
  expect(page).toHaveAccessibleName(top);
  expect(page).toHaveAttribute("aria-controls", region.id);
  fireEvent.click(page);
  expect(region.scrollTop).toBe(0);
  fireEvent.scroll(region);
  expect(page).toHaveAccessibleName(down);
  height = 556;
  act(() => resize.get(region)!());
  expect(page).not.toBeInTheDocument();
});

it.each([false, true])("marks the printable customer payment with copy=%s and retains copy auditing", async copy => {
  const record = vi.spyOn(api.customerDebts, "reprint").mockResolvedValue({ ok: true });
  const print = vi.spyOn(window, "print").mockImplementation(() => {});
  mount(<CustomerPaymentReceiptDialog onClose={vi.fn()} receipt={{ copy,
    customer: { id: "c", name: "Guest", storeId: "shop", active: true, totalDebt: 0, storeCreditBalance: 0, paymentTermsDays: 0 },
    movement: { id: "m", customerId: "c", customerName: "Guest", storeId: "shop", type: "payment", amount: 8, createdAt },
  }} />);
  fireEvent.click(screen.getByRole("button", { name: "Print receipt" }));
  await waitFor(() => expect(print).toHaveBeenCalledOnce());
  expect(record).toHaveBeenCalledTimes(copy ? 1 : 0);
  const printed = document.querySelector("[data-receipt][data-printing]");
  expect(printed).toHaveTextContent("Practice only");
  if (copy) expect(printed).toHaveTextContent("Duplicate copy");
});

it("marks the shift report inside the thermal print area", async () => {
  vi.spyOn(api.cashSessions, "report").mockResolvedValue({
    session: { id: "drawer", storeId: "shop", status: "closed", openingFloat: 0, openedByUserId: "staff", openedAt: createdAt },
    events: [], stats: { blindClose: false, openingFloat: 0, orders: 1, refunds: 0, grossSales: 8, returns: 0, totalSales: 8,
      cashSales: 8, cardSales: 0, debtSales: 0, storeCreditSales: 0, collections: 0, expenses: 0, supplierPayments: 0,
      safeDrops: 0, payIns: 0, payOuts: 0, corrections: 0, expectedCash: 8, movementCount: 1 },
  });
  mount(<ShiftReportDialog id="drawer" onClose={vi.fn()} />, "ar");
  expect((await screen.findByText("تجربة فقط")).closest("[data-receipt]")).toBeInTheDocument();
});

it.each([
  [true, "sales.csv"], [true, "practice-only-sales.csv"], [false, "sales.csv"],
] as const)("keeps CSV data intact and marks the filename once for practice=%s and %s", async (practice, filename) => {
  vi.useFakeTimers();
  tenant.isPractice = practice;
  const content = new Blob(["total\n8.00"]);
  const createObjectURL = vi.fn<(data: Blob | MediaSource) => string>(() => "blob:fixture");
  vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  mount(<CsvExport choices={[{ label: "Summary", download: async () => ({ filename, content }) }]} />);
  await act(async () => { fireEvent.click(screen.getByRole("button")); });
  expect(click).toHaveBeenCalledOnce();
  expect(click.mock.contexts[0]).toHaveProperty("download", practice ? "practice-only-sales.csv" : "sales.csv");
  expect(createObjectURL.mock.calls[0][0]).toBe(content);
  vi.advanceTimersByTime(1000);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:fixture");
});

it.each([true, false, undefined])("names catalog exports by authenticated practice status (%s) without changing exact costs", async practice => {
  tenant.isPractice = practice;
  const products = [{ id: "p", storeId: "shop", name: "Coffee", categoryId: "c", price: 3, active: true,
    modifierGroupIds: [], cost: 0, costBasis: { amount: 4, quantity: 1000 } }];
  const categories = [{ id: "c", storeId: "shop", name: "Drinks", active: true, sortOrder: 1, color: "" }];
  const createObjectURL = vi.fn<(data: Blob) => string>(() => "blob:catalog");
  vi.stubGlobal("URL", class extends URL { static createObjectURL = createObjectURL; static revokeObjectURL = vi.fn(); });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  mount(<CatalogTools products={products} categories={categories} selected={[]} onChanged={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  expect(click).toHaveBeenCalledOnce();
  expect(click.mock.contexts[0]).toHaveProperty("download", practice ? "practice-only-catalog.csv" : "catalog.csv");
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(createObjectURL.mock.calls[0][0]);
  });
  const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  expect(csv).toBe(productsToCsv(products, categories));
  expect(csv).toContain("4.00,1000");
});
