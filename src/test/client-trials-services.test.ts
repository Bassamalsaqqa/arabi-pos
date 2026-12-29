import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { remoteAdminApi } from "@/services/api/admin.remote";
import { auditLogs, categories, products, stockMovements, stores, subscriptions, tenants, users } from "@/services/api/mockData";
import { authTokens } from "@/services/authTokens";
import * as http from "@/services/http";
import type { CompanyInput } from "@/types/platform";
import { estimated } from "@/utils/billing";

function shop(code: string): CompanyInput {
  return {
    name: code, branchName: "Main", companyCode: code, ownerName: "Owner", ownerUsername: "owner",
    ownerEmail: code + "@example.test", ownerPassword: code + "-password", preset: "blank",
    plan: "trial", status: "trial", rate: 0, billingInterval: "monthly", planRevision: 1, expectedTrialDurationDays: 14,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

it("rejects new sample stock for real and unmarked shops without changing old inventory, access or history", async () => {
  const real = await api.admin.createTenant({ ...shop("real"), isPractice: false });
  const legacy = await api.admin.company("t_demo_cafe");
  expect(legacy.tenant.isPractice).toBe(false);
  expect(legacy.tenant.productsCount).toBeGreaterThan(0);
  const state = { tenants, subscriptions, stores, users, categories, products, stockMovements, auditLogs };
  const before = structuredClone(state);
  for (const preset of ["market", "cafe", "bakery"] as const) {
    const input = { ...shop("unmarked"), preset };
    await expect(api.admin.createTenant(input)).rejects.toMatchObject({ field: "preset" });
    await expect(api.admin.createTenant({ ...input, isPractice: false })).rejects.toMatchObject({ field: "preset" });
    for (const id of [real.tenant.id, legacy.tenant.id]) {
      const branch = { name: "Second", preset, isPractice: true };
      await expect(api.admin.createTenantStore(id, branch)).rejects.toMatchObject({ field: "preset" });
    }
  }
  expect(state).toEqual(before);
  const branch = await api.admin.createTenantStore(legacy.tenant.id, { name: "Market", businessType: "grocery" });
  for (const rows of [categories, products, stockMovements]) expect(rows.some(row => row.storeId === branch.id)).toBe(false);
  expect((await api.admin.company(legacy.tenant.id)).tenant).toMatchObject({
    isPractice: false, productsCount: legacy.tenant.productsCount, storesCount: legacy.tenant.storesCount + 1,
  });
});

it("prevents practice publication even on a menu plan", async () => {
  const input = shop("demo-corner");
  const real = await api.admin.createTenant(input);
  expect(real.tenant).toMatchObject({ isPractice: false, productsCount: 0 });
  await api.auth.login(input.companyCode, "owner", input.ownerPassword);
  expect((await api.store.getOnlineMenu()).available).toBe(true);
  await api.auth.logout();
  await expect(api.admin.createTenant({ ...shop("blank-practice"), isPractice: true })).rejects.toMatchObject({ field: "preset" });
  const sample = { ...shop("coffee"), isPractice: true, preset: "cafe" } as const;
  const practice = await api.admin.createTenant(sample);
  expect(practice.tenant).toMatchObject({ isPractice: true, productsCount: 4 });
  const forged = { name: "Unmarked", isPractice: false };
  await expect(api.admin.updateTenant(practice.tenant.id, forged)).rejects.toMatchObject({ field: "isPractice" });
  const session = await api.auth.login(sample.companyCode, "owner", sample.ownerPassword);
  expect(session.tenant.isPractice).toBe(true);
  const menu = await api.store.getOnlineMenu();
  expect(menu).toMatchObject({ available: false, enabled: false });
  await expect(async () => api.store.updateOnlineMenu({ ...menu, enabled: true, slug: "coffee", whatsappNumber: "1234567890" }))
    .rejects.toThrow("unavailable");
  const impact = await api.platform.retirementImpact("plan_trial");
  expect(impact.companies.find(c => c.id === practice.tenant.id)?.menuStops).toBe(false);
  expect(impact.companies.find(c => c.id === real.tenant.id)?.menuStops).toBe(true);
  const sub = (await api.platform.getSubscriptionByTenant(practice.tenant.id))!;
  await api.platform.changeSubscription(practice.tenant.id, sub.id, { operation: "pause", revision: sub.revision, reason: "Break" });
  expect((await api.admin.overview()).attention.find(row => row.tenantId === practice.tenant.id))
    .toMatchObject({ isPractice: true, access: "restricted", reasons: ["paused"] });
});

it("requires reviewed terms and creates one independent empty company even when submissions race", async () => {
  const sample = { ...shop("grocery"), isPractice: true, preset: "market" } as const;
  const { tenant, store } = await api.admin.createTenant(sample);
  const source = await api.admin.company(tenant.id);
  const before = await api.admin.listTenants();
  const clean = { ...shop("retail"), practiceSourceId: tenant.id, practiceReviewed: true };
  for (const [field, value] of Object.entries({
    practiceSourceId: before.find(t => !t.isPractice)!.id, practiceReviewed: false, preset: "market", isPractice: true,
    planRevision: 2, expectedTrialDurationDays: 13, rate: 1, billingInterval: undefined,
    companyCode: sample.companyCode, ownerEmail: sample.ownerEmail, ownerPassword: "",
  })) {
    await expect(api.admin.createTenant({ ...clean, [field]: value })).rejects.toMatchObject({ field });
  }
  for (const field of ["plan", "status", "planRevision", "expectedTrialDurationDays", "rate"]) {
    await expect(api.admin.createTenant({ ...clean, [field]: undefined })).rejects.toMatchObject({ field });
  }
  expect(await api.admin.listTenants()).toEqual(before);
  const [created, duplicate] = await Promise.allSettled([
    api.admin.createTenant(clean),
    api.admin.createTenant({ ...clean, companyCode: "other", ownerEmail: "other@example.test" }),
  ]);
  expect(duplicate).toMatchObject({ status: "rejected", reason: { field: "practiceSourceId" } });
  if (created.status === "rejected") throw created.reason;
  const real = created.value;
  expect(real.tenant).toMatchObject({ isPractice: false, productsCount: 0, storesCount: 1, usersCount: 1, openShiftsCount: 0 });
  expect(real.tenant.id).not.toBe(tenant.id);
  expect(real.store.id).not.toBe(store.id);
  expect(real.owner.id).not.toBe(source.users[0].id);
  expect(stockMovements.filter(m => m.storeId === real.store.id)).toHaveLength(0);
  expect(stockMovements.filter(m => m.storeId === store.id)).toHaveLength(5);
  expect(await api.admin.company(tenant.id)).toEqual({ ...source, tenant: { ...source.tenant, realTenantId: real.tenant.id } });
  const recovered = await api.admin.listTenants();
  expect(recovered).toHaveLength(before.length + 1);
  expect(recovered.find(t => t.id === tenant.id)?.realTenantId).toBe(real.tenant.id);
  expect(await api.platform.listInvoices(real.tenant.id)).toEqual([]);
  const logs = await api.platform.listAuditLogs({ tenantId: real.tenant.id });
  expect(logs).toMatchObject([{ action: "tenant.created", after: { practiceSourceId: tenant.id, practiceReviewed: true } }]);
  expect(JSON.stringify(logs)).not.toContain(clean.ownerPassword);
  const original = await api.auth.login(sample.companyCode, "owner", sample.ownerPassword);
  expect(original.tenant.isPractice).toBe(true);
  expect(original.tenant).not.toHaveProperty("realTenantId");
  expect((await api.auth.current())?.tenant).not.toHaveProperty("realTenantId");
});

it("keeps practice invoices and payments visible per company but out of paying and revenue totals", async () => {
  const before = await api.admin.overview();
  const statement = await api.platform.collections({});
  const { tenant } = await api.admin.createTenant({
    ...shop("training"), isPractice: true, preset: "market", status: "active", plan: "pro", rate: 99,
  });
  const sub = (await api.platform.getSubscriptionByTenant(tenant.id))!;
  const plan = await api.platform.getPlan(sub.planId);
  expect(estimated(tenant, sub, plan)).toBe(false);
  expect(estimated({ ...tenant, isPractice: false }, sub, plan)).toBe(true);
  const bill = await api.platform.createInvoice({
    tenantId: tenant.id, subscriptionId: sub.id, termsVersion: sub.revision, billingInterval: "monthly",
    amount: 99, rate: 99, currency: "ILS", periodStart: sub.periodStart, periodEnd: sub.periodEnd!, dueDate: sub.periodStart,
  });
  expect(bill.isPractice).toBe(true);
  const paid = await api.platform.changeInvoice(bill.id, { operation: "pay", revision: 1, paidAt: sub.periodStart,
    amount: 99, paymentMethod: "cash", paymentReference: "practice" });
  expect(paid.isPractice).toBe(true);
  expect(await api.platform.listInvoices(tenant.id)).toMatchObject([{ id: bill.id, status: "paid", isPractice: true }]);
  const detail = await api.platform.invoice(bill.id);
  expect(detail.isPractice).toBe(true);
  expect(detail.events).toContainEqual(expect.objectContaining({ kind: "payment", amount: 99 }));
  expect(await api.platform.collections({ tenantId: tenant.id })).toMatchObject({
    company: { id: tenant.id, isPractice: true }, count: 0, collected: 0, rows: [],
  });
  expect(await api.platform.collections({})).toEqual(statement);
  expect(await api.admin.overview()).toMatchObject({
    activeSubscriptions: before.activeSubscriptions, monthlyEstimate: before.monthlyEstimate,
    issued: before.issued, issuedCount: before.issuedCount, collected: before.collected,
  });
});

it("retries a lost clean-start reply with the reviewed request and key without persisting credentials", async () => {
  vi.stubGlobal("crypto", webcrypto);
  authTokens.set("admin", "123|test-session");
  const input = { ...shop("recovered"), practiceSourceId: "01jct9xsyy8hk7es8mtj8pndpk", practiceReviewed: true };
  const send = vi.spyOn(http, "apiRequest").mockRejectedValueOnce(new Error("lost reply")).mockResolvedValueOnce({ tenant: { id: "real" } });
  await expect(remoteAdminApi.createTenant(input)).rejects.toThrow("lost reply");
  expect(send.mock.calls[0]).toEqual(["admin/tenants", expect.objectContaining({
    auth: "admin", method: "POST", body: input, headers: { "Idempotency-Key": expect.any(String) },
  })]);
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(input.ownerPassword);
  await expect(remoteAdminApi.createTenant({ ...input })).resolves.toMatchObject({ tenant: { id: "real" } });
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});
