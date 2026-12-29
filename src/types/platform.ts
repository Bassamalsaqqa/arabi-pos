import type { PlatformAuditAction, PlatformAuditLog, PlatformAuditTargetType, PlatformInvoice } from "./index";
import type { PlanDefinition, Store, User, Tenant, SubscriptionAccess, TenantBillingStatus, TenantPlan, TenantStatus } from "./index";

export interface AdminUser { id: string; name: string; email: string; canManageBilling?: boolean }
export interface PlatformPolicy { minimumPasswordLength: number; trialDurationDays: number; revision: string }
export type FollowUpReason = NonNullable<SubscriptionAccess["reason"]> | "overdue" | "invoice_review" | "retired_plan";
export interface FollowUp {
  tenantId: string;
  isPractice?: boolean;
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
  isPractice?: boolean;
  /** A clean start creates a separate blank company with freshly confirmed terms. */
  practiceSourceId?: string;
  /** Required on clean start to confirm the practice shop contains no real transactions. */
  practiceReviewed?: boolean;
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

export interface RetirementImpact {
  token: string;
  companies: {
    id: string;
    companyCode?: string | null;
    name: string;
    nameAr?: string | null;
    menuStops: boolean;
    sales: "stop" | "deadline" | "restricted" | "unchanged";
    deadline: string | null;
  }[];
}

export type PlanUpdate = Partial<Omit<PlanDefinition, "id" | "code" | "revision" | "limitsPolicy">> & {
  reason: string; revision: number;
  retirement?: { token: string; confirmed: boolean };
};
type PlanChoice = { planId: string; planRevision: number; rate: number; billingInterval: BillingInterval };
export type SubscriptionChange = { reason: string; revision: number } & (
  | (PlanChoice & { operation: "renew"; expectedPeriodStart: string; expectedPeriodEnd: string; expectedEarly: boolean })
  | (PlanChoice & { operation: "change-plan"; expectedPeriodStart?: never; expectedPeriodEnd?: never; expectedEarly?: never })
  | { operation: "edit"; billingStatus?: Exclude<TenantBillingStatus, "paused">; graceEndsAt?: string | null; manualNote?: string }
  | { operation: "extend"; currentPeriodEndsAt: string }
  | { operation: "pause" | "resume" | "cancel" }
);
export type TermsAction = SubscriptionChange["operation"];

export type PlatformMethod = "bank" | "cash" | "card" | "other";
export interface InvoiceInput {
  tenantId: string;
  subscriptionId: string;
  termsVersion: number;
  rate: number;
  amount: number;
  currency: "ILS";
  billingInterval: BillingInterval;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  note?: string;
  overrideReason?: string;
  replacesInvoiceId?: string;
  replacesRevision?: number;
  correctionReason?: string;
}

interface FullPayment { amount: number; paymentReference: string; paymentMethod: PlatformMethod }
export type InvoiceChange = { revision: number } & (
  | ({ operation: "pay"; paidAt: string; reversalId?: string; bankEvidenceVerified?: true; currency?: "ILS" } & FullPayment)
  | ({ operation: "refund"; refundedAt: string; reason: string; confirmed: true } & FullPayment)
  | { operation: "void" | "reverse-payment"; reason: string }
);

export interface InvoiceEvent {
  id: string;
  kind: "issued" | "payment_review" | "payment" | "payment_reversed" | "legacy_payment_removed" | "refund" | "void";
  date: string;
  recordedAt: string;
  actorAdminId: string | null;
  amount: number;
  currency: string;
  method?: string | null;
  reference?: string | null;
  reason?: string | null;
  relatedPaymentId?: string | null;
}
type PriorPayment = { reversalId: string; date: string } & (
  | { method: PlatformMethod; reference: string; requiresBankEvidence?: false }
  | { method: "bank"; reference: null; requiresBankEvidence: true; originalNumber: string }
);

export interface InvoiceDetails extends PlatformInvoice {
  priorPayment?: PriorPayment | null;
  note?: string | null;
  paymentReference?: string | null;
  overrideReason?: string | null;
  replacedById?: string | null;
  events: InvoiceEvent[];
}
export interface ActivityFilters {
  action?: PlatformAuditAction | "all";
  targetType?: PlatformAuditTargetType | "all";
  targetId?: string;
  tenantId?: string;
  limit?: number;
  before?: string;
}
export interface ActivityPage { rows: PlatformAuditLog[]; nextCursor: string | null }

export interface CollectionFilters {
  tenantId?: string;
  from?: string;
  to?: string;
  limit?: number;
  before?: string;
}

export interface CollectionRow extends Pick<InvoiceEvent, "id" | "date" | "recordedAt" | "method" | "relatedPaymentId"> {
  kind: "payment" | "refund" | "payment_reversed";
  /** Signed contribution in ILS. Refunds and reversed entries subtract from the total. */
  amount: number;
  tenantId: string;
  name: string | null;
  nameAr?: string | null;
  companyCode?: string | null;
  invoiceId: string;
  invoiceNumber: string;
  relatedInvoiceId: string | null;
  relatedInvoiceNumber: string | null;
}

export interface CollectionPage {
  company: { id: string; name: string; nameAr?: string | null; companyCode?: string | null; isPractice?: boolean } | null;
  asOf: string;
  from: string;
  to: string;
  timezone: string;
  currency: "ILS";
  collected: number;
  count: number;
  rows: CollectionRow[];
  nextCursor: string | null;
}
