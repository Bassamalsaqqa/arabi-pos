import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminDashboardPage from "@/features/admin/AdminDashboardPage";
import AdminPlansPage from "@/features/admin/AdminPlansPage";
import AdminProtectedRoute from "@/features/admin/AdminProtectedRoute";
import AdminInvoicesPage from "@/features/admin/AdminInvoicesPage";
import AdminLoginPage from "@/features/admin/AdminLoginPage";
import LoginPage from "@/features/auth/LoginPage";
import { InvoiceEntry } from "@/features/admin/components/InvoiceEntry";
import presets from "../../backend/resources/catalog-presets.json";
import { formatDate, formatDateTime, I18nProvider } from "@/i18n/I18nProvider";
import { ApiError } from "@/services/http";
import type { Tenant } from "@/types";
import type { InvoiceDetails } from "@/types/platform";

const api = vi.hoisted(() => ({
  invoice: vi.fn(), listInvoices: vi.fn(), collections: vi.fn(), company: vi.fn(), getSubscriptionByTenant: vi.fn(), createTenant: vi.fn(), updatePlan: vi.fn(), retirementImpact: vi.fn(),
  listTenants: vi.fn(), listPlans: vi.fn(), getSecuritySettings: vi.fn(), current: vi.fn(), changeInvoice: vi.fn(),
}));
vi.mock("@/services/api", () => ({ api: { admin: { ...api, pendingTenantStore: () => null }, platform: api, auth: { rememberedCompanyCode: () => null } } }));
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => ({ loading: false }) }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));

const plan = { id: "plan_pro", code: "pro", name: "Pro", nameAr: "احترافية", active: true, currency: "ILS",
  maxUsers: 5, maxBranches: 2, sortOrder: 1, revision: 1, description: "", descriptionAr: "",
  monthlyPrice: 99, yearlyPrice: 990, capabilities: { onlineMenu: true } };
const trial = { ...plan, id: "plan_trial", code: "trial", active: false, monthlyPrice: 0 };
const tenant: Tenant = { id: "t", name: "Shop", ownerEmail: "", ownerName: "", city: null, plan: "pro", status: "active",
  createdAt: "", storesCount: 1, usersCount: 1 };
const row: InvoiceDetails = { id: "bill", tenantId: "t", invoiceNumber: "B-1", subscriptionId: null, revision: 2,
  amount: 82.75, currency: "ILS", asOf: "2026-12-20", issueDate: "2026-12-01", issuedAt: "", dueDate: null,
  periodStart: null, periodEnd: null, status: "issued", conflict: false, collectionReview: false, events: [] };

function mount(locale: "en" | "ar", page?: React.ReactNode, url = "/admin/tenants?new=1") {
  localStorage.setItem("pos.locale", locale);
  render(<MemoryRouter initialEntries={[url]}><I18nProvider>
    {page ? <AdminProtectedRoute>{page}</AdminProtectedRoute> : <Routes>
      <Route path="/admin/tenants" element={<AdminProtectedRoute><AdminDashboardPage /></AdminProtectedRoute>} />
      <Route path="/admin/plans" element={<AdminProtectedRoute><AdminPlansPage /></AdminProtectedRoute>} />
    </Routes>}
  </I18nProvider></MemoryRouter>);
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  api.current.mockResolvedValue({ id: "admin", canManageBilling: true });
  api.getSecuritySettings.mockResolvedValue({ minimumPasswordLength: 8, trialDurationDays: 14 });
  api.listTenants.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.clear();
});

function fill(id: string, value: string) {
  fireEvent.change(document.getElementById(id)!, { target: { value } });
}

function enterShop() {
  fill("companyName", "مخبز");
  fill("ownerName", "ليلى");
  fill("ownerEmail", "shop@example.test");
  fill("ownerPassword", "test-only");
}

const practice = { ...tenant, id: "practice", isPractice: true, companyCode: "demo-shop", city: "Practice city",
  ownerName: "Practice name", ownerEmail: "practice@example.test" };
const startReal = "/admin/tenants?new=1&practiceSourceId=practice";
const end = "2027-01-03T22:00:00Z";

it.each([true, false])("warns only about menu access that can actually be lost (practice %s)", async isPractice => {
  api.company.mockResolvedValue({ tenant: { ...tenant, isPractice } });
  api.listPlans.mockResolvedValue([plan, { ...plan, id: "plan_basic", code: "basic", name: "Basic", capabilities: { onlineMenu: false } }]);
  api.getSubscriptionByTenant.mockResolvedValue({
    id: "contract", planId: plan.id, status: "active", billingInterval: "monthly", currency: "ILS", rate: 99,
    access: { mode: "full", endsAt: end, serverTime: "2026-12-20T00:00:00Z" },
  });
  mount("en", undefined, "/admin/tenants?tenant=t");
  fireEvent.click(await screen.findByTestId("action-change-plan"));
  fill("termsPlan", "plan_basic");
  const preview = screen.getByTestId("terms-preview");
  expect(preview).toHaveTextContent("Branch, user and product limits are advisory");
  if (isPractice) {
    expect(preview).toHaveTextContent("Publishing off for practice");
    expect(preview).not.toHaveTextContent("The online menu stops immediately");
  } else expect(preview).toHaveTextContent("The online menu stops immediately");
});

it("warns before disabling menus even if the cached plan list only contains practice shops", async () => {
  api.listTenants.mockResolvedValue([practice]);
  api.listPlans.mockResolvedValue([plan]);
  mount("en", <AdminPlansPage />);
  const edit = await screen.findByTestId("edit-plan_pro");
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  expect(await screen.findByText(practice.companyCode)).toBeVisible();
  const menu = document.getElementById("planMenu")!;
  const warning = "Any published menus on this plan stop immediately. Items are retained.";
  expect(screen.queryByText(warning)).toBeNull();
  fireEvent.click(menu);
  expect(screen.getByText(warning)).toBeVisible();
  fireEvent.click(menu);
  expect(screen.queryByText(warning)).toBeNull();
});

it("keeps practice bills in history and out of month totals", async () => {
  api.listTenants.mockResolvedValue([tenant, practice]);
  api.listInvoices.mockResolvedValue([row, { ...row, id: "test", invoiceNumber: "P-1", tenantId: practice.id }]);
  mount("en", <AdminInvoicesPage />, "/admin/invoices?view=month");
  expect(await screen.findByText("B-1")).toBeVisible();
  expect(screen.queryByText("P-1")).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "all" } });
  expect(await screen.findByRole("link", { name: /Practice only.*P-1/ })).toBeVisible();
});

it.each(["month", "overdue", "review"])("keeps marked invoices out of %s even when the directory misses the shop", async view => {
  const marked = { ...row, id: "sample", tenantId: "missing", isPractice: true, invoiceNumber: "P-2", status: "overdue" };
  api.listTenants.mockResolvedValue([tenant]);
  api.listInvoices.mockResolvedValue([{ ...row, status: "overdue" }, marked]);
  api.invoice.mockResolvedValue(marked);
  mount("en", <AdminInvoicesPage />, "/admin/invoices?view=" + view);
  expect(await screen.findByText("B-1")).toBeVisible();
  expect(screen.queryByText("P-2")).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "all" } });
  fireEvent.click(await screen.findByRole("link", { name: /Practice only.*P-2/ }));
  const detail = await screen.findByTestId("bill-details");
  expect(within(detail).getByTestId("practice-badge")).toBeVisible();
  expect(detail).toHaveTextContent("excluded from platform revenue");
  expect(within(detail).getByTestId("bill-history")).toBeVisible();
});

it("routes a direct practice statement back to invoice history without showing a zero total", async () => {
  api.collections.mockResolvedValue({ company: practice, count: 0, rows: [], collected: 0 });
  mount("en", <AdminInvoicesPage />, "/admin/invoices?view=collections&tenant=practice");
  expect(await screen.findByText(/excluded from platform revenue/)).toBeVisible();
  expect(screen.queryByTestId("statement-net")).toBeNull();
  expect(within(screen.getByRole("main")).getByRole("link")).toHaveAttribute("href", "/admin/tenants?tenant=practice&tab=invoices");
  expect(api.listTenants).not.toHaveBeenCalled();
});

it.each([8, 15])("allows direct password correction after checking the latest minimum (%i)", async minimum => {
  api.company.mockResolvedValue({ tenant: practice });
  api.listPlans.mockResolvedValue([plan]);
  api.getSecuritySettings.mockResolvedValueOnce({ minimumPasswordLength: 8, trialDurationDays: 14 })
    .mockResolvedValue({ minimumPasswordLength: minimum, trialDurationDays: 14 });
  api.createTenant.mockRejectedValueOnce(new ApiError(422, "validation_failed", "password", { ownerPassword: ["invalid"] }))
    .mockResolvedValue({ tenant: { ...tenant, companyCode: "real-shop" }, owner: { username: "owner" } });
  api.getSubscriptionByTenant.mockResolvedValue({ status: "active", access: { mode: "full", endsAt: end } });
  mount("en", undefined, startReal);
  const save = await screen.findByTestId("create-company");
  enterShop();
  fill("companyCode", "real-shop");
  fill("startAs", "active");
  fill("startPlan", "pro");
  fireEvent.click(document.getElementById("practiceReviewed")!);
  const confirmation = document.getElementById("confirmTerms")!;
  fireEvent.click(confirmation);
  fireEvent.click(save);
  await waitFor(() => expect(api.getSecuritySettings).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(minimum === 8 ? "differs from the practice password" : "minimum password length"));
  expect(screen.queryByRole("button", { name: "Reload latest" })).toBeNull();
  expect(save).toBeDisabled();
  fill("ownerPassword", "another-test");
  expect(confirmation).toBeChecked();
  if (minimum > 12) {
    expect(save).toBeDisabled();
    fill("ownerPassword", "another-test-longer");
  }
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  expect(await screen.findByTestId("owner-link")).toBeVisible();
  expect(api.createTenant).toHaveBeenCalledTimes(2);
});

it("copies the effective grace deadline and guides an English reader on a fresh device", async () => {
  const graceEndsAt = "2027-01-13T22:00:00Z";
  api.company.mockResolvedValue({ tenant: practice, stores: [], users: [
    { id: "owner", name: "Owner", username: "owner", rolesByStore: { shop: "owner" }, active: true },
  ] });
  api.listPlans.mockResolvedValue([plan]);
  api.getSubscriptionByTenant.mockResolvedValue({ status: "trialing", access: { mode: "grace", endsAt: end, graceEndsAt } });
  mount("en", undefined, "/admin/tenants?tenant=practice&tab=access");
  fireEvent.click(await screen.findByRole("button", { name: "Owner sign-in invitation" }));
  fireEvent.click(await screen.findByTestId("copy-invite"));
  const invitation = (await screen.findByRole("textbox") as HTMLTextAreaElement).value;
  expect(invitation).toContain("Grace ends");
  expect(invitation).toContain(formatDateTime(graceEndsAt, "en"));
  expect(invitation).not.toContain(formatDateTime(end, "en"));
  expect(invitation).toContain("If the sign-in page opens in Arabic, tap English.");
  const url = new URL(invitation.split("\n").find(line => line.startsWith(location.origin))!);
  expect(url.pathname + url.search).toBe("/login?setup=demo-shop&owner=1");

  cleanup();
  localStorage.clear();
  render(<MemoryRouter initialEntries={[url.pathname + url.search]}><I18nProvider><LoginPage /></I18nProvider></MemoryRouter>);
  expect(document.documentElement.dir).toBe("rtl");
  fireEvent.click(screen.getByRole("button", { name: "English" }));
  expect(document.documentElement.dir).toBe("ltr");
  expect(screen.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect(document.getElementById("companyCode")).toHaveValue("demo-shop");
  expect(document.getElementById("username")).toHaveValue("owner");
});

it.each([undefined, false])("rejects a direct clean start for an unmarked shop (%s)", async isPractice => {
  api.company.mockResolvedValue({ tenant: { ...practice, status: "trial", isPractice } });
  api.listPlans.mockResolvedValue([plan]);
  mount("en", undefined, startReal);
  expect(await screen.findByRole("alert")).toHaveTextContent("Only a marked practice shop");
  expect(screen.queryByTestId("create-company")).toBeNull();
  expect(api.createTenant).not.toHaveBeenCalled();
});

it("recovers a linked shop instead of provisioning again, including after reloading setup", async () => {
  api.company.mockResolvedValue({ tenant: { ...practice, realTenantId: "real" } });
  api.listPlans.mockResolvedValue([plan]);
  mount("en", undefined, startReal);
  expect(await screen.findByTestId("real-shop-link")).toHaveAttribute("href", "/admin/tenants?tenant=real&tab=access");
  expect(screen.getByTestId("retirement-checklist")).toHaveTextContent("demo-shop");
  expect(screen.queryByTestId("create-company")).toBeNull();
  expect(api.createTenant).not.toHaveBeenCalled();
});

for (const locale of ["ar", "en"] as const) {
  const ar = locale === "ar";
  it("asks an explicit practice shop to review a rejected catalog · " + locale, async () => {
    api.listPlans.mockResolvedValue([{ ...trial, active: true }]);
    api.createTenant.mockRejectedValueOnce(new ApiError(422, "validation_failed", "Rejected", { preset: ["Invalid"] }));
    mount(locale);
    const save = await screen.findByTestId("create-company");
    enterShop();
    fireEvent.click(document.getElementById("startPractice")!);
    fill("preset", "market");
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(ar ? "راجع نموذج المنتجات" : "review the sample catalog");
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }));
    await waitFor(() => expect(save).toBeEnabled());
    expect(document.getElementById("preset")).toHaveValue("market");
    expect(api.createTenant).toHaveBeenCalledOnce();
  });

  it("requires an explicit practice choice and quotes every catalog before sharing a safe invitation · " + locale, async () => {
    api.listPlans.mockResolvedValue([{ ...trial, active: true }, plan]);
    api.createTenant.mockResolvedValue({ tenant: practice, owner: { username: "private-user" } });
    api.getSubscriptionByTenant.mockResolvedValue({ status: "trialing", access: { mode: "full", endsAt: end } });
    mount(locale);
    const save = await screen.findByTestId("create-company");
    const summary = screen.getByTestId("setup-summary");
    expect(document.getElementById("startEmpty")).toBeChecked();
    expect(document.getElementById("preset")).toBeNull();
    enterShop();
    fill("ownerUsername", "private-user");
    fill("companyCode", practice.companyCode);
    expect(save).toBeEnabled();
    fireEvent.click(screen.getByRole("radio", { name: ar ? "تجربة ببيانات وهمية" : "Practice with samples" }));
    expect(save).toBeDisabled();
    expect(document.getElementById("preset")).toHaveValue("");
    for (const [key, catalog] of Object.entries(presets)) {
      fill("preset", key);
      const opening = catalog.products.reduce((sum, p) => sum + (p.trackStock ? p.stockQty : 0), 0);
      const quantities = screen.getByRole("status").textContent?.match(/\d+/g)?.map(Number);
      expect(quantities).toEqual(opening ? [catalog.products.length, opening] : [catalog.products.length]);
      expect(summary).toHaveTextContent(screen.getByRole("status").textContent!);
    }
    fireEvent.click(document.getElementById("startEmpty")!);
    expect(document.getElementById("preset")).toBeNull();
    expect(summary).toHaveTextContent(ar ? "بدون منتجات" : "No products");
    fireEvent.click(document.getElementById("startPractice")!);
    expect(save).toBeDisabled();
    fill("preset", "market");
    expect(summary).toHaveTextContent(ar ? "بتوقيت الخليل" : "Hebron time");
    expect(summary).toHaveTextContent(ar ? "النشر متوقّف" : "Publishing off");
    expect(summary).toHaveTextContent(ar ? "لا توجد دفعة" : "No payment due");
    fireEvent.click(save);
    expect(await screen.findByTestId("owner-link")).toHaveAttribute("href", "/login?setup=demo-shop");
    expect(api.createTenant).toHaveBeenCalledWith(expect.objectContaining({
      isPractice: true, preset: "market", status: "trial", plan: "trial", rate: 0, billingInterval: "monthly",
      planRevision: 1, expectedTrialDurationDays: 14,
    }));
    expect(screen.getByTestId("trial-deadline")).toHaveTextContent(formatDateTime(end, locale));
    fireEvent.click(screen.getByTestId("copy-invite"));
    const invitation = (await screen.findByRole("textbox") as HTMLTextAreaElement).value;
    expect(invitation).toContain("/login?setup=demo-shop");
    expect(invitation).toContain(ar ? "للتجربة فقط" : "Practice only");
    expect(invitation.includes("tap English")).toBe(!ar);
    expect(invitation).toContain(formatDateTime(end, locale));
    expect(invitation).toContain(screen.getByTestId("trial-deadline").textContent);
    expect(invitation).not.toMatch(/private-user|test-only|@example|owner=1/);
    expect(invitation).toContain(ar ? "اسم المستخدم" : "Ask the sender for your username");
    cleanup();
    render(<MemoryRouter initialEntries={["/login?setup=demo-shop"]}><I18nProvider><LoginPage /></I18nProvider></MemoryRouter>);
    const username = document.getElementById("username");
    expect(username).toHaveFocus();
    expect(username).toHaveValue("");
    expect(username).toHaveAccessibleDescription(ar ? /بشكل منفصل/ : /username sent separately/);
    expect(document.getElementById("password")).toHaveValue("");
  });

  it("requires fresh identity, review and exact terms, then replays the clean start after a lost reply · " + locale, async () => {
    api.company.mockResolvedValue({ tenant: practice, stores: [{ name: "private-store" }], users: [{ username: "private-user" }] });
    api.listPlans.mockResolvedValue([{ ...trial, active: true }, plan]);
    api.createTenant.mockRejectedValueOnce(new ApiError(502, "lost", "lost"))
      .mockResolvedValue({ tenant: { ...tenant, companyCode: "real-shop" }, owner: { username: "owner" } });
    api.getSubscriptionByTenant.mockResolvedValue({ status: "trialing", access: { mode: "full", endsAt: end } });
    mount(locale, undefined, startReal);
    const save = await screen.findByTestId("create-company");
    expect(screen.getByTestId("practice-badge")).toBeVisible();
    expect(screen.getAllByText(practice.companyCode)).toHaveLength(1);
    expect(document.getElementById("practiceReviewed")).toHaveAccessibleName(ar ? /لا توجد معاملات حقيقية/ : /no real transactions/);
    expect(document.getElementById("startPractice")).toBeNull();
    expect(document.getElementById("preset")).toBeNull();
    for (const id of ["companyCode", "companyName", "ownerName", "ownerEmail", "ownerPassword", "city", "startAs", "startPlan"]) {
      expect(document.getElementById(id)).toHaveValue("");
    }
    enterShop();
    fill("companyCode", "real-shop");
    fill("startAs", "trial");
    fill("startPlan", "pro");
    const check = document.getElementById("confirmTerms")!;
    expect(check).toHaveAccessibleName(/99[.]00/);
    fireEvent.click(check);
    expect(save).toBeDisabled();
    fireEvent.click(document.getElementById("practiceReviewed")!);
    expect(save).toBeEnabled();
    fill("interval", "yearly");
    expect(check).not.toBeChecked();
    expect(save).toBeDisabled();
    fireEvent.click(check);
    fill("companyCode", practice.companyCode);
    expect(save).toBeDisabled();
    fill("companyCode", "real-shop");
    fill("ownerEmail", practice.ownerEmail.toUpperCase());
    expect(save).toBeDisabled();
    fill("ownerEmail", "shop@example.test");
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await screen.findByRole("alert");
    expect(document.getElementById("ownerPassword")).toBeDisabled();
    fireEvent.click(save);
    expect(await screen.findByTestId("owner-link")).toHaveAttribute("href", "/login?setup=real-shop&owner=1");
    expect(screen.getByTestId("retirement-checklist")).toHaveTextContent("demo-shop");
    expect(api.createTenant).toHaveBeenCalledTimes(2);
    const payload = api.createTenant.mock.calls[0][0];
    expect(api.createTenant.mock.calls[1][0]).toBe(payload);
    expect(payload).toMatchObject({
      isPractice: false, preset: "blank", practiceSourceId: practice.id, practiceReviewed: true, status: "trial", plan: "pro",
      billingInterval: "yearly", rate: 990, planRevision: 1, expectedTrialDurationDays: 14,
      ownerUsername: "owner", ownerEmail: "shop@example.test", companyCode: "real-shop",
    });
    expect(JSON.stringify(payload)).not.toMatch(/private-|Practice |practice@|demo-shop/);
  });

  it("distinguishes a pending or failed plan lookup from an unpriced interval · " + locale, async () => {
    let fail!: (error: Error) => void;
    api.listPlans.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValue([{ ...trial, active: true, monthlyPrice: null, yearlyPrice: 0 }]);
    mount(locale);
    await waitFor(() => expect(api.listPlans).toHaveBeenCalledOnce());
    const main = within(screen.getByRole("main"));
    const manage = { name: ar ? "إدارة الخطط" : "Manage plans" };
    expect(main.getByRole("status")).toHaveTextContent(ar ? "جارٍ التحميل" : "Loading");
    expect(main.queryByRole("link", manage)).toBeNull();
    fail(new Error("offline"));
    await main.findByRole("alert");
    expect(main.queryByTestId("setup-summary")).toBeNull();
    expect(main.queryByRole("link", manage)).toBeNull();
    fireEvent.click(main.getByRole("button", { name: ar ? "حاول مرة أخرى" : "Try again" }));
    await main.findByRole("link", manage);
    const summary = main.getByTestId("setup-summary");
    const trialText = ar ? /تجربة/ : /Trial/;
    expect(summary).not.toHaveTextContent(trialText);
    expect(document.getElementById("startAs")).not.toHaveTextContent("14");
    enterShop();
    expect(main.getByTestId("create-company")).toBeDisabled();
    fill("interval", "yearly");
    expect(main.queryByRole("link", manage)).toBeNull();
    expect(summary).toHaveTextContent(trialText);
    expect(document.getElementById("startAs")).toHaveTextContent("14");
    expect(main.getByTestId("create-company")).toBeEnabled();
    expect(api.createTenant).not.toHaveBeenCalled();
  });

  it("filters plans by interval and focuses the missing selection · " + locale, async () => {
    api.listPlans.mockResolvedValue([trial, plan, { ...plan, id: "basic", code: "basic", monthlyPrice: null },
      { ...plan, id: "other", code: "other", currency: "USD" }]);
    mount(locale);
    const select = await screen.findByLabelText(ar ? "الخطة" : "Plan", { selector: "select" });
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
    api.listPlans.mockResolvedValueOnce([{ ...trial, active: true, monthlyPrice: null }])
      .mockResolvedValue([{ ...trial, active: true, monthlyPrice: 25 }, plan]);
    mount(locale);
    const manage = await screen.findByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" });
    expect(manage).toHaveAttribute("href", "/admin/plans");
    enterShop();
    fill("companyCode", "shop-24");
    fill("branchName", "رام الله");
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
    await waitFor(() => expect(screen.getByTestId("create-company")).toBeEnabled());
  });

  it("defaults only to a free trial and never silently switches to a paid rate · " + locale, async () => {
    api.listPlans.mockResolvedValue([{ ...trial, active: true, yearlyPrice: 25 }, plan]);
    mount(locale);
    const select = await screen.findByLabelText(ar ? "الخطة" : "Plan", { selector: "select" });
    expect(select).toHaveValue("trial");
    expect(select).not.toBeVisible();
    fireEvent.change(document.querySelector("#interval")!, { target: { value: "yearly" } });
    expect(select).toHaveValue("");
    expect(select).toBeVisible();
  });

  it.each(["interval", "reload"])("requires a new choice when an explicitly free plan becomes paid on %s · " + locale, async source => {
    const free = { ...trial, active: true, yearlyPrice: 25 };
    api.listPlans.mockResolvedValueOnce([free, plan]).mockResolvedValue([{ ...free, monthlyPrice: 25 }, plan]);
    api.createTenant.mockRejectedValue(new ApiError(422, "validation_failed", "changed", { rate: ["changed"] }));
    mount(locale);
    const save = await screen.findByTestId("create-company");
    enterShop();
    fireEvent.click(screen.getByTestId("setup-options").querySelector("summary")!);
    fill("startPlan", "pro");
    fill("startPlan", "trial");
    expect(save).toBeEnabled();
    if (source === "interval") fill("interval", "yearly");
    else {
      fireEvent.click(save);
      fireEvent.click(await screen.findByRole("button", { name: ar ? "تحميل آخر نسخة" : "Reload latest" }));
      await waitFor(() => expect(api.listPlans).toHaveBeenCalledTimes(2));
    }
    await waitFor(() => expect(document.getElementById("startPlan")).toHaveValue(""));
    expect(save).toBeDisabled();
    fill("startPlan", "trial");
    expect(screen.getByTestId("setup-summary")).toHaveTextContent("25.00");
    expect(save).toBeEnabled();
    if (source === "interval") {
      fill("interval", "monthly");
      expect(save).toBeEnabled();
      fill("interval", "yearly");
      expect(save).toBeDisabled();
    }
  });

  const readOnly = ar ? /لا يمكنك تعديل الخطط/ : /You can’t edit plans/;
  it("keeps tenant-only setup usable while a billing administrator fixes pricing · " + locale, async () => {
    api.current.mockResolvedValue({ id: "legacy", canManageBilling: false });
    api.listPlans.mockResolvedValueOnce([trial]).mockResolvedValue([plan]);
    mount(locale);
    const save = await screen.findByTestId("create-company");
    enterShop();
    expect(save).toBeDisabled();
    expect(screen.queryByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" })).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(readOnly);
    fireEvent.click(screen.getByRole("button", { name: ar ? "تحديث الخطط" : "Refresh plans" }));
    await screen.findByRole("button", { name: ar ? "اختيار الخطة" : "Choose plan" });
    fill("startPlan", "pro");
    expect(save).toBeEnabled();
  });

  it("shows plans read-only when a session has no billing capability · " + locale, async () => {
    api.current.mockResolvedValue({ id: "legacy" });
    api.listPlans.mockResolvedValue([plan]);
    mount(locale, <AdminPlansPage />);
    await screen.findByRole("heading", { name: ar ? "احترافية" : "Pro" });
    expect(screen.queryByTestId("edit-plan_pro")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(readOnly);
  });

  it.each(["save", "review"])("handles 403 during plan %s and returns safely to setup · " + locale, async action => {
    const denial = new ApiError(403, "forbidden", "Forbidden");
    api.updatePlan.mockRejectedValue(denial);
    api.retirementImpact.mockRejectedValue(denial);
    api.listPlans.mockResolvedValueOnce([]).mockResolvedValueOnce([plan]).mockResolvedValue([]);
    mount(locale);
    const manage = await screen.findByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" });
    enterShop();
    fireEvent.click(manage);
    const edit = await screen.findByTestId("edit-plan_pro");
    await waitFor(() => expect(edit).toBeEnabled());
    fireEvent.click(edit);
    if (action === "save") {
      fill("name", "Edited");
      fill("planReason", "Rename");
      fireEvent.click(screen.getByTestId("save-plan"));
    } else fireEvent.click(document.getElementById("planActive")!);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(readOnly));
    expect(screen.queryByTestId("save-plan")).toBeNull();
    expect(screen.queryByTestId("edit-plan_pro")).toBeNull();
    expect(api.updatePlan).toHaveBeenCalledTimes(action === "save" ? 1 : 0);
    fireEvent.click(screen.getByRole("link", { name: ar ? "العودة لإنشاء الشركة" : "Return to setup" }));
    await screen.findByDisplayValue("مخبز");
    expect(document.getElementById("ownerPassword")).toHaveValue("");
    expect(await screen.findByRole("alert")).toHaveTextContent(readOnly);
    expect(screen.queryByRole("link", { name: ar ? "إدارة الخطط" : "Manage plans" })).toBeNull();
  });

  it.each(["pay", "refund"] as const)("requires fresh confirmation when %s evidence changes · " + locale, async operation => {
    const refund = operation === "refund";
    mount(locale, <InvoiceEntry row={refund ? { ...row, status: "paid", paidAt: "2026-12-03" } : row}
      operation={operation} tenant={tenant} close={vi.fn()} reload={vi.fn()} />);
    const submit = await screen.findByTestId("confirm-entry");
    const check = document.getElementById("entryConfirmed")!;
    const label = check.closest("label")!;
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
    if (!admin) {
      const logo = screen.getByRole("img", { name: ar ? "عربي" : "Arabi POS" });
      expect(logo).toHaveAttribute("src", "/brand/" + locale.toUpperCase() + "-standard.svg");
      for (const [name, autocomplete] of [["companyCode", "organization"], ["username", "username"], ["password", "current-password"]]) {
        expect(document.getElementById(name)).toHaveAttribute("name", name);
        expect(document.getElementById(name)).toHaveAttribute("autocomplete", autocomplete);
      }
      const help = screen.getByRole("button", { name: ar ? "نسيت بيانات الدخول؟" : "Forgot your sign-in details?" });
      fireEvent.click(help);
      expect(help).toHaveAttribute("aria-expanded", "true");
      expect(document.getElementById("login-help")).toBeVisible();
      expect(screen.getByRole("link", { name: ar ? "دخول لوحة الإدارة" : "Admin panel sign in" })).toHaveAttribute("href", "/admin/login");
      expect(document.querySelector("picture, img[src$='.jpg']")).toBeNull();
    }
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

it("withholds both invitation actions for an expired practice trial", async () => {
  api.company.mockResolvedValue({ tenant: practice, stores: [], users: [
    { id: "one", name: "ليلى", username: "ليلى", rolesByStore: { shop: "owner" }, active: true },
  ] });
  api.listPlans.mockResolvedValue([plan]);
  api.getSubscriptionByTenant.mockResolvedValue({
    status: "trialing", access: { mode: "restricted", reason: "trial_expired", endsAt: end },
  });
  mount("en", undefined, "/admin/tenants?tenant=practice&tab=access");
  fireEvent.click(await screen.findByRole("button", { name: "Owner sign-in invitation" }));
  expect(await screen.findByText("Trial expired")).toBeVisible();
  expect(screen.queryByTestId("copy-invite")).toBeNull();
  expect(screen.queryByTestId("owner-link")).toBeNull();
});

it("refreshes advisory counts when returning to Subscription without leaving the company", async () => {
  const shop = { ...practice, storesCount: 3, productsCount: 13 };
  api.company.mockResolvedValue({ tenant: shop, stores: [], users: [] });
  api.listPlans.mockResolvedValue([{ ...plan, maxBranches: 1, maxProducts: 50 }]);
  api.getSubscriptionByTenant.mockResolvedValue({ planId: plan.id, status: "trialing", access: { mode: "full", endsAt: end } });
  mount("en", undefined, "/admin/tenants?tenant=practice&tab=branches");
  expect(await screen.findByText("13 / 50")).toBeVisible();
  expect(screen.getByText("3 / 1")).toBeVisible();
  expect(screen.getByText("Above guidance")).toBeVisible();
  expect(screen.getByText(/Going over them does not block additions/)).toBeVisible();
  api.company.mockResolvedValue({ tenant: { ...shop, productsCount: 21 }, stores: [], users: [] });
  fireEvent.click(screen.getByRole("link", { name: "Subscription" }));
  expect(await screen.findByText("21 / 50")).toBeVisible();
});
