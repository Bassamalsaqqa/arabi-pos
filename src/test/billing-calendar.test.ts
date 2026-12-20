import { describe, it, expect } from "vitest";
import type { Subscription } from "@/types";
import { anniversary, renewal } from "@/utils/billing";

describe("contract anniversaries in the platform calendar", () => {
  it("keeps the intended day in the months after a short February", () => {
    expect(anniversary("2024-01-31", "monthly")).toBe("2024-02-29");
    expect(anniversary("2024-02-29", "monthly", "2024-01-31")).toBe("2024-03-31");
    expect(anniversary("2025-02-28", "monthly", "2024-01-31")).toBe("2025-03-31");
    expect(anniversary("2025-02-16", "monthly", "2024-01-31")).toBe("2025-03-16");
  });
  it("handles year boundaries and returns to leap day", () => {
    expect(anniversary("2027-12-31", "monthly")).toBe("2028-01-31");
    expect(anniversary("2024-02-29", "yearly")).toBe("2025-02-28");
    expect(anniversary("2027-02-28", "yearly", "2024-02-29")).toBe("2028-02-29");
  });
  it("leaves empty or impossible dates unquoted", () => {
    expect(anniversary("", "monthly")).toBe("");
    expect(anniversary("2025-02-29", "monthly")).toBe("");
  });

  it("starts manual renewals today but preserves future deadlines even when pricing is missing", () => {
    const sub: Subscription = {
      id: "sub", tenantId: "shop", planId: "plan_pro", revision: 1, status: "active", billingStatus: "ok",
      rate: null, currency: null, billingInterval: null, graceDate: null, anchorDate: null,
      startsAt: "2028-01-02T07:00:00Z", trialEndsAt: "2028-01-16T07:00:00Z",
      currentPeriodStartsAt: "2028-01-02T07:00:00Z", currentPeriodEndsAt: "2028-02-01T07:00:00Z",
      periodStart: "2028-01-02", periodEnd: "2028-02-01",
      access: { mode: "review", reason: "legacy_terms", endsAt: null, graceEndsAt: null, serverTime: "2028-01-30T23:00:00Z" },
    };
    expect(renewal(sub, "monthly")).toEqual({ early: false, start: "2028-01-31", end: "2028-02-29" });
    const dated = { ...sub, access: { ...sub.access, endsAt: sub.currentPeriodEndsAt } };
    expect(renewal(dated, "monthly")).toEqual({ early: true, start: "2028-02-01", end: "2028-03-01" });
  });
});
