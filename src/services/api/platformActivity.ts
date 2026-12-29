import type { PlatformAuditLog } from "@/types";
import { auditLogs } from "./mockData";
import { uid } from "./_utils";

export function invalid(field: string): never {
  throw Object.assign(new Error("Invalid field"), { field });
}

const visible = new Set([
  "name", "nameAr", "companyCode", "city", "contactChanged", "storeId", "ownerId", "role", "active", "businessType", "minimumPasswordLength",
  "trialDurationDays", "status", "billingStatus", "billingInterval", "plan", "planId", "rate", "anchorDate", "trialEndsAt", "currentPeriodStartsAt",
  "currentPeriodEndsAt", "renewsAt", "graceEndsAt", "cancelledAt", "amount", "currency", "invoiceNumber", "periodStart", "periodEnd",
  "dueDate", "paidAt", "paymentMethod", "replacesInvoiceId", "originalNumber", "replacementNumber", "monthlyPrice", "yearlyPrice", "maxBranches", "maxUsers", "maxProducts",
  "onlineMenu", "sortOrder", "interval", "eventId", "reasonCode",
  "isPractice", "practiceSourceId", "practiceReviewed", "preset", "planRevision", "expectedTrialDurationDays",
]);

function snapshot(value?: object) {
  if (!value) return null;
  const entries = Object.entries(value).filter(([key, v]) => visible.has(key) && (v === null || ["string", "boolean", "number"].includes(typeof v)));
  return Object.fromEntries(entries);
}

type ActivityInput = Pick<PlatformAuditLog, "action" | "targetType" | "targetId" | "message" | "reason" | "tenantId"> & {
  before?: object; after?: object;
};

export function appendAuditLog({ before, after, ...entry }: ActivityInput) {
  const log: PlatformAuditLog = {
    id: uid("log"), actorAdminId: "admin_1", actorName: "Platform Admin", createdAt: new Date().toISOString(),
    ...entry, before: snapshot(before), after: snapshot(after),
  };
  auditLogs.unshift(log);
  return log;
}
