import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import AdminInvoicesPage from "./AdminInvoicesPage";
import AdminSubscriptionsPage from "./AdminSubscriptionsPage";

vi.mock("@/services/api", () => ({ api: {
  admin: { listTenants: async () => [{ id: "shop", name: "Cedar", nameAr: "الأرز", companyCode: "cedar", plan: "pro" }] },
  platform: {
    listPlans: async () => [{ id: "pro", code: "pro", name: "Pro" }],
    listSubscriptions: async () => [],
    listInvoices: async () => [{ id: "bill", tenantId: "shop", invoiceNumber: "INV-1", status: "void", amount: 10, currency: "ILS" }],
  },
} }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("pos.locale");
});

for (const locale of ["en", "ar"]) {
  it.each([
    ["/admin/subscriptions?plan=pro&view=active", AdminSubscriptionsPage, "/admin/tenants?tenant=shop&tab=subscription"],
    ["/admin/invoices?status=paid", AdminInvoicesPage, "/admin/invoices?invoice=bill"],
  ] as const)("clears the search and URL filters together on %s · " + locale, async (path, Page, href) => {
    vi.stubGlobal("React", React);
    localStorage.setItem("pos.locale", locale);
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
    render(<MemoryRouter initialEntries={[path]}>
      <I18nProvider><QueryClientProvider client={client}><Page /></QueryClientProvider></I18nProvider>
    </MemoryRouter>);
    const main = within(screen.getByRole("main"));
    const search = await main.findByRole("searchbox");
    fireEvent.change(search, { target: { value: "missing" } });
    fireEvent.click(await main.findByRole("button", { name: locale === "ar" ? "مسح الفلاتر" : "Clear filters" }));
    expect(search).toHaveValue("");
    expect(main.getAllByRole("combobox").map(field => (field as HTMLSelectElement).value))
      .toEqual(Page === AdminSubscriptionsPage ? ["", "all"] : ["all"]);
    expect(main.getByRole("link", { name: /Cedar|الأرز/ })).toHaveAttribute("href", href);
    expect(main.getByText(/· 1$/)).toHaveFocus();
  });
}
