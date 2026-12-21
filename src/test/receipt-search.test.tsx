import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SessionQueries } from "@/app/SessionQueries";
import OrdersPage from "@/features/orders/OrdersPage";
import { useScannerGuard } from "@/hooks/useScannerGuard";
import { I18nProvider } from "@/i18n/I18nProvider";

const orders = vi.hoisted(() => ({ page: vi.fn(), csv: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { orders, cashSessions: { current: async () => ({ id: "shift" }) } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ abilities: ["*"] }) }));
vi.mock("@/app/StoreProvider", () => ({ useStore: () => ({ store: { id: "shop" } }), useCurrency: () => "ILS" }));

function HistoryWithScanner() {
  useScannerGuard();
  return <OrdersPage />;
}

function show(route = "/orders") {
  render(<MemoryRouter initialEntries={[route]}><SessionQueries><I18nProvider>
    <HistoryWithScanner />
  </I18nProvider></SessionQueries></MemoryRouter>);
  return screen.getByRole("searchbox");
}

async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

const searches = () => orders.page.mock.calls.map(([filters]) => filters.search);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", "ar");
  orders.page.mockReset().mockImplementation(() => new Promise(() => {}));
  orders.csv.mockReset().mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("pos.locale");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("searches on the last typed digit, hides old actions and exports the same report filters", async () => {
  const report = { from: "2026-01-01", to: "2026-01-31", kind: "sale", productId: "item", cashierId: "staff" };
  orders.page.mockImplementation(async ({ search }) => ({
    rows: [{ id: "sale", receiptNumber: search || "R-000001", postedAt: "2026-01-01T12:00:00Z",
      status: "completed", methods: ["cash"], total: 5, matchedAmount: 5 }], nextCursor: null,
  }));
  const field = show("/orders?" + new URLSearchParams(report));
  await tick(1);
  const download = screen.getByRole("button", { name: "تصدير" });
  expect(screen.getByText("R-000001")).toBeVisible();
  fireEvent.change(field, { target: { value: "R-٠٠٠١٢" } });
  expect(screen.queryByRole("listitem")).toBeNull();
  expect(download).toBeDisabled();
  await tick(179);
  expect(searches()).toEqual([""]);
  fireEvent.change(field, { target: { value: "R-٠٠٠١٢٣" } });
  expect(searches()).toEqual(["", "R-000123"]);
  expect(field).toHaveValue("R-٠٠٠١٢٣");
  expect(download).toBeDisabled();
  await tick(1);
  expect(screen.getByText("R-000123")).toBeVisible();
  fireEvent.click(download);
  const [filters] = orders.page.mock.calls[1];
  expect(filters).toMatchObject({ ...report, search: "R-000123" });
  expect(orders.csv).toHaveBeenCalledWith(filters);
});

it("accepts an F9 scanner burst and a pasted refund beyond six digits, cancelling superseded requests", async () => {
  const field = show();
  for (const key of ["F9", ..."R-000123", "Enter"]) fireEvent.keyDown(field, { key });
  expect(searches()).toEqual(["", "R-000123"]);
  const signal = orders.page.mock.calls[1][2];
  fireEvent.input(field, { target: { value: " RF-۱۰۰۰۰۰۱ " }, inputType: "insertFromPaste" });
  expect(signal.aborted).toBe(true);
  expect(searches()).toEqual(["", "R-000123", "RF-1000001"]);
  fireEvent.keyDown(field, { key: "Enter" });
  await tick(180);
  expect(orders.page).toHaveBeenCalledTimes(3);
});

it("submits free text on Enter outside composition, then debounces edits without rewriting digits", async () => {
  const field = show();
  fireEvent.change(field, { target: { value: "  حليب ١٢٣  " } });
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  expect(searches()).toEqual([""]);
  fireEvent.keyDown(field, { key: "Enter" });
  expect(searches()).toEqual(["", "حليب ١٢٣"]);
  const signal = orders.page.mock.calls[1][2];
  fireEvent.change(field, { target: { value: "RF-٠١٢٣٤" } });
  expect(signal.aborted).toBe(true);
  await tick(179);
  expect(orders.page).toHaveBeenCalledTimes(2);
  await tick(1);
  expect(searches()).toEqual(["", "حليب ١٢٣", "RF-٠١٢٣٤"]);
  fireEvent.change(field, { target: { value: "حليب R-٠٠٠١٢٣" } });
  expect(orders.page).toHaveBeenCalledTimes(3);
  await tick(180);
  expect(searches()).toEqual(["", "حليب ١٢٣", "RF-٠١٢٣٤", "حليب R-٠٠٠١٢٣"]);
});
