import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";
import { appendAuditLog } from "@/services/api/platformActivity";

const original = "2028-01-15T10:15:30.000Z";
const deadline = "2028-02-15T10:15:30.000Z";

async function imported(code: string, status: "trial" | "active" = "trial") {
  const { tenant } = await api.admin.createTenant({
    companyCode: code, name: code, ownerName: "Owner", ownerUsername: "owner", ownerEmail: code + "@example.test",
    ownerPassword: "test-owner", branchName: "Main", status, plan: "pro", billingInterval: "monthly", rate: 99,
  });
  const sub = subscriptions.find(s => s.tenantId === tenant.id)!;
  Object.assign(sub, { status: "suspended", billingStatus: "paused", billingInterval: null, currency: null, rate: null,
    startsAt: "2028-01-01T10:15:30.000Z", currentPeriodStartsAt: "2028-01-01T10:15:30.000Z", periodStart: "2028-01-01",
    anchorDate: null, trialEndsAt: original, periodEnd: "2028-02-15", currentPeriodEndsAt: deadline, renewsAt: deadline });
  const resume = () => api.platform.changeSubscription(tenant.id, sub.id, { operation: "resume", revision: 1, reason: "Reviewed" });
  const current = () => api.platform.getSubscriptionByTenant(tenant.id);
  const extension = (end = deadline) => appendAuditLog({ targetId: sub.id, tenantId: tenant.id, targetType: "subscription",
    action: "subscription.extended", after: { status: "trialing", currentPeriodEndsAt: end, renewsAt: end } });
  return { tenant, sub, resume, current, extension };
}

describe("imported subscription pauses in the demo", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime("2028-01-20T07:00:00Z"); });
  afterEach(() => { vi.useRealTimers(); });

  it("retains a trial across an account lock and restores exactly the documented instant", async () => {
    const { tenant, sub, extension, current, resume } = await imported("audited");
    extension();
    await api.admin.updateTenant(tenant.id, { status: "suspended", reason: "Check" });
    await api.admin.updateTenant(tenant.id, { status: "active", reason: "Verified" });
    expect(await current()).toMatchObject({ trialEndsAt: original, access: { reason: "paused" } });
    expect(await resume()).toMatchObject({ status: "trialing", trialEndsAt: deadline, access: { mode: "review", endsAt: deadline } });
    expect(sub).toMatchObject({ originalTrialEnd: original });
    const event = (await api.platform.listAuditLogs({ targetId: sub.id })).find(e => e.action === "subscription.resumed");
    expect(event).toMatchObject({ before: { trialEndsAt: original }, after: { trialEndsAt: deadline } });
    vi.setSystemTime(Date.parse(deadline) - 1000);
    expect((await current())?.access.reason).toBe("trial_ending");
    vi.setSystemTime(deadline);
    expect((await current())?.access.reason).toBe("trial_expired");
  });

  it("never substitutes another shop's extension or an older audit for the trial end", async () => {
    (await imported("other")).extension();
    const { extension, resume } = await imported("uncertain");
    extension("2028-01-30T10:15:30.000Z");
    expect(await resume()).toMatchObject({ trialEndsAt: original, periodEnd: "2028-01-15",
      access: { mode: "restricted", reason: "trial_expired", endsAt: original } });
  });

  it("keeps ambiguous paid history paused and honours an explicit billing-only status", async () => {
    const { sub, resume, extension, current } = await imported("converted", "active");
    extension();
    await expect(resume()).rejects.toMatchObject({ field: "pauseReview" });
    expect(await current()).toMatchObject({ status: "suspended", revision: 1 });
    sub.status = "past_due";
    expect(await resume()).toMatchObject({ status: "past_due", billingStatus: "overdue", trialEndsAt: original });
  });

  it("honours a cancellation timestamp even when the imported status still says active", async () => {
    const { sub, resume, current } = await imported("cancelled", "active");
    sub.status = "active";
    sub.cancelledAt = original;
    expect((await current())?.access.reason).toBe("cancelled");
    await expect(resume()).rejects.toMatchObject({ field: "status" });
  });
});
