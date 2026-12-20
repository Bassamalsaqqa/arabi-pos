import { describe, expect, it } from "vitest";
import { api } from "@/services/api";

async function makeTenant(suffix: string) {
  const res = await api.admin.createTenant({
    name: `Co ${suffix}`,
    companyCode: `co-${suffix}`,
    ownerName: "Owner", ownerEmail: suffix + "@example.test", billingInterval: "monthly", rate: 49,
    ownerUsername: `owner-${suffix}`,
    ownerPassword: "owner1",
    branchName: "Main",
    plan: "basic",
    status: "active",
  });
  return res.tenant;
}

describe("platform billing", () => {
  it("creating a tenant creates a subscription and audit log", async () => {
    const t = await makeTenant(`s1-${Date.now()}`);
    const sub = await api.platform.getSubscriptionByTenant(t.id);
    expect(sub).not.toBeNull();
    expect(sub!.tenantId).toBe(t.id);
    const logs = await api.platform.listAuditLogs({ targetId: t.id });
    expect(logs.some((l) => l.action === "tenant.created")).toBe(true);
  });

  it("changing plan updates tenant + subscription + audit", async () => {
    const t = await makeTenant(`s2-${Date.now()}`);
    const before = (await api.platform.getSubscriptionByTenant(t.id))!;
    expect(before.planId).toBe("plan_basic");
    await api.platform.changeTenantPlan(t.id, "plan_pro");
    const after = (await api.platform.getSubscriptionByTenant(t.id))!;
    expect(after.planId).toBe("plan_pro");
    const tenants = await api.admin.listTenants();
    expect(tenants.find((x) => x.id === t.id)?.plan).toBe("pro");
    const logs = await api.platform.listAuditLogs({ targetId: t.id });
    expect(logs.some((l) => l.action === "plan.changed")).toBe(true);
  });

  it("locking access does not rewrite the subscription", async () => {
    const t = await makeTenant("lock-" + Date.now());
    const before = await api.platform.getSubscriptionByTenant(t.id);
    await api.admin.updateTenant(t.id, { status: "suspended", reason: "Shop closed" });
    expect(await api.platform.getSubscriptionByTenant(t.id)).toEqual(before);
    expect((await api.admin.company(t.id)).tenant.status).toBe("suspended");
  });

  it("create / mark paid / void invoice with audit", async () => {
    const t = await makeTenant(`s4-${Date.now()}`);
    const today = new Date().toISOString();
    const inv = await api.platform.createInvoice({
      tenantId: t.id,
      amount: 49,
      periodStart: today,
      periodEnd: today,
      dueDate: today,
    });
    expect(inv.status).toBe("issued");
    expect(inv.currency).toBe("ILS");

    const paid = await api.platform.markInvoicePaid(inv.id);
    expect(paid!.status).toBe("paid");

    const inv2 = await api.platform.createInvoice({
      tenantId: t.id,
      amount: 99,
      periodStart: today,
      periodEnd: today,
      dueDate: today,
    });
    const voided = await api.platform.voidInvoice(inv2.id);
    expect(voided!.status).toBe("void");

    const logs = await api.platform.listAuditLogs({});
    expect(logs.some((l) => l.action === "invoice.created" && l.targetId === inv.id)).toBe(true);
    expect(logs.some((l) => l.action === "invoice.paid" && l.targetId === inv.id)).toBe(true);
    expect(logs.some((l) => l.action === "invoice.voided" && l.targetId === inv2.id)).toBe(true);
  });

  it("getInvoicesForTenant returns only that tenant's invoices", async () => {
    const a = await makeTenant(`s5a-${Date.now()}`);
    const b = await makeTenant(`s5b-${Date.now()}`);
    const today = new Date().toISOString();
    await api.platform.createInvoice({ tenantId: a.id, amount: 10, periodStart: today, periodEnd: today, dueDate: today });
    await api.platform.createInvoice({ tenantId: b.id, amount: 20, periodStart: today, periodEnd: today, dueDate: today });
    const aOnly = await api.platform.getInvoicesForTenant(a.id);
    expect(aOnly.length).toBeGreaterThan(0);
    expect(aOnly.every((i) => i.tenantId === a.id)).toBe(true);
  });
});
