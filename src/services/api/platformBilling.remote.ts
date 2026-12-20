import type { PlanDefinition, PlatformAuditLog, PlatformInvoice, Subscription } from "@/types";
import { ApiError, apiRequest } from "@/services/http";
import type { PlanUpdate, SubscriptionChange } from "@/types/platform";
import { platformRead, platformWrite } from "./platformRequest";
import type { AuditFilters, CreateInvoicePayload, InvoiceFilters } from "./platformBilling";

function query<T extends object>(params: T): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "all") search.set(key, String(value));
  });
  return search.size ? `?${search}` : "";
}

export const remotePlatformBillingApi = {
  listPlans: () => platformRead<PlanDefinition[]>("plans"),
  getPlan: (id: string) => platformRead<PlanDefinition>("plans/" + id),
  updatePlan: (id: string, patch: PlanUpdate) => platformWrite<PlanDefinition>("plans/" + id, patch, "PATCH"),
  listSubscriptions: () => platformRead<Subscription[]>("subscriptions"),
  getSubscriptionByTenant: async (tenantId: string) => {
    try {
      return await platformRead<Subscription>("tenants/" + tenantId + "/subscription");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  changeSubscription: (tenantId: string, id: string | undefined, change: SubscriptionChange) => {
    const { operation, ...body } = change;
    if (operation === "renew" || operation === "change-plan") {
      return platformWrite<Subscription>("tenants/" + tenantId + "/" + operation, body);
    }
    if (!id) throw new Error("Missing subscription");
    const path = "subscriptions/" + id;
    return operation === "edit" ? platformWrite<Subscription>(path, body, "PATCH") : platformWrite<Subscription>(path + "/" + operation, body);
  },
  listInvoices: (filters: InvoiceFilters = {}) => apiRequest<PlatformInvoice[]>(`admin/invoices${query(filters)}`, { auth: "admin" }),
  getInvoicesForTenant: (tenantId: string) => apiRequest<PlatformInvoice[]>(`admin/invoices${query({ tenantId })}`, { auth: "admin" }),
  createInvoice: (payload: CreateInvoicePayload) => apiRequest<PlatformInvoice>("admin/invoices", { method: "POST", body: payload, auth: "admin" }),
  markInvoicePaid: (id: string, payload: { paidAt?: string; paymentMethod?: string; note?: string } = {}) =>
    apiRequest<PlatformInvoice | null>(`admin/invoices/${id}/pay`, { method: "POST", body: payload, auth: "admin" }),
  voidInvoice: (id: string) => apiRequest<PlatformInvoice | null>(`admin/invoices/${id}/void`, { method: "POST", auth: "admin" }),
  listAuditLogs: (filters: AuditFilters = {}) => apiRequest<PlatformAuditLog[]>(`admin/audit-logs${query(filters)}`, { auth: "admin" }),
};
