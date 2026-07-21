import type { PlanDefinition, PlatformAuditLog, PlatformInvoice, Subscription } from "@/types";
import { apiRequest } from "@/services/http";
import type { AuditFilters, CreateInvoicePayload, InvoiceFilters, SubscriptionFilters } from "./platformBilling";

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "all") search.set(key, String(value));
  });
  return search.size ? `?${search}` : "";
}

export const remotePlatformBillingApi = {
  listPlans: () => apiRequest<PlanDefinition[]>("admin/plans", { auth: "admin" }),
  getPlan: (id: string) => apiRequest<PlanDefinition | null>(`admin/plans/${id}`, { auth: "admin" }),
  updatePlan: (id: string, patch: Partial<PlanDefinition>) => apiRequest<PlanDefinition | null>(`admin/plans/${id}`, {
    method: "PATCH", body: patch, auth: "admin",
  }),
  listSubscriptions: (filters: SubscriptionFilters = {}) => apiRequest<Subscription[]>(`admin/subscriptions${query(filters)}`, { auth: "admin" }),
  getSubscriptionByTenant: (tenantId: string) => apiRequest<Subscription | null>(`admin/tenants/${tenantId}/subscription`, { auth: "admin" }),
  updateSubscription: (id: string, patch: Partial<Subscription>) => apiRequest<Subscription | null>(`admin/subscriptions/${id}`, {
    method: "PATCH", body: patch, auth: "admin",
  }),
  changeTenantPlan: (tenantId: string, planId: string) => apiRequest<Subscription | null>(`admin/tenants/${tenantId}/change-plan`, {
    method: "POST", body: { planId }, auth: "admin",
  }),
  extendSubscription: (id: string, currentPeriodEndsAt: string) => apiRequest<Subscription | null>(`admin/subscriptions/${id}/extend`, {
    method: "POST", body: { currentPeriodEndsAt }, auth: "admin",
  }),
  pauseSubscription: (id: string) => apiRequest<Subscription | null>(`admin/subscriptions/${id}/pause`, { method: "POST", auth: "admin" }),
  resumeSubscription: (id: string) => apiRequest<Subscription | null>(`admin/subscriptions/${id}/resume`, { method: "POST", auth: "admin" }),
  cancelSubscription: (id: string) => apiRequest<Subscription | null>(`admin/subscriptions/${id}/cancel`, { method: "POST", auth: "admin" }),
  listInvoices: (filters: InvoiceFilters = {}) => apiRequest<PlatformInvoice[]>(`admin/invoices${query(filters)}`, { auth: "admin" }),
  getInvoicesForTenant: (tenantId: string) => apiRequest<PlatformInvoice[]>(`admin/invoices${query({ tenantId })}`, { auth: "admin" }),
  createInvoice: (payload: CreateInvoicePayload) => apiRequest<PlatformInvoice>("admin/invoices", { method: "POST", body: payload, auth: "admin" }),
  markInvoicePaid: (id: string, payload: { paidAt?: string; paymentMethod?: string; note?: string } = {}) =>
    apiRequest<PlatformInvoice | null>(`admin/invoices/${id}/pay`, { method: "POST", body: payload, auth: "admin" }),
  voidInvoice: (id: string) => apiRequest<PlatformInvoice | null>(`admin/invoices/${id}/void`, { method: "POST", auth: "admin" }),
  listAuditLogs: (filters: AuditFilters = {}) => apiRequest<PlatformAuditLog[]>(`admin/audit-logs${query(filters)}`, { auth: "admin" }),
};
