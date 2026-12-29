import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatDate, formatDateTime, I18nProvider } from "@/i18n/I18nProvider";
import { AdminPlansContext } from "@/features/admin/adminPlansContext";
import { nextAccessCheck } from "@/features/admin/queries";
import AdminDashboardPage from "@/features/admin/AdminDashboardPage";
import AdminOverviewPage from "@/features/admin/AdminOverviewPage";
import AdminPlansPage from "@/features/admin/AdminPlansPage";
import AdminSubscriptionsPage from "@/features/admin/AdminSubscriptionsPage";
import type { FollowUp } from "@/types/platform";

const data = vi.hoisted(() => ({ listTenants: vi.fn(), listSubscriptions: vi.fn(), listPlans: vi.fn(), overview: vi.fn() }));
vi.mock("@/services/api", () => ({ api: { admin: data, platform: data } }));
vi.mock("@/app/NetworkStatusProvider", () => ({ useNetworkStatus: () => ({ status: "online" }) }));
vi.mock("@/app/ColorModeProvider", () => ({ useColorMode: () => ({ resolved: "light" }) }));

const company = { id: "shop", name: "Cedar", nameAr: "الأرز", companyCode: "cedar", plan: "pro", status: "active" };
const pro = { id: "plan_pro", code: "pro", name: "Pro", nameAr: "احترافية", active: true, capabilities: { onlineMenu: true } };

function mount(path: "tenants" | "plans" | "overview" | "subscriptions", locale: "en" | "ar") {
  localStorage.setItem("pos.locale", locale);
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } });
  const Page = { tenants: AdminDashboardPage, plans: AdminPlansPage, overview: AdminOverviewPage, subscriptions: AdminSubscriptionsPage }[path];
  render(<MemoryRouter initialEntries={[path === "overview" ? "/admin" : "/admin/" + path]}>
    <I18nProvider><QueryClientProvider client={client}>
      <AdminPlansContext.Provider value={{ canManagePlans: true, deny: vi.fn(), keep: vi.fn() }}>
        <Page />
      </AdminPlansContext.Provider>
    </QueryClientProvider></I18nProvider>
  </MemoryRouter>);
  return within(screen.getByRole("main"));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  data.listTenants.mockResolvedValue([company]);
  data.listSubscriptions.mockResolvedValue([]);
  data.listPlans.mockResolvedValue([pro]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  localStorage.removeItem("pos.locale");
});

it.each([
  ["en", "Trial or service end", "Service end"],
  ["ar", "نهاية التجربة أو الخدمة", "نهاية الخدمة"],
] as const)("keeps locked trial and paid deadlines distinct from confirmed renewals in %s", async (locale, period, service) => {
  const base = { ...company, deadline: "2027-01-27T22:00:00Z", overdue: 0 };
  const attention: FollowUp[] = [
    { ...base, tenantId: "locked", access: "restricted", reasons: ["account_locked"] },
    { ...base, tenantId: "renewal", access: "warning", reasons: ["renewal"] },
  ];
  data.overview.mockResolvedValue({ attention, asOf: "2026-12-28", periodStart: "2026-12-01" });
  const [locked, renewal] = await mount("overview", locale).findAllByRole("listitem");
  const date = formatDate("2027-01-28", locale);
  expect(locked).toHaveTextContent(period + " " + date);
  expect(renewal).toHaveTextContent(service + " " + date);
});

it.each([
  ["en", "Trial or service end", "Oldest invoice due date", "Grace ends", "Trial ends"],
  ["ar", "نهاية التجربة أو الخدمة", "أقدم تاريخ استحقاق لفاتورة", "نهاية المهلة", "نهاية التجربة"],
] as const)("distinguishes service dates from invoice due dates in %s", async (locale, period, invoice, grace, trial) => {
  const end = "2027-01-27T22:00:00Z";
  const base = { ...company, deadline: end, overdue: 0 };
  const attention: FollowUp[] = [
    { ...base, tenantId: "due", access: "warning", reasons: ["due"] },
    { ...base, tenantId: "bill", access: "grace", reasons: ["overdue", "grace"], oldestDue: "2026-12-01", overdue: 125 },
    { ...base, tenantId: "grace", access: "grace", reasons: ["grace"] },
    { ...base, tenantId: "trial", access: "warning", reasons: ["trial_ending"] },
    { ...base, tenantId: "review", access: "review", reasons: ["invoice_review", "legacy_terms"] },
    { ...base, tenantId: "missing", access: "review", reasons: ["legacy_terms"], deadline: null },
  ];
  data.overview.mockResolvedValue({ attention, asOf: "2026-12-28", periodStart: "2026-12-01" });
  const main = mount("overview", locale);
  const [due, bill, extension, ending, review, missing] = await main.findAllByRole("listitem");
  const date = formatDate("2027-01-28", locale);
  expect(due).toHaveTextContent(period + " " + date);
  expect(bill).toHaveTextContent(invoice + " " + formatDate("2026-12-01", locale));
  expect(bill).toHaveTextContent("125.00");
  expect(bill).not.toHaveTextContent(date);
  expect(extension).toHaveTextContent(grace + " " + date);
  expect(ending).toHaveTextContent(trial + " " + date);
  expect(review).toHaveTextContent(period + " " + date);
  expect(within(review).getByRole("link")).toHaveAttribute("href", "/admin/tenants?tenant=review&tab=invoices");
  expect(missing).not.toHaveTextContent(period);
  expect(missing).not.toHaveTextContent(locale === "ar" ? "نهاية الخدمة" : "Service end");
});

it.each([
  ["en", "More", "Plans", "Companies on this plan", "Pro", "Edit plan"],
  ["ar", "المزيد", "الخطط", "الشركات على هذه الخطة", "احترافية", "تعديل الخطة"],
] as const)("identifies the current mobile section and opens its plan members in %s", async (locale, more, plans, label, name, edit) => {
  const main = mount("plans", locale);
  const trigger = screen.getByRole("button", { name: new RegExp(more + ".*" + plans) });
  expect(trigger).toHaveAttribute("aria-current", "true");
  expect(await main.findByRole("link", { name: new RegExp(label + ".*" + name + ".*1") }))
    .toHaveAttribute("href", "/admin/subscriptions?plan=plan_pro");
  expect(main.getByRole("button", { name: new RegExp(edit + ".*" + name) })).toBeEnabled();
  fireEvent.click(trigger);
  const menu = within(await screen.findByRole("dialog"));
  expect(menu.getByRole("link", { name: plans })).toHaveAttribute("aria-current", "page");
  expect(menu.getAllByRole("link")).toHaveLength(7);
});

it("clears a combined filter in one step and restores the company link", async () => {
  const main = mount("tenants", "ar");
  await main.findByRole("link", { name: /الأرز/ });
  fireEvent.change(main.getByRole("searchbox"), { target: { value: "zzz" } });
  const [plan, state] = main.getAllByRole("combobox");
  fireEvent.change(plan, { target: { value: "pro" } });
  fireEvent.change(state, { target: { value: "trial" } });
  fireEvent.click(main.getByRole("button", { name: "مسح الفلاتر" }));
  expect(main.getByRole("searchbox")).toHaveValue("");
  expect(plan).toHaveValue("");
  expect(state).toHaveValue("");
  expect(main.getByRole("link", { name: /الأرز/ })).toHaveAttribute("href", "/admin/tenants?tenant=shop");
  expect(main.getByText("الشركات · 1")).toHaveFocus();
});

it("guides first setup only after a successful empty result, with one add action", async () => {
  data.listTenants.mockResolvedValue([]);
  const main = mount("tenants", "en");
  await main.findByText("No companies yet");
  expect(main.queryByRole("searchbox")).toBeNull();
  expect(main.getByRole("link", { name: "Add company" })).toHaveAttribute("href", "/admin/tenants?new=1");
});

it("keeps a failed directory query distinct from first setup", async () => {
  data.listTenants.mockRejectedValue(new Error("offline"));
  const main = mount("tenants", "en");
  await main.findByRole("alert");
  expect(main.queryByText("No companies yet")).toBeNull();
});

it("can refresh an empty plans list without opening the editor", async () => {
  data.listPlans.mockResolvedValueOnce([]);
  const main = mount("plans", "ar");
  fireEvent.click(await main.findByRole("button", { name: "تحديث" }));
  expect(await main.findByRole("link", { name: /احترافية/ })).toBeVisible();
});

it("does not present a failed company count as zero or offer an unverified list", async () => {
  data.listTenants.mockRejectedValue(new Error("offline"));
  const main = mount("plans", "en");
  await main.findByRole("alert");
  const count = await main.findByText("Companies on this plan");
  expect(count.nextElementSibling).toHaveTextContent("—");
  expect(main.queryByRole("link", { name: /Companies on this plan/ })).toBeNull();
  expect(main.getByRole("button", { name: /Edit plan.*Pro/ })).toBeDisabled();
});

it("rechecks the next trading boundary against server time and allows for an extended grace period", () => {
  const access = { mode: "full" as const, reason: null, serverTime: "2027-01-03T21:59:55Z",
    endsAt: "2027-01-03T22:00:00Z", graceEndsAt: "2027-01-04T00:00:00Z" };
  const grace = { ...access, mode: "grace" as const };
  expect(nextAccessCheck([{ access: grace }, { access }], 2000)).toBe(3000);
  expect(nextAccessCheck([{ access: grace }], 5000)).toBe(7200000);
  expect(nextAccessCheck([{ access: { ...access, mode: "restricted" } }], 0)).toBe(false);
});

it.each(["ar", "en"] as const)("distinguishes trading access from the reason for reviewing legacy terms · %s", async locale => {
  const ar = locale === "ar";
  data.listSubscriptions.mockResolvedValue([{
    tenantId: company.id, planId: pro.id, status: "active", rate: null, billingInterval: null,
    access: { mode: "review", reason: "legacy_terms", endsAt: null },
  }]);
  const row = await mount("subscriptions", locale).findByRole("link", { name: /cedar/ });
  expect(row).toHaveTextContent(ar ? "البيع متاح" : "Can sell");
  expect(within(row).getByText(ar ? "شروط تحتاج تأكيدًا" : "Confirm terms")).toBeVisible();
  expect(row).toHaveTextContent(ar ? "موعد الانتهاء غير مؤكّد" : "Expiry unconfirmed");
  expect(row.querySelector("time")).toBeNull();
});

it.each(["ar", "en"] as const)("shows who can sell and filters only explicit practice records · %s", async locale => {
  const ar = locale === "ar";
  const end = "2027-01-03T22:00:00Z";
  data.listPlans.mockResolvedValue([pro, { ...pro, id: "plan_trial", code: "trial", name: "Trial", nameAr: "تجريبي" }]);
  data.listTenants.mockResolvedValue([
    { ...company, id: "a", companyCode: "store-a", status: "trial", plan: "trial", isPractice: true },
    { ...company, id: "b", companyCode: "demo-b", status: "trial" },
    { ...company, id: "c", companyCode: "locked-c", status: "suspended" },
  ]);
  data.listSubscriptions.mockResolvedValue([
    { tenantId: "a", status: "trialing", access: { mode: "restricted", reason: "trial_expired", endsAt: end } },
    { tenantId: "b", status: "trialing", access: { mode: "full", endsAt: end } },
    { tenantId: "c", status: "active", access: { mode: "restricted", reason: "account_locked" } },
  ]);
  const main = mount("tenants", locale);
  const demo = await main.findByRole("link", { name: /store-a/ });
  expect(demo).toHaveTextContent(ar ? "الحالة · تجربة" : "Status · Trial");
  expect(demo).toHaveTextContent(ar ? "الخطة · تجريبي" : "Plan · Trial");
  expect(demo).toHaveTextContent(ar ? "انتهت التجربة" : "Trial expired");
  expect(demo).toHaveTextContent(formatDateTime(end, locale));
  const real = main.getByRole("link", { name: /demo-b/ });
  expect(real).toHaveTextContent(ar ? "البيع متاح" : "Can sell");
  expect(within(real).queryByTestId("practice-badge")).toBeNull();
  expect(main.getByRole("link", { name: /locked-c/ })).toHaveAttribute("href", "/admin/tenants?tenant=c&tab=access");
  fireEvent.change(main.getAllByRole("combobox")[1], { target: { value: "practiceOnly" } });
  expect(main.getAllByRole("listitem")).toHaveLength(1);
  expect(demo).toHaveTextContent(ar ? "تجربة فقط" : "Practice only");
});
