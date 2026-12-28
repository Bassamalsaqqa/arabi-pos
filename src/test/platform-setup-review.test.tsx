import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminDashboardPage from "@/features/admin/AdminDashboardPage";
import AdminPlansPage from "@/features/admin/AdminPlansPage";
import AdminProtectedRoute from "@/features/admin/AdminProtectedRoute";
import AdminLoginPage from "@/features/admin/AdminLoginPage";
import LoginPage from "@/features/auth/LoginPage";
import { InvoiceEntry } from "@/features/admin/components/InvoiceEntry";
import { formatDate, I18nProvider } from "@/i18n/I18nProvider";
import type { Tenant } from "@/types";
import type { InvoiceDetails } from "@/types/platform";

const api = vi.hoisted(() => ({
  listTenants: vi.fn(), listPlans: vi.fn(), getSecuritySettings: vi.fn(), current: vi.fn(), changeInvoice: vi.fn(),
}));
vi.mock("@/services/api", () => ({ api: { admin: api, platform: api, auth: { rememberedCompanyCode: () => null } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ loading: false }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));

const plan = { id: "plan_pro", code: "pro", name: "Pro", nameAr: "احترافية", active: true, currency: "ILS",
  monthlyPrice: 99, yearlyPrice: 990, capabilities: { onlineMenu: true } };
const trial = { ...plan, id: "plan_trial", code: "trial", active: false, monthlyPrice: 0 };
const tenant: Tenant = { id: "t", name: "Shop", ownerEmail: "", ownerName: "", city: null, plan: "pro", status: "active",
  createdAt: "", storesCount: 1, usersCount: 1 };
const row: InvoiceDetails = { id: "bill", tenantId: "t", invoiceNumber: "B-1", subscriptionId: null, revision: 2,
  amount: 82.75, currency: "ILS", asOf: "2026-12-20", issueDate: "2026-12-01", issuedAt: "", dueDate: null,
  periodStart: null, periodEnd: null, status: "issued", conflict: false, collectionReview: false, events: [] };

function mount(locale: "en" | "ar", page?: React.ReactNode) {
  localStorage.setItem("pos.locale", locale);
  render(<MemoryRouter initialEntries={["/admin/tenants?new=1"]}><I18nProvider>
    {page ? <AdminProtectedRoute>{page}</AdminProtectedRoute> : <Routes>
      <Route path="/admin/tenants" element={<AdminProtectedRoute><AdminDashboardPage /></AdminProtectedRoute>} />
      <Route path="/admin/plans" element={<AdminProtectedRoute><AdminPlansPage /></AdminProtectedRoute>} />
    </Routes>}
  </I18nProvider></MemoryRouter>);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  api.current.mockResolvedValue({ id: "admin" });
  api.getSecuritySettings.mockResolvedValue({ minimumPasswordLength: 8, trialDurationDays: 14 });
  api.listTenants.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.clear();
});

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  it("filters plans by interval and focuses the missing selection · " + locale, async () => {
    api.listPlans.mockResolvedValue([trial, plan, { ...plan, id: "basic", code: "basic", monthlyPrice: null },
      { ...plan, id: "other", code: "other", currency: "USD" }]);
    mount(locale);
    const select = await screen.findByLabelText(ar ? "الخطة" : "Plan");
    expect(select).toHaveValue("");
    expect(within(select).getAllByRole("option").map(option => option.getAttribute("value"))).toEqual(["", "pro"]);
    const options = screen.getByTestId("setup-options");
    options.removeAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: ar ? "اختيار الخطة" : "Choose plan" }));
    expect(select).toBeVisible();
    expect(select).toHaveFocus();
    fireEvent.change(document.querySelector("#interval")!, { target: { value: "yearly" } });
    expect(select).toHaveValue("");
    expect(within(select).getAllByRole("option")).toHaveLength(3);
    fireEvent.change(select, { target: { value: "basic" } });
    fireEvent.change(document.querySelector("#interval")!, { target: { value: "monthly" } });
    expect(select).toHaveValue("");
    expect(screen.getByTestId("create-company")).toBeDisabled();
  });

  it("returns from plan management with a password-free draft · " + locale, async () => {
    api.listPlans.mockResolvedValueOnce([{ ...trial, active: true, monthlyPrice: null }]).mockResolvedValue([plan]);
    mount(locale);
    const manage = await screen.findByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" });
    expect(manage).toHaveAttribute("href", "/admin/plans");
    const fill = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });
    fill("companyName", "مخبز");
    fill("companyCode", "shop-24");
    fill("branchName", "رام الله");
    fill("ownerName", "ليلى");
    fill("ownerEmail", "shop@example.test");
    fill("ownerPassword", "test-only");
    expect(screen.getByTestId("create-company")).toBeDisabled();
    fireEvent.click(manage);
    fireEvent.click(await screen.findByRole("link", { name: ar ? "العودة لإنشاء الشركة" : "Return to setup" }));
    await screen.findByDisplayValue("مخبز");
    expect(document.getElementById("companyCode")).toHaveValue("shop-24");
    expect(document.getElementById("branchName")).toHaveValue("رام الله");
    expect(document.getElementById("ownerPassword")).toHaveValue("");
    expect(document.getElementById("startPlan")).toHaveValue("");
    fill("startPlan", "pro");
    expect(screen.getByTestId("create-company")).toBeDisabled();
    fill("ownerPassword", "another-test");
    expect(screen.getByTestId("create-company")).toBeEnabled();
  });

  it("defaults only to a free trial and never silently switches to a paid rate · " + locale, async () => {
    api.listPlans.mockResolvedValue([{ ...trial, active: true, yearlyPrice: 25 }, plan]);
    mount(locale);
    const select = await screen.findByLabelText(ar ? "الخطة" : "Plan");
    expect(select).toHaveValue("trial");
    expect(select).not.toBeVisible();
    fireEvent.change(document.querySelector("#interval")!, { target: { value: "yearly" } });
    expect(select).toHaveValue("");
    expect(select).toBeVisible();
  });

  it.each(["pay", "refund"] as const)("requires fresh confirmation when %s evidence changes · " + locale, async operation => {
    const refund = operation === "refund";
    mount(locale, <InvoiceEntry row={refund ? { ...row, status: "paid", paidAt: "2026-12-03" } : row}
      operation={operation} tenant={tenant} close={vi.fn()} reload={vi.fn()} />);
    const submit = await screen.findByTestId("confirm-entry");
    const check = document.getElementById("entryConfirmed")!;
    const label = check.closest("label")!;
    const fill = (id: string, value: string) => fireEvent.change(document.getElementById(id)!, { target: { value } });
    fireEvent.click(screen.getByRole("radio", { name: ar ? "نقدًا" : "Cash" }));
    fill("entryReference", "ref");
    if (refund) fill("entryReason", "Cancelled");
    const change = (edit: () => void) => {
      fireEvent.click(check);
      expect(submit).toBeEnabled();
      edit();
      expect(check).not.toBeChecked();
      expect(submit).toBeDisabled();
    };
    change(() => fireEvent.click(screen.getByRole("radio", { name: ar ? "بطاقة" : "Card" })));
    change(() => fill("entryDate", "2026-12-11"));
    change(() => fill("entryReference", "changed"));
    if (refund) change(() => fill("entryReason", "Full refund"));
    expect(label).toHaveTextContent(formatDate("2026-12-11", locale));
    expect(label).toHaveTextContent(ar ? "بطاقة" : "Card");
    expect(label).toHaveTextContent("82.75");
    expect(api.changeInvoice).not.toHaveBeenCalled();
  });

  it.each([false, true])("reviews the prior receipt date and method including bank links (%s) · " + locale, async linkBank => {
    const date = "2026-12-09";
    const priorPayment = linkBank
      ? { date, method: "bank", requiresBankEvidence: true, reference: null, originalNumber: "old", reversalId: "r" } as const
      : { date, method: "card", reference: "old-card", reversalId: "r" } as const;
    mount(locale, <InvoiceEntry row={{ ...row, priorPayment }} operation="pay" tenant={tenant} linkBank={linkBank}
      close={vi.fn()} reload={vi.fn()} />);
    await screen.findByTestId("entry-form");
    const check = document.getElementById("entryConfirmed")!;
    const label = check.closest("label")!;
    if (linkBank) {
      expect(check).toBeDisabled();
      fireEvent.change(document.getElementById("entryReference")!, { target: { value: "verified" } });
    } else {
      fireEvent.click(screen.getByRole("radio", { name: ar ? "نقدًا" : "Cash" }));
      fireEvent.change(document.getElementById("entryReference")!, { target: { value: "new-cash" } });
      fireEvent.click(check);
      expect(check).toBeChecked();
      fireEvent.click(document.getElementById("restorePayment")!);
      expect(check).not.toBeChecked();
    }
    expect(label).toHaveTextContent("82.75");
    expect(label).toHaveTextContent(linkBank ? (ar ? "حوالة بنكية" : "Bank transfer") : (ar ? "بطاقة" : "Card"));
    expect(label).toHaveTextContent(formatDate(date, locale));
    fireEvent.click(check);
    fireEvent.click(screen.getByTestId("confirm-entry"));
    await waitFor(() => expect(api.changeInvoice).toHaveBeenCalledWith("bill", {
      revision: 2, operation: "pay", paymentMethod: priorPayment.method, paidAt: date, amount: 82.75, reversalId: "r",
      paymentReference: priorPayment.reference ?? "verified", ...(linkBank && { bankEvidenceVerified: true, currency: "ILS" }),
    }));
  });

  it.each([true, false])("keeps sign-in text readable with a labelled password toggle (admin %s) · " + locale, async admin => {
    mount(locale, admin ? <AdminLoginPage /> : <LoginPage />);
    const toggle = await screen.findByRole("button", { name: ar ? "إظهار كلمة المرور" : "Show password" });
    const password = document.getElementById("password")!;
    document.querySelectorAll('form input:not([type="checkbox"])').forEach(input => expect(input).toHaveClass("md:text-base"));
    expect(password).toHaveAttribute("type", "password");
    fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName(ar ? "إخفاء كلمة المرور" : "Hide password");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(password).toHaveAttribute("type", "text");
    fireEvent.click(toggle);
    expect(password).toHaveAttribute("type", "password");
  });
}
