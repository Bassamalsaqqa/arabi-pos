import type { PlanDefinition, Store, User, Tenant, SubscriptionAccess, TenantBillingStatus, TenantPlan, TenantStatus } from "./index";

export interface AdminUser { id: string; name: string; email: string }
export interface PlatformPolicy { minimumPasswordLength: number; trialDurationDays: number; revision: string }
export type FollowUpReason = NonNullable<SubscriptionAccess["reason"]> | "overdue" | "invoice_review" | "retired_plan";
export interface FollowUp {
  tenantId: string;
  companyCode: string;
  name: string;
  nameAr?: string | null;
  reasons: FollowUpReason[];
  access: SubscriptionAccess["mode"];
  deadline?: string | null;
  oldestDue?: string | null;
  overdue: number;
}
export interface PlatformOverview {
  currency: "ILS";
  asOf: string;
  periodStart: string;
  timezone: string;
  companies: number;
  activeSubscriptions: number;
  monthlyEstimate: number;
  issued: number;
  issuedCount: number;
  overdue: number;
  overdueCount: number;
  collected: number;
  incomplete: boolean;
  unconfirmedSubscriptions: number;
  invoiceConflicts: number;
  unknownInvoices: number;
  attention: FollowUp[];
}
export type BillingInterval = "monthly" | "yearly";
export type StarterPreset = "blank" | "market" | "cafe" | "bakery";

export interface BranchInput {
  name: string;
  nameAr?: string;
  businessType?: string;
  address?: string;
  phone?: string;
  preset?: StarterPreset;
}
export interface CompanyInput extends BranchInput {
  companyCode: string;
  ownerName: string;
  ownerEmail: string;
  ownerUsername: string;
  ownerPassword: string;
  branchName: string;
  branchNameAr?: string;
  city?: string;
  plan: TenantPlan;
  status: Exclude<TenantStatus, "suspended">;
  billingInterval?: BillingInterval;
  rate?: number;
  expectedTrialDurationDays?: number;
  planRevision?: number;
}
export type CompanyChanges = Partial<Pick<Tenant, "name" | "nameAr" | "ownerName" | "ownerEmail" | "city" | "status">> & { reason?: string; revision?: string };
export interface CompanyDetails { tenant: Tenant; stores: Store[]; users: User[] }
export interface CompanySetup { tenant: Tenant; store: Store; owner: User }
export interface ResetOwner { companyCode: string; password: string; reason: string }

export type PlanUpdate = Partial<Omit<PlanDefinition, "id" | "code" | "revision" | "limitsPolicy">> & {
  reason: string; revision: number;
};
export type SubscriptionChange = { reason: string; revision: number } & (
  | { operation: "renew" | "change-plan"; planId: string; planRevision: number; rate: number; billingInterval: BillingInterval }
  | { operation: "edit"; billingStatus?: Exclude<TenantBillingStatus, "paused">; graceEndsAt?: string | null; manualNote?: string }
  | { operation: "extend"; currentPeriodEndsAt: string }
  | { operation: "pause" | "resume" | "cancel" }
);
export type TermsAction = SubscriptionChange["operation"];
