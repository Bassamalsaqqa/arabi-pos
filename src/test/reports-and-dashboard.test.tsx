import { refreshMerchantReads } from "@/hooks/merchantReads";
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StoreProvider } from "@/app/StoreProvider";
import DashboardPage from "@/features/dashboard/DashboardPage";
import ReportsPage from "@/features/reports/ReportsPage";
import { SalesChart } from "@/features/reports/components/SalesChart";
import { TenderMixCard } from "@/features/reports/components/TenderMixCard";
import { I18nProvider } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { makeSettings } from "@/services/api/mockData";
import type { DailySalesSummary, SalesRangeReport, Store } from "@/types";

let mockAbilities: string[] = ["*"];
let mockRole: "owner" | "manager" | "cashier" = "owner";

vi.mock("@/app/AuthProvider", () => ({
  useAuth: () => ({
    selectedStore: { id: "shop" },
    user: { id: "u1", role: mockRole },
    abilities: mockAbilities,
  }),
}));

vi.mock("@/services/api", () => ({
  api: {
    store: { getCurrentStore: vi.fn() },
    reports: {
      daily: vi.fn(),
      exceptions: vi.fn(),
      range: vi.fn(),
      entries: vi.fn(),
      rangeCsv: vi.fn(),
      accountantCsv: vi.fn(),
    },
    orders: { page: vi.fn() },
    cashSessions: { current: vi.fn(), stats: vi.fn() },
  },
}));

const DAY = "2026-12-29";
const AS_OF = "2026-12-29T12:00:00Z";

function makeStore(locale: "en" | "ar" = "en"): Store {
  const settings = makeSettings("Saha Café", "Cafe", locale);
  settings.localization.timezone = "Asia/Hebron";
  settings.operations.ownerQuestions = false;
  return { id: "shop", name: "Saha Café", nameAr: "مقهى الساحة", currency: "ILS", settings };
}

function makeReport(overrides: Partial<SalesRangeReport> = {}): SalesRangeReport {
  return {
    asOf: AS_OF,
    range: { from: DAY, to: DAY, days: 1 },
    current: { activeProducts: 12, customerDebt: 210, outstandingBills: 150, lowStock: 2 },
    summary: {
      netSales: 1840,
      grossSales: 1900,
      orderCount: 76,
      averageOrderValue: 25,
      discountAmount: 20,
      refundAmount: 40,
      refundCount: 2,
      voidAmount: 0,
      voidCount: 0,
      priorVoidAmount: 0,
      expenseAmount: 100,
      expenseCount: 1,
      collectionCount: 0,
      supplierPaymentCount: 0,
      cashReceived: 1120,
      cashReturned: 40,
      creditRedeemed: 0,
      creditIssued: 0,
      debtAdded: 210,
      debtReturned: 0,
      collections: 0,
      cashCollected: 0,
      cardCollected: 0,
      transferCollected: 0,
      unclassifiedCollected: 0,
      supplierPayments: 0,
      costLines: 10,
      costKnownLines: 8,
      grossMargin: null,
      inventoryLosses: 0,
      estimatedProfitAfterLosses: null,
      estimatedProfit: null,
    },
    comparison: {
      range: { from: "2026-12-28", to: "2026-12-28", days: 1 },
      summary: {
        netSales: 1500,
        grossSales: 1500,
        orderCount: 60,
        averageOrderValue: 25,
        discountAmount: 0,
        refundAmount: 0,
        refundCount: 0,
        voidAmount: 0,
        voidCount: 0,
        priorVoidAmount: 0,
        expenseAmount: 0,
        expenseCount: 0,
        collectionCount: 0,
        supplierPaymentCount: 0,
        cashReceived: 1000,
        cashReturned: 0,
        creditRedeemed: 0,
        creditIssued: 0,
        debtAdded: 0,
        debtReturned: 0,
        collections: 0,
        cashCollected: 0,
        cardCollected: 0,
        transferCollected: 0,
        unclassifiedCollected: 0,
        supplierPayments: 0,
        costLines: 0,
        costKnownLines: 0,
        grossMargin: null,
        inventoryLosses: 0,
        estimatedProfitAfterLosses: null,
        estimatedProfit: null,
      },
      changes: {} as SalesRangeReport["comparison"]["changes"],
    },
    payments: [
      { method: "cash", amount: 1120 },
      { method: "card", amount: 510 },
      { method: "debt", amount: 210 },
      { method: "store_credit", amount: 0 },
    ],
    products: [{ id: "p1", name: "Coffee", nameAr: "قهوة", unit: "piece", quantity: 20, sales: 120, margin: 60 }],
    categories: [{ id: "c1", name: "Drinks", nameAr: "مشروبات", unit: "piece", quantity: 20, sales: 120, margin: null }],
    hours: [
      { hour: "08:00", sales: 175, orders: 10 },
      { hour: "10:00", sales: 310, orders: 15 },
    ],
    cashiers: [{ cashierId: "u1", name: "Sara", sales: 1840, orders: 76, refunds: 2, discountAmount: 20 }],
    discounts: [{ reasonCode: "loyalty", amount: 20, count: 1 }],
    exceptions: {
      items: [
        {
          id: "ex-1",
          type: "negative_stock",
          severity: "high",
          entityId: "p-neg",
          label: "Milk",
          nameAr: "حليب",
          unit: "liter",
          value: -2.5,
          scope: "current",
        },
        {
          id: "ex-2",
          type: "overdue_bill",
          severity: "high",
          entityId: "b-1",
          label: "Al Balad Mills",
          value: 150,
          scope: "current",
        },
      ],
      counts: { high: 2, medium: 0, total: 2 },
    },
    ...overrides,
  };
}

function makeDaily(report: SalesRangeReport): DailySalesSummary {
  return {
    date: DAY,
    asOf: AS_OF,
    summary: report.summary,
    current: report.current,
    totalSales: report.summary.netSales,
    totalOrders: report.summary.orderCount,
    totalCash: report.summary.cashReceived,
    totalCard: 510,
    totalDebt: 210,
    totalCredit: 0,
    totalDiscount: 20,
    totalExpenses: report.summary.expenseAmount,
    inventoryLosses: report.summary.inventoryLosses,
    estimatedProfitAfterLosses: report.summary.estimatedProfitAfterLosses,
    estimatedProfit: null,
    topProducts: [{ productId: "p1", name: "Coffee", nameAr: "قهوة", unit: "piece", quantity: 20, total: 120 }],
    discountBreakdown: [],
  };
}

function mount(node: React.ReactNode, route = "/", locale: "en" | "ar" = "en") {
  localStorage.setItem("pos.locale", locale);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.mocked(api.store.getCurrentStore).mockResolvedValue(makeStore(locale));
  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <StoreProvider>{node}</StoreProvider>
        </I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...view, queryClient };
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  mockAbilities = ["*"];
  mockRole = "owner";
  vi.mocked(api.cashSessions.current).mockResolvedValue({
    id: "sess-1",
    storeId: "shop",
    openedByUserId: "u1",
    openedAt: "2026-12-29T06:00:00Z",
    openingFloat: 200,
    status: "open",
  });
  vi.mocked(api.cashSessions.stats).mockResolvedValue({
    blindClose: false,
    expectedCash: 1280,
    orders: 76,
    refunds: 2,
    grossSales: 1900,
    returns: 40,
    totalSales: 1840,
    cashSales: 1120,
    cardSales: 510,
    debtSales: 210,
    storeCreditSales: 0,
    openingFloat: 200,
    collections: 0,
    expenses: 100,
    supplierPayments: 0,
    safeDrops: 0,
    payIns: 0,
    payOuts: 0,
    corrections: 0,
    movementCount: 10,
  });
  vi.mocked(api.orders.page).mockResolvedValue({ rows: [], control: null, nextCursor: null });
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("pos.locale");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("SalesChart", () => {
  it.each([0, 100])("leaves a zero period unfilled beside %i in both layouts", other => {
    const { container } = mount(<SalesChart title="Sales" data={[
      { key: "start", label: "09:00", value: 0 },
      { key: "end", label: "10:00", value: other },
    ]} emptyMessage="No sales" />, "/reports", "en");
    const bars = container.querySelectorAll("button span[style]");
    expect(Array.from(bars).some(bar => (bar as HTMLElement).style.width === "0%")).toBe(true);
    expect(Array.from(bars).some(bar => (bar as HTMLElement).style.height === "0rem")).toBe(true);
  });

  it("supports interactive selection, readout updates, and semantic table toggle", () => {
    mount(
      <SalesChart
        title="Sales by hour"
        data={[
          { key: "h1", label: "08:00", fullLabel: "Hour 08:00", value: 175, detail: "10 sales" },
          { key: "h2", label: "10:00", fullLabel: "Hour 10:00", value: -25, detail: "1 return" },
        ]}
        emptyMessage="No data"
      />,
      "/reports",
      "en",
    );

    // Negative period note is surfaced explicitly
    expect(screen.getByText(/Some periods are net negative/i)).toBeVisible();

    // Vertical chart buttons update selection readout via click
    const group = screen.getAllByRole("group", { name: "Sales by hour" })[0];
    const buttons = within(group).getAllByRole("button");
    fireEvent.click(buttons[0]);
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Hour 08:00");
    expect(screen.getByRole("status")).toHaveTextContent("175.00");

    // Keyboard navigation moves selection
    fireEvent.keyDown(buttons[0], { key: "ArrowRight" });
    expect(screen.getByRole("status")).toHaveTextContent("Hour 10:00");
    expect(screen.getByRole("status")).toHaveTextContent(/-.*25\.00/);

    // Switch to accessible data table view
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const table = screen.getByRole("table", { name: "Sales by hour" });
    expect(table).toBeVisible();
    expect(within(table).getByText("Hour 08:00")).toBeVisible();
    expect(within(table).getByText(/Negative/)).toBeVisible();
  });

  it("moves forward with ArrowLeft in RTL Arabic layout", () => {
    mount(
      <SalesChart
        title="المبيعات حسب الساعة"
        data={[
          { key: "h1", label: "08:00", fullLabel: "الساعة 08:00", value: 100 },
          { key: "h2", label: "10:00", fullLabel: "الساعة 10:00", value: 250 },
        ]}
        emptyMessage="لا توجد بيانات"
      />,
      "/reports",
      "ar",
    );

    const group = screen.getAllByRole("group", { name: "المبيعات حسب الساعة" })[0];
    const buttons = within(group).getAllByRole("button");
    fireEvent.click(buttons[0]);
    expect(screen.getByRole("status")).toHaveTextContent("الساعة 08:00");
    fireEvent.keyDown(buttons[0], { key: "ArrowLeft" });
    expect(screen.getByRole("status")).toHaveTextContent("الساعة 10:00");
    expect(screen.getByRole("status")).toHaveTextContent("250.00");
  });

  it("renders honest empty message without inventing points", () => {
    mount(<SalesChart title="Sales by hour" data={[]} emptyMessage="No sales breakdown" />, "/reports", "en");
    expect(screen.getByText("No sales breakdown")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Table" })).toBeNull();
  });
});

describe("TenderMixCard", () => {
  it("labels negative net tenders clearly and hides receipt links without pos.sell", () => {
    mockAbilities = ["reports.read"];
    const report = makeReport({
      payments: [
        { method: "cash", amount: -15 },
        { method: "card", amount: 50 },
      ],
    });
    mount(<TenderMixCard report={report} />, "/reports", "en");
    expect(screen.getByText("Net negative")).toBeVisible();
    expect(screen.queryByRole("link", { name: /View receipts/i })).toBeNull();
  });
});

describe("ReportsPage", () => {
  it.each(["en", "ar"] as const)("explains the exported sale and applied cash in %s", async locale => {
    const report = makeReport();
    Object.assign(report.summary, { grossSales: 90, netSales: 90, cashReceived: 90, discountAmount: 10, refundAmount: 0, refundCount: 0 });
    vi.mocked(api.reports.range).mockResolvedValue(report);
    mount(<ReportsPage />, `/reports?from=${DAY}&to=${DAY}`, locale);
    await screen.findAllByText(/90\.00/);
    expect(screen.queryByText(/grossSales|cashReceived|after discounts|بعد الخصم/)).toBeNull();
    const trigger = screen.getByRole("button", { name: locale === "en" ? "Export" : "تصدير" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    const summary = await screen.findByRole("menuitem", { name: locale === "en" ? "Sales summary" : "ملخص المبيعات" });
    expect(summary).toHaveAccessibleDescription(locale === "en"
      ? /after discounts.*Net sales also deduct returns.*excludes change/ : /بعد الخصم.*المرتجعات.*بعد ردّ الباقي/);
    expect(summary).toHaveAccessibleDescription(locale === "en" ? /second.*net inventory losses/ : /الثاني.*صافي خسائر المخزون/);
    expect(screen.getByRole("menu")).not.toHaveTextContent(/grossSales|cashReceived|estimatedProfit/);
    expect(screen.getAllByText(/90\.00/).length).toBeGreaterThanOrEqual(2);
  });

  it("falls back to the tender breakdown when hourly series is empty and avoids <details>", async () => {
    const report = makeReport({ hours: [] });
    vi.mocked(api.reports.range).mockResolvedValue(report);

    const { container } = mount(<ReportsPage />, `/reports?from=${DAY}&to=${DAY}`, "en");
    await waitFor(() => expect(screen.getByRole("heading", { name: "How customers paid" })).toBeVisible());
    expect(screen.queryByText("Sales by category")).toBeNull();

    // Missing-cost suppression preserved
    expect(screen.getByText(/Cost or return records are incomplete/i)).toBeVisible();

    // Explicit toggle button instead of legacy <details> disclosure triangle or chevron arrows
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector(".lucide-chevron-right")).toBeNull();
    expect(container.querySelector(".lucide-chevron-down")).toBeNull();
    const detailsBtn = screen.getByRole("button", { name: "Details" });
    expect(detailsBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(detailsBtn);
    expect(detailsBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Sales on account")).toBeVisible();
  });

  it("respects permissions by withholding unauthorized drill-through links", async () => {
    mockAbilities = ["reports.read"];
    vi.mocked(api.reports.range).mockResolvedValue(makeReport());
    mount(<ReportsPage />, `/reports?from=${DAY}&to=${DAY}`, "en");

    await waitFor(() => expect(screen.getByText("Al Balad Mills")).toBeVisible());
    expect(screen.queryByRole("link", { name: /Al Balad Mills/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /Milk/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /View receipts/i })).toBeNull();
  });
});

describe("DashboardPage", () => {
  it("renders drawer readiness and real open exceptions before sales summary in Arabic", async () => {
    const report = makeReport();
    vi.mocked(api.reports.daily).mockResolvedValue(makeDaily(report));
    vi.mocked(api.reports.exceptions).mockResolvedValue(report.exceptions);

    vi.mocked(api.reports.range).mockClear();
    mount(<DashboardPage />, "/", "ar");
    await waitFor(() => expect(screen.getByText("يحتاج متابعة الآن")).toBeVisible());
    expect(api.reports.exceptions).toHaveBeenCalledWith(vi.mocked(api.reports.daily).mock.calls.at(-1)?.[0], expect.any(AbortSignal));
    expect(api.reports.range).not.toHaveBeenCalled();


    const readiness = screen.getByLabelText("جاهزية الصندوق");
    expect(readiness).toHaveTextContent("الصندوق مفتوح");
    expect(readiness).toHaveTextContent("1,280.00");

    // Exceptions precede sales details in document order
    const exceptionsHeading = screen.getByText("يحتاج متابعة الآن");
    const recentHeading = screen.getByText("أحدث الفواتير");
    expect(
      exceptionsHeading.compareDocumentPosition(recentHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows drawer status unavailable with retry on cash session error instead of fake zero", async () => {
    const report = makeReport({ exceptions: { items: [], counts: { high: 0, medium: 0, total: 0 } } });
    vi.mocked(api.reports.daily).mockResolvedValue(makeDaily(report));
    vi.mocked(api.reports.exceptions).mockResolvedValue(report.exceptions);
    vi.mocked(api.cashSessions.current).mockRejectedValue(new Error("offline"));

    mount(<DashboardPage />, "/", "en");
    await waitFor(() => expect(screen.getByText("Drawer status unavailable")).toBeVisible());
    expect(within(screen.getByLabelText("Drawer readiness")).getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("shows exceptions unavailable with retry when the alerts request fails", async () => {
    const report = makeReport();
    vi.mocked(api.reports.daily).mockResolvedValue(makeDaily(report));
    vi.mocked(api.reports.exceptions).mockRejectedValue(new Error("network"));

    mount(<DashboardPage />, "/", "en");
    await waitFor(() =>
      expect(within(screen.getByLabelText("For review")).getByRole("button", { name: "Try again" })).toBeVisible(),
    );
  });

  it("hides expected cash in blind close mode", async () => {
    const report = makeReport({ exceptions: { items: [], counts: { high: 0, medium: 0, total: 0 } } });
    vi.mocked(api.reports.daily).mockResolvedValue(makeDaily(report));
    vi.mocked(api.reports.exceptions).mockResolvedValue(report.exceptions);
    vi.mocked(api.cashSessions.stats).mockResolvedValue({
      blindClose: true,
      expectedCash: null,
      orders: null,
      refunds: null,
      grossSales: null,
      returns: null,
      totalSales: null,
      cashSales: null,
      cardSales: null,
      debtSales: null,
      storeCreditSales: null,
      openingFloat: null,
      collections: null,
      expenses: null,
      supplierPayments: null,
      safeDrops: null,
      payIns: null,
      payOuts: null,
      corrections: null,
      movementCount: null,
    });

    mount(<DashboardPage />, "/", "en");
    await waitFor(() => expect(screen.getByLabelText("Drawer readiness")).toHaveTextContent("Revealed after closing"));
  });
});

it.each(["write", "return"])("hides cached figures after a %s and ignores a superseded read", async mode => {
  const range = vi.mocked(api.reports.range);
  range.mockResolvedValue(makeReport());
  const { queryClient } = mount(<ReportsPage />, `/reports?from=${DAY}&to=${DAY}`);
  await screen.findByText("Al Balad Mills");
  const refresh = () => {
    if (mode === "write") refreshMerchantReads(queryClient);
    else fireEvent(document, new Event("visibilitychange"));
  };
  let finish!: (report: SalesRangeReport) => void;
  range.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  refresh();
  await waitFor(() => expect(screen.queryByText("Al Balad Mills")).toBeNull());
  expect(screen.getByText("Loading…")).toBeVisible();
  const fresh = makeReport();
  fresh.exceptions.items[1].label = "Updated supplier";
  range.mockResolvedValue(fresh);
  refresh();
  await screen.findByText("Updated supplier");
  finish(makeReport());
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(screen.queryByText("Al Balad Mills")).toBeNull();
});

describe("Profit after inventory losses and expenses", () => {
  it.each(["ar", "en"] as const)("shows bakery and busy-day estimates on dashboard and reports · %s", async locale => {
    const ar = locale === "ar";
    const title = ar ? "الربح التقديري" : "Estimated profit";
    const result = ar ? "الربح التقديري بعد خسائر المخزون والمصروفات" : "Estimated profit after inventory losses and expenses";
    const loss = ar ? "صافي خسائر المخزون" : "Net inventory losses";
    const bakery = makeReport();
    Object.assign(bakery.summary, { grossMargin: 11.25, expenseAmount: 0, estimatedProfit: 11.25,
      inventoryLosses: 3.75, estimatedProfitAfterLosses: 7.5, costKnownLines: 10 });
    vi.mocked(api.reports.daily).mockResolvedValue(makeDaily(bakery));
    vi.mocked(api.reports.exceptions).mockResolvedValue(bakery.exceptions);
    const dashboard = mount(<DashboardPage />, "/", locale);
    const today = within(await screen.findByRole("region", { name: title }));
    expect(today.getByText(loss).closest("li")).toHaveTextContent("3.75");
    expect(today.getByText(result).closest("li")).toHaveTextContent("7.50");
    dashboard.unmount();

    const market = makeReport();
    Object.assign(market.summary, { grossMargin: 20.2, expenseAmount: 0, estimatedProfit: 20.2,
      inventoryLosses: 11, estimatedProfitAfterLosses: 9.2, costKnownLines: 10 });
    vi.mocked(api.reports.range).mockResolvedValue(market);
    mount(<ReportsPage />, "/reports?from=2026-12-01&to=" + DAY, locale);
    const range = within(await screen.findByRole("region", { name: title }));
    expect(range.getByText(loss).closest("li")).toHaveTextContent("11.00");
    expect(range.getByText(result).closest("li")).toHaveTextContent("9.20");
    expect(range.getByText(ar ? "مجمل الربح التقديري" : "Estimated gross profit").closest("li")).toHaveTextContent("20.20");
  });

  it.each([null, undefined])("withholds legacy profit for unknown or absent loss values · %s", async inventoryLosses => {
    const report = makeReport();
    Object.assign(report.summary, { grossMargin: 11.25, expenseAmount: 1, estimatedProfit: 10.25,
      inventoryLosses, estimatedProfitAfterLosses: inventoryLosses, costKnownLines: 10 });
    vi.mocked(api.reports.range).mockResolvedValue(report);
    mount(<ReportsPage />, "/reports");
    const section = await screen.findByRole("region", { name: "Estimated profit" });
    expect(section).toHaveTextContent("11.25");
    expect(section).toHaveTextContent("Profit unavailable");
    expect(section).not.toHaveTextContent("10.25");
    expect(within(section).getByText("Net inventory losses").closest("li")).toHaveTextContent("—");
  });

  it("keeps the statement when losses and count gains balance exactly", async () => {
    const report = makeReport();
    report.summary = { ...report.comparison!.summary, grossMargin: 0, inventoryLosses: 0, estimatedProfitAfterLosses: 0 };
    report.hasInventoryAdjustments = true;
    vi.mocked(api.reports.range).mockResolvedValue(report);
    mount(<ReportsPage />, "/reports");
    expect(await screen.findByRole("region", { name: "Estimated profit" })).toHaveTextContent("Net inventory losses");
    expect(screen.queryByText("No transactions in this period")).toBeNull();
  });

  it("shows loss-only days even without receipts", async () => {
    const report = makeReport();
    report.summary = { ...report.comparison!.summary, grossMargin: 0, inventoryLosses: 2, estimatedProfitAfterLosses: -2 };
    vi.mocked(api.reports.range).mockResolvedValue(report);
    mount(<ReportsPage />, "/reports");
    const section = await screen.findByRole("region", { name: "Estimated profit" });
    expect(section).toHaveTextContent(/[-−].*2\.00/);
    expect(screen.queryByText("No transactions in this period")).toBeNull();
  });
});
