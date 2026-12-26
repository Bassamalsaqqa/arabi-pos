import { expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";

it("requires fresh retirement consent for new assignments and access changes in mock mode", async () => {
  const plan = await api.platform.getPlan("plan_basic");
  const review = () => api.platform.retirementImpact(plan.id);
  const retire = (token?: string, confirmed = true) => api.platform.updatePlan(plan.id, {
    active: false, revision: plan.revision, reason: "Review retirement",
    retirement: token ? { token, confirmed } : undefined,
  });
  const previous = await review();
  const { tenant } = await api.admin.createTenant({
    name: "New shop", companyCode: "review-shop", ownerName: "Test", ownerUsername: "review-owner",
    ownerEmail: "review@example.test", ownerPassword: "owner1", branchName: "Main",
    plan: "basic", status: "active", billingInterval: "monthly", rate: plan.monthlyPrice,
  });
  const stale = { field: "retirement" };
  await expect(retire()).rejects.toMatchObject(stale);
  await expect(retire(previous.token)).rejects.toMatchObject(stale);
  const assigned = await review();
  expect(assigned.companies).toHaveLength(previous.companies.length + 1);
  expect(JSON.stringify(assigned)).not.toContain("review@example.test");
  expect(assigned.companies.find(c => c.id === tenant.id)).toMatchObject({ sales: "unchanged", deadline: null, menuStops: false });
  await expect(retire(assigned.token, false)).rejects.toMatchObject(stale);
  await api.admin.updateTenant(tenant.id, { status: "suspended", reason: "Closed" });
  await expect(retire(assigned.token)).rejects.toMatchObject(stale);
  const latest = await review();
  expect(latest.companies.find(c => c.id === tenant.id)).toMatchObject({ sales: "restricted", deadline: null, menuStops: false });
  const saved = await retire(latest.token);
  try {
    expect(saved.active).toBe(false);
    expect(saved).not.toHaveProperty("retirement");
    expect((await api.platform.listAuditLogs({ targetId: plan.id })).filter(l => l.reason === "Review retirement")).toHaveLength(1);
  } finally {
    await api.platform.updatePlan(plan.id, { active: true, reason: "Restore", revision: saved.revision });
  }
});

it("rejects a stale manual deadline at the exact cutoff and tracks the hidden end even after it passes", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const end = "2028-02-01T07:00:00.000Z";
    vi.setSystemTime(Date.parse(end) - 1);
    const plan = await api.platform.getPlan("plan_pro");
    const { tenant } = await api.admin.createTenant({
      name: "Manual shop", nameAr: "متجر يدوي", companyCode: "manual-shop", ownerName: "Test", ownerUsername: "owner",
      ownerEmail: "manual@example.test", ownerPassword: "owner1", branchName: "Main",
      plan: "pro", status: "active", billingInterval: "monthly", rate: plan.monthlyPrice,
    });
    const sub = subscriptions.find(s => s.tenantId === tenant.id)!;
    Object.assign(sub, {
      legacyManualAccess: true, billingInterval: null, currency: null, rate: null, anchorDate: null, billableFrom: null,
      startsAt: "2028-01-02T07:00:00Z", currentPeriodStartsAt: "2028-01-02T07:00:00Z", periodStart: "2028-01-02",
      currentPeriodEndsAt: end, renewsAt: end, periodEnd: "2028-02-01",
    });
    const review = () => api.platform.retirementImpact(plan.id);
    const retire = (token: string) => api.platform.updatePlan(plan.id, {
      active: false, revision: plan.revision, reason: "Confirm stop", retirement: { token, confirmed: true },
    });
    // A stale import flag alone cannot grant manual access on another plan or through a billing hold.
    sub.planId = "plan_basic";
    expect((await review()).companies.find(c => c.id === tenant.id)).toMatchObject({
      menuStops: true, sales: "unchanged", deadline: null,
    });
    sub.planId = plan.id;
    sub.billingStatus = "paused";
    expect((await review()).companies.find(c => c.id === tenant.id)).toMatchObject({
      menuStops: false, sales: "restricted", deadline: null,
    });
    sub.billingStatus = "ok";
    const before = await review();
    expect(before.companies.find(c => c.id === tenant.id)).toMatchObject({
      companyCode: tenant.companyCode, nameAr: tenant.nameAr, menuStops: true, sales: "deadline", deadline: end,
    });
    const logs = await api.platform.listAuditLogs({ targetId: plan.id });
    vi.setSystemTime(Date.parse(end));
    await expect(retire(before.token)).rejects.toMatchObject({ field: "retirement" });
    const cutoff = await review();
    expect(cutoff.companies.find(c => c.id === tenant.id)).toMatchObject({
      companyCode: tenant.companyCode, menuStops: true, sales: "stop", deadline: null,
    });
    sub.currentPeriodEndsAt = "2028-02-01T06:59:59.000Z";
    await expect(retire(cutoff.token)).rejects.toMatchObject({ field: "retirement" });
    expect(await api.platform.getPlan(plan.id)).toEqual(plan);
    expect(await api.platform.listAuditLogs({ targetId: plan.id })).toEqual(logs);
    expect((await api.platform.getSubscriptionByTenant(tenant.id))?.access.endsAt).toBeNull();
    const fresh = await review();
    expect(fresh.companies).toEqual(cutoff.companies);
    expect(fresh.token).not.toBe(cutoff.token);
    await api.admin.updateTenant(tenant.id, { ownerName: "Other contact" });
    vi.setSystemTime(Date.parse(end) + 60_000);
    const saved = await retire(fresh.token);
    try {
      expect((await api.platform.getSubscriptionByTenant(tenant.id))?.access).toMatchObject({
        mode: "restricted", reason: "expired", endsAt: sub.currentPeriodEndsAt,
      });
      expect(await api.platform.listInvoices(tenant.id)).toHaveLength(0);
    } finally {
      await api.platform.updatePlan(plan.id, { active: true, reason: "Restore", revision: saved.revision });
    }
  } finally { vi.useRealTimers(); }
});

it("rejects supplied stale consent after the last assignment leaves but allows an unassigned retirement", async () => {
  const plan = await api.platform.getPlan("plan_trial");
  const basic = await api.platform.getPlan("plan_basic");
  const review = await api.platform.retirementImpact(plan.id);
  expect(review.companies).toHaveLength(1);
  const tenantId = review.companies[0].id;
  const sub = (await api.platform.getSubscriptionByTenant(tenantId))!;
  const moved = await api.platform.changeSubscription(tenantId, sub.id, {
    operation: "change-plan", revision: sub.revision, reason: "Move trial", billingInterval: "monthly",
    planId: basic.id, planRevision: basic.revision, rate: basic.monthlyPrice,
  });
  try {
    const patch = { active: false, revision: plan.revision, reason: "Retire unused trial" };
    await expect(api.platform.updatePlan(plan.id, { ...patch, retirement: { token: review.token, confirmed: true } }))
      .rejects.toMatchObject({ field: "retirement" });
    expect((await api.platform.retirementImpact(plan.id)).companies).toEqual([]);
    const saved = await api.platform.updatePlan(plan.id, patch);
    expect(saved.active).toBe(false);
  } finally {
    let current = await api.platform.getPlan(plan.id);
    if (!current.active) current = await api.platform.updatePlan(plan.id, { active: true, revision: current.revision, reason: "Restore" });
    await api.platform.changeSubscription(tenantId, sub.id, {
      operation: "change-plan", revision: moved.revision, reason: "Restore trial", billingInterval: "monthly",
      planId: plan.id, planRevision: current.revision, rate: plan.monthlyPrice,
    });
  }
});
