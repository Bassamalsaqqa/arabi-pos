import type { PlanDefinition, PlatformAuditLog, PlatformInvoice, Subscription } from "@/types";
import { ApiError } from "@/services/http";
import type { PlanUpdate, RetirementImpact, SubscriptionChange } from "@/types/platform";
import { platformRead, platformWrite } from "./platformRequest";
import type { ActivityFilters, ActivityPage, CollectionFilters, CollectionPage, InvoiceDetails, InvoiceInput, InvoiceChange } from "@/types/platform";

function query<T extends object>(params: T, omitAll = true): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && (!omitAll || value !== "all")) search.set(key, String(value));
  });
  return search.size ? `?${search}` : "";
}

export const remotePlatformBillingApi = {
  listPlans: () => platformRead<PlanDefinition[]>("plans"),
  getPlan: (id: string) => platformRead<PlanDefinition>("plans/" + id),
  retirementImpact: (id: string) => platformRead<RetirementImpact>("plans/" + id + "/retirement-impact"),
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
  collections: (filters: CollectionFilters) => platformRead<CollectionPage>("collections" + query(filters, false)),
  listInvoices: (tenantId?: string) => platformRead<PlatformInvoice[]>("invoices" + query({ tenantId })),
  invoice: (id: string) => platformRead<InvoiceDetails>("invoices/" + id),
  createInvoice: (payload: InvoiceInput) => platformWrite<InvoiceDetails>("invoices", payload),
  changeInvoice: (id: string, { operation, ...body }: InvoiceChange) =>
    platformWrite<InvoiceDetails>("invoices/" + id + "/" + operation, body),
  listAuditLogs: (filters: ActivityFilters = {}) => platformRead<PlatformAuditLog[]>("audit-logs" + query(filters)),
  activity: (filters: ActivityFilters) => platformRead<ActivityPage>("audit-logs" + query({ ...filters, paged: 1 })),
};
