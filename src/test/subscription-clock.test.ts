import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/services/api";
import { subscriptions } from "@/services/api/mockData";
import { appendAuditLog } from "@/services/api/platformActivity";
import type { SubscriptionChange } from "@/types/platform";
import { renewal } from "@/utils/billing";

async function shop(code: string, status: "active" | "trial" = "active") {
  const { tenant } = await api.admin.createTenant({
    companyCode: code, name: code, ownerName: "Owner", ownerUsername: "owner", ownerEmail: code + "@example.test",
    ownerPassword: "test-owner", branchName: "Main", status, plan: "pro", billingInterval: "monthly", rate: 99,
  });
  const current = () => api.platform.getSubscriptionByTenant(tenant.id);
  const sub = (await current())!;
  const change = (input: SubscriptionChange) => api.platform.changeSubscription(tenant.id, sub.id, input);
  return { sub, current, change };
}

const trialEnd = "2028-01-15T10:15:30.000Z";
const generatedEnd = "2028-02-15T10:15:30.000Z";

async function importedTrial(code: string, recordedRenewal: string) {
  const fixture = await shop(code, "trial");
  const row = subscriptions.find(s => s.id === fixture.sub.id)!;
  Object.assign(row, {
    status: "suspended", billingStatus: "paused", legacyManualAccess: false,
    billingInterval: null, rate: null, currency: null, anchorDate: null, trialEndsAt: trialEnd,
    periodEnd: "2028-02-15", currentPeriodEndsAt: generatedEnd, renewsAt: generatedEnd,
  });
  appendAuditLog({
    targetId: row.id, tenantId: row.tenantId, targetType: "subscription", action: "subscription.extended",
    after: { status: "trialing", currentPeriodEndsAt: generatedEnd, renewsAt: recordedRenewal },
  });
  vi.setSystemTime("2028-01-10T07:00:00Z");
  const resumed = await fixture.change({ operation: "resume", revision: row.revision, reason: "Reviewed" });
  return { ...fixture, row, resumed };
}

describe("demo subscription clock in Asia/Hebron", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime("2028-01-01T10:15:30Z");
  });
  afterEach(() => { vi.useRealTimers(); });

  it("ends paid access and early renewal at the same exclusive second", async () => {
    const { current, change, sub } = await shop("clock-paid");
    const end = "2028-02-01T10:15:30.000Z";
    const plan = await api.platform.getPlan(sub.planId);
    vi.setSystemTime(Date.parse(end) - 7 * 86_400_000 - 1000);
    expect((await current())?.access.mode).toBe("full");
    vi.setSystemTime(Date.parse(end) - 7 * 86_400_000);
    expect((await current())?.access.mode).toBe("warning");
    vi.setSystemTime(Date.parse(end) - 1000);
    const before = await current();
    expect(before?.access).toMatchObject({ mode: "warning", reason: "renewal", endsAt: end });
    const review = renewal(before, "monthly");
    expect(review).toEqual({ early: true, start: "2028-02-01", end: "2028-03-01" });

    vi.setSystemTime(end);
    const expired = await current();
    expect(expired?.access).toMatchObject({ mode: "restricted", reason: "expired", endsAt: end });
    expect(renewal(expired, "monthly").early).toBe(false);
    await expect(change({
      operation: "renew", revision: sub.revision, reason: "Earlier review", planId: plan.id,
      planRevision: plan.revision, rate: plan.monthlyPrice, billingInterval: "monthly",
      expectedEarly: review.early, expectedPeriodStart: review.start, expectedPeriodEnd: review.end,
    })).rejects.toMatchObject({ field: "expectedPeriodStart" });
  });

  it("enters grace at paid expiry and leaves it at Hebron midnight in summer", async () => {
    vi.setSystemTime("2024-06-01T09:15:30Z");
    const { current, change, sub } = await shop("clock-grace");
    const end = "2024-07-01T09:15:30.000Z";
    const midnight = "2024-07-02T21:00:00.000Z";
    const edited = await change({ operation: "edit", revision: sub.revision, graceEndsAt: "2024-07-03", reason: "Grace" });
    expect(edited).toMatchObject({ graceDate: "2024-07-03", graceEndsAt: midnight, access: { endsAt: end, graceEndsAt: midnight } });
    vi.setSystemTime(end);
    expect((await current())?.access.mode).toBe("grace");
    vi.setSystemTime(Date.parse(midnight) - 1000);
    expect((await current())?.access.mode).toBe("grace");
    vi.setSystemTime(midnight);
    expect((await current())?.access).toMatchObject({ mode: "restricted", reason: "expired" });
  });

  it.each([
    { code: "spring", created: "2024-02-24T10:15:30Z", start: "2024-03-24", end: "2024-04-24",
      from: "2024-03-24T10:15:30.000Z", until: "2024-04-24T09:15:30.000Z" },
    { code: "autumn", created: "2024-08-28T09:15:30Z", start: "2024-09-28", end: "2024-10-28",
      from: "2024-09-28T09:15:30.000Z", until: "2024-10-28T10:15:30.000Z" },
    // April 20 skips 02:30:15, which rolls forward to 03:30:15 EEST.
    { code: "gap", created: "2024-02-20T00:30:15Z", start: "2024-03-20", end: "2024-04-20",
      from: "2024-03-20T00:30:15.000Z", until: "2024-04-20T00:30:15.000Z" },
    // October 26 repeats 01:30:15. Use the first occurrence, as Laravel does at local midnight.
    { code: "fold", created: "2024-08-25T22:30:15Z", start: "2024-09-26", end: "2024-10-26",
      from: "2024-09-25T22:30:15.000Z", until: "2024-10-25T22:30:15.000Z" },
  ])("renews from the paid instant across the $code clock change", async ({ code, created, start, end, from, until }) => {
    vi.setSystemTime(created);
    const { sub, change } = await shop("clock-" + code);
    expect(sub.currentPeriodEndsAt).toBe(from);
    const plan = await api.platform.getPlan(sub.planId);
    vi.setSystemTime(Date.parse(from) - 1000);
    const renewed = await change({
      operation: "renew", revision: sub.revision, reason: "Renew", planId: plan.id, planRevision: plan.revision,
      rate: plan.monthlyPrice, billingInterval: "monthly", expectedEarly: true, expectedPeriodStart: start, expectedPeriodEnd: end,
    });
    expect(renewed).toMatchObject({
      periodStart: start, periodEnd: end, currentPeriodStartsAt: from, currentPeriodEndsAt: until,
      renewsAt: until, access: { endsAt: until },
    });
  });

  it("uses the original trial cutoff for grace and extensions after rejecting contradictory evidence", async () => {
    const { resumed, current, change } = await importedTrial("clock-trial", "2028-02-15T10:15:29.000Z");
    expect(resumed).toMatchObject({ periodEnd: "2028-01-15", trialEndsAt: trialEnd, access: { endsAt: trialEnd } });
    const input = { revision: resumed.revision, reason: "Correct deadline" };
    await expect(change({ ...input, operation: "extend", currentPeriodEndsAt: "2028-01-15" }))
      .rejects.toMatchObject({ field: "currentPeriodEndsAt" });
    await expect(change({ ...input, operation: "edit", graceEndsAt: "2028-01-15" }))
      .rejects.toMatchObject({ field: "graceEndsAt" });
    expect(await current()).toMatchObject({ revision: resumed.revision, trialEndsAt: trialEnd, graceDate: null });
    vi.setSystemTime(trialEnd);
    expect((await current())?.access.reason).toBe("trial_expired");

    // Both new dates precede the unverified February period end.
    const grace = await change({ ...input, operation: "edit", graceEndsAt: "2028-01-20" });
    expect(grace.access).toMatchObject({ mode: "grace", endsAt: trialEnd, graceEndsAt: "2028-01-19T22:00:00.000Z" });
    const extended = await change({ ...input, operation: "extend", revision: grace.revision, currentPeriodEndsAt: "2028-01-18" });
    const midnight = "2028-01-17T22:00:00.000Z";
    expect(extended).toMatchObject({ trialEndsAt: midnight, currentPeriodEndsAt: midnight, renewsAt: midnight,
      access: { reason: "trial_ending", endsAt: midnight, graceEndsAt: grace.graceEndsAt } });
    vi.setSystemTime(midnight);
    expect((await current())?.access.mode).toBe("grace");
  });

  it("keeps recovery fields out of writes, detail, lists and both sides of the audit", async () => {
    const { row, resumed, change, current } = await importedTrial("clock-private", generatedEnd);
    const paused = await change({ operation: "pause", revision: resumed.revision, reason: "Temporary closure" });
    expect(row).toMatchObject({ pausedFrom: { status: "trialing" }, legacyManualAccess: false, originalTrialEnd: trialEnd });
    const listed = (await api.platform.listSubscriptions()).find(s => s.id === row.id);
    const detail = await current();
    const logs = await api.platform.listAuditLogs({ targetId: row.id });
    const resume = logs.find(log => log.action === "subscription.resumed");
    const pause = logs.find(log => log.action === "subscription.paused");
    expect(resume).toMatchObject({ before: { trialEndsAt: trialEnd }, after: { trialEndsAt: generatedEnd } });
    expect(pause).toMatchObject({ before: { status: "trialing" }, after: { status: "suspended" } });
    for (const snapshot of [resumed, paused, detail, listed, resume?.before, resume?.after, pause?.before, pause?.after]) {
      expect(snapshot).toMatchObject({ trialEndsAt: expect.any(String) });
      for (const key of ["pausedFrom", "legacyManualAccess", "originalTrialEnd"]) {
        expect(snapshot).not.toHaveProperty(key);
      }
    }
  });
});
