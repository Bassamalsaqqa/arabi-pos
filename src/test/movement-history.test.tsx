import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HistoryDialog } from "@/features/products/components/StockDialogs";
import { downloadCsv } from "@/features/products/utils/catalogCsv";
import { movementCsv } from "@/features/products/utils/movementCsv";
import { I18nProvider } from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import type { Product, StockMovement } from "@/types";

const store = { id: "s", name: "Market", nameAr: "السوق", currency: "ILS" };
const product: Product = { id: "p", storeId: "s", name: "Water", price: 3.5, cost: 9, unit: "piece", active: true,
  categoryId: "c", trackStock: true, stockQty: 13, modifierGroupIds: [] };
const shortage: StockMovement = { id: "m", storeId: "s", productId: "p", productName: "Water", unit: "piece",
  referenceType: "stock_count", referenceId: "count-1", reason: "correction", delta: -1, balanceAfter: 13,
  createdAt: "2026-03-12T12:00:00Z", unitCostSnapshot: 2 };
const movements = vi.fn();
let role = "owner";
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ user: { role }, selectedStore: store, tenant: { isPractice: true } }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store }), useCurrency: () => "ILS" }));
vi.mock("@/features/products/utils/catalogCsv", async importOriginal => ({
  ...await importOriginal<typeof import("@/features/products/utils/catalogCsv")>(), downloadCsv: vi.fn(),
}));
vi.mock("@/services/api", () => ({ api: { products: { movements: (...args: unknown[]) => movements(...args),
  balance: async () => ({ stockQty: 13, unexplained: 0, missingSources: 0, net: 13, changes: {},
    incoming: 0, outgoing: 0, broken: 0, lost: 0, returnedDamaged: 0 }) } } }));

function mount(locale = "en") {
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><I18nProvider><HistoryDialog product={product} onClose={vi.fn()} /></I18nProvider></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  localStorage.removeItem("pos.locale");
  role = "owner";
  vi.clearAllMocks();
});

it.each(["ar", "en"] as const)("labels loaded pages and exports the original shortage in %s", async locale => {
  const ar = locale === "ar";
  movements.mockResolvedValueOnce([shortage, ...Array.from({ length: 49 }, (_, i) =>
    ({ ...shortage, id: String(i), referenceId: undefined, unitCostSnapshot: null }))]).mockResolvedValueOnce([]);
  mount(locale);
  expect(await screen.findByText("count-1")).toBeVisible();
  expect(screen.getByText(/2\.00/)).toBeVisible();
  expect(screen.getByText(ar ? /الحركات المحمّلة/ : /Loaded rows only/)).toBeVisible();
  const download = () => screen.getByRole("button", { name: /CSV/ });
  fireEvent.click(download());
  expect(downloadCsv).toHaveBeenCalledWith(expect.stringContaining("loaded-only,practice-only,s,p,Water,,m,2026-03-12T12:00:00Z,stock_count,count-1,correction,piece,-1.000,13.000,ILS,2.00"),
    "practice-only-movements-s-p-partial.csv");
  fireEvent.click(screen.getByRole("button", { name: dictionaries[locale]["figures.showMore"] }));
  await screen.findByText(ar ? /كل حركات/ : /All movements/);
  expect(movements).toHaveBeenLastCalledWith("p", "48");
  fireEvent.click(download());
  expect(downloadCsv).toHaveBeenLastCalledWith(expect.stringContaining("all-pages,practice-only"), "practice-only-movements-s-p.csv");
});

it("keeps references but hides extra costs and export for managers", async () => {
  role = "manager";
  movements.mockResolvedValueOnce([shortage]);
  mount();
  expect(await screen.findByText("count-1")).toBeVisible();
  expect(screen.queryByText(/2\.00/)).toBeNull();
  expect(screen.queryByRole("button", { name: /CSV/ })).toBeNull();
});

it("keeps signed quantities numeric and protects text, exact bases, zero and unknown", () => {
  const csv = movementCsv([
    { ...shortage, note: '=1,"2"', createdByName: " +SUM()", productName: "@water", unitCostSnapshot: null },
    { ...shortage, unitCostSnapshot: 0 },
    { ...shortage, delta: -0.125, unit: "kg", costRounded: true, unitCostSnapshot: 0.33, costBasis: { amount: 1, quantity: 3 } },
  ], "ILS", false, false);
  expect(csv).toContain("'@water");
  expect(csv).toContain(`ILS,,,,unknown,,' +SUM(),"'=1,""2"""`);
  expect(csv).toContain("ILS,0.00,,,unit");
  expect(csv).toContain("kg,-0.125,13.000,ILS,,1.00,3.000,basis");
});

it("rejects a different branch's page and recovers without exporting it", async () => {
  movements.mockResolvedValueOnce([{ ...shortage, storeId: "other", referenceId: "other-count" }])
    .mockResolvedValueOnce([shortage]);
  mount();
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("other-count")).toBeNull();
  expect(screen.queryByRole("button", { name: /CSV/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: dictionaries.en["common.retry"] }));
  expect(await screen.findByText("count-1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /CSV/ }));
  expect(downloadCsv).toHaveBeenCalledWith(expect.not.stringContaining("other-count"), "practice-only-movements-s-p.csv");
});
