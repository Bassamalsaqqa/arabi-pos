import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { dictionaries } from "@/i18n/dictionaries";
import { I18nProvider } from "@/i18n/I18nProvider";
import SupplierBillsPage from "./SupplierBillsPage";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listSuppliers: vi.fn(),
  totals: vi.fn(),
  credits: vi.fn(),
  pendingCreate: vi.fn(),
  pendingPayment: vi.fn(),
}));

vi.mock("@/services/api", () => ({
  api: {
    supplierBills: {
      list: mocks.list,
      listSuppliers: mocks.listSuppliers,
      totals: mocks.totals,
      credits: mocks.credits,
      pendingCreate: mocks.pendingCreate,
      pendingPayment: mocks.pendingPayment,
    },
  },
}));
vi.mock("@/app/AuthProvider", () => ({
  useAuth: () => ({
    abilities: ["bills.pay"],
    restricted: false,
    selectedStore: { id: "s1" },
    user: { id: "u1", role: "owner", rolesByStore: { s1: "owner" } },
  }),
}));
vi.mock("@/app/StoreProvider", () => ({
  useCurrency: () => "ILS",
  useStore: () => ({ store: { settings: { localization: { timezone: "Asia/Hebron" } } } }),
}));
vi.mock("@/hooks/useBusinessDay", () => ({
  useBusinessDay: () => ({ day: "2026-12-29", zone: "Asia/Hebron" }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
  mocks.list.mockReset();
  mocks.listSuppliers.mockReset();
  mocks.totals.mockReset();
  mocks.credits.mockReset();
  mocks.pendingCreate.mockReset();
  mocks.pendingPayment.mockReset();
});

it.each(["ar", "en"] as const)("renders supplier bills and vendor rows without chevron arrows · %s", async locale => {
  vi.stubGlobal("React", React);
  localStorage.setItem("pos.locale", locale);
  const text = dictionaries[locale];
  mocks.pendingCreate.mockReturnValue(null);
  mocks.pendingPayment.mockImplementation((id: string) => id === "b2" ? { key: "k2", body: { amount: 10, method: "cash" } } : null);
  mocks.listSuppliers.mockResolvedValue([
    { id: "sup-1", storeId: "s1", name: "مطاحن البلد" },
  ]);
  mocks.totals.mockResolvedValue({
    outstanding: 35,
    paid: 15,
    credited: 0,
    availableCredit: 8,
    unpaid: 2,
  });
  mocks.credits.mockResolvedValue([
    { id: "c1", supplierId: "sup-1", invoiceNumber: "CR-1", available: 8 },
  ]);
  mocks.list.mockResolvedValue([
    {
      id: "b1",
      storeId: "s1",
      supplierId: "sup-1",
      supplierName: "مطاحن البلد",
      invoiceNumber: "INV-101",
      totalAmount: 40,
      paidAmount: 15,
      remainingAmount: 25,
      dueDate: "2026-12-20",
      createdAt: "2026-12-10T09:00:00Z",
      status: "partial",
      payments: [],
    },
    {
      id: "b2",
      storeId: "s1",
      supplierId: "sup-1",
      supplierName: "مطاحن البلد",
      invoiceNumber: "INV-102",
      totalAmount: 10,
      paidAmount: 0,
      remainingAmount: 10,
      createdAt: "2026-12-28T09:00:00Z",
      status: "unpaid",
      payments: [],
    },
  ]);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/supplier-bills"]}>
        <I18nProvider>
          <SupplierBillsPage />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const overdueRow = await screen.findByText("INV-101");
  const firstItem = overdueRow.closest("li")!;
  expect(within(firstItem).getByText(text["bills.statusOverdue"])).toBeInTheDocument();
  expect(within(firstItem).getByText(text["bills.remaining"], { exact: true }).parentElement?.textContent).toMatch(/25\.00/);
  expect(await within(firstItem).findByRole("button", { name: text["supplier.use"] })).toBeEnabled();
  expect(within(firstItem).getByRole("button", { name: text["bills.payNow"] })).toBeEnabled();

  const summary = firstItem.querySelector("details > summary");
  expect(summary).not.toBeNull();
  expect(summary?.className).toContain("list-none");

  const pendingRow = (await screen.findByText("INV-102")).closest("li")!;
  expect(within(pendingRow).getByRole("button", { name: text["bills.reviewPayment"] })).toBeEnabled();

  const shortcut = { name: text["suppliers.title"] };
  expect(screen.getByRole("button", shortcut)).toBeEnabled();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "INV-101" } });
  expect(screen.getByText(text["suppliers.none"])).toBeInTheDocument();
  expect(screen.queryByRole("button", shortcut)).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  expect(screen.getByRole("button", shortcut)).toBeEnabled();

  const vendorButton = screen.getByRole("button", { name: /^مطاحن البلد/ });
  expect(vendorButton.getAttribute("aria-current")).toBe("false");
  expect(vendorButton.querySelector("svg.lucide-chevron-right")).toBeNull();
  expect(container.querySelector("svg.lucide-chevron-right, svg.lucide-chevron-left, svg.lucide-chevron-down")).toBeNull();
});
