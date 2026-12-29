import type { PlatformInvoice } from "@/types";
import type { InvoiceChange, InvoiceDetails, InvoiceEvent, InvoiceInput, PlatformMethod } from "@/types/platform";
import { anniversary, needsInvoiceReview, serviceQuote, subscriptionPaused, validDay } from "@/utils/billing";
import { readMoney } from "@/utils/numbers";
import { cloneApiState } from "@/utils/runtime";
import { storeDay } from "@/utils/storeTime";
import { planDefinitions, platformInvoices, subscriptions, tenants } from "./mockData";
import { appendAuditLog, invalid } from "./platformActivity";
import { ok, uid } from "./_utils";

const outstanding = (row: PlatformInvoice) => row.status === "overdue" || row.status === "issued";
const billed = (row: PlatformInvoice) => outstanding(row) || row.status === "paid";

/** Keep manual records available on the company even when omitted from platform totals. */
export function summaryInvoices<T extends PlatformInvoice>(rows: T[]) {
  const practice = new Set(tenants.filter(t => t.isPractice).map(t => t.id));
  return rows.filter(row => !practice.has(row.tenantId));
}

function numberForYear(today: string) {
  const prefix = "INV-" + today.slice(0, 4) + "-";
  let sequence = 0;
  for (const inv of platformInvoices) {
    if (inv.invoiceNumber.startsWith(prefix)) sequence = Math.max(sequence, Number(inv.invoiceNumber.slice(prefix.length)));
  }
  return prefix + String(sequence + 1).padStart(4, "0");
}

function priorPayment(invoice: InvoiceDetails): InvoiceDetails["priorPayment"] {
  if (!invoice.replacesInvoiceId || !outstanding(invoice)) return null;
  let source = invoice;
  const seen = new Set<string>();
  while (source.revision === (source.status === "void" ? 2 : 1)) {
    const id = source.replacesInvoiceId;
    if (!id || seen.has(id)) return null;
    const previous = platformInvoices.find(i => i.id === id && i.tenantId === invoice.tenantId && i.status === "void");
    if (!previous) return null;
    seen.add(id);
    source = previous;
  }
  const reversal = source.events[source.events.length - (source.status === "void" ? 2 : 1)];
  if (reversal?.kind !== "payment_reversed") return null;
  const payment = source.events.find(e => e.kind === "payment" && e.id === reversal.relatedPaymentId);
  if (!payment?.method || payment.amount !== invoice.amount || payment.currency !== invoice.currency) return null;
  const prior = { reversalId: reversal.id, date: payment.date };
  if (payment.reference?.trim()) {
    return { ...prior, method: payment.method as PlatformMethod, reference: payment.reference };
  }
  if (invoice.revision !== 1 || invoice.termsVersion == null || source.id !== invoice.replacesInvoiceId ||
    source.status !== "void" || source.revision !== 3 || source.termsVersion != null || source.events[0] !== payment ||
    source.amount !== invoice.amount || source.currency !== invoice.currency || payment.currency !== "ILS" ||
    payment.actorAdminId !== null || payment.relatedPaymentId != null || payment.method !== "bank" || payment.reference != null ||
    !validDay(payment.date) || payment.date < source.issueDate || payment.date > storeDay(undefined, payment.recordedAt) ||
    payment.date > storeDay() || reversal.date !== payment.date || reversal.amount !== payment.amount || reversal.currency !== payment.currency) return null;
  return { ...prior, method: "bank", reference: null, requiresBankEvidence: true, originalNumber: source.invoiceNumber };
}

function details(invoice: InvoiceDetails) {
  const copy = cloneApiState(invoice);
  copy.isPractice = tenants.find(tenant => tenant.id === invoice.tenantId)?.isPractice ?? false;
  copy.asOf = storeDay();
  copy.priorPayment = priorPayment(invoice);
  if (outstanding(copy)) copy.status = copy.dueDate && copy.dueDate < copy.asOf ? "overdue" : "issued";
  return copy;
}

function event(row: InvoiceDetails, kind: InvoiceEvent["kind"], date: string, reason?: string, relatedPaymentId?: string) {
  const payment = kind === "payment" || kind === "refund";
  row.events.push({
    id: uid("evt"), kind, date, amount: row.amount, currency: row.currency, actorAdminId: "admin_1",
    recordedAt: new Date().toISOString(), reason, relatedPaymentId,
    method: payment ? row.paymentMethod : null, reference: payment ? row.paymentReference : null,
  });
}

const record = (id: string) => platformInvoices.find(v => v.id === id) ?? invalid("invoiceId");

async function createInvoice(input: InvoiceInput) {
  const tenant = tenants.find(t => t.id === input.tenantId);
  const sub = subscriptions.find(s => s.id === input.subscriptionId && s.tenantId === input.tenantId) ?? invalid("subscriptionId");
  if (tenant?.status !== "active" || subscriptionPaused(sub) || !["active", "past_due"].includes(sub.status) || sub.cancelledAt ||
    sub.currency !== "ILS" || !sub.rate || sub.rate < 0) invalid("subscriptionId");
  if (sub.revision !== input.termsVersion) invalid("termsVersion");
  const plan = planDefinitions.find(p => p.active && p.id === sub.planId && p.currency === "ILS" && p.code === tenant.plan) ?? invalid("planId");
  if (!(input.amount > 0) || readMoney(String(input.amount)) !== input.amount || input.currency !== "ILS") invalid("amount");
  if (!validDay(input.periodStart)) invalid("periodStart");
  if (!validDay(input.periodEnd) || input.periodEnd <= input.periodStart) invalid("periodEnd");
  const today = storeDay();
  if (!validDay(input.dueDate) || input.dueDate < today) invalid("dueDate");
  const quote = serviceQuote(sub, input.periodStart, input.periodEnd, today);
  if (sub.legacyManualAccess || !sub.anchorDate || !quote) invalid("servicePeriod");
  if (quote.rate !== input.rate || quote.billingInterval !== input.billingInterval) invalid("termsVersion");
  if ((input.amount !== quote.rate || anniversary(input.periodStart, input.billingInterval, quote.anchorDate) !== input.periodEnd)
    && !input.overrideReason?.trim()) invalid("overrideReason");
  const original = input.replacesInvoiceId ? record(input.replacesInvoiceId) : undefined;
  if (original) {
    if (original.tenantId !== tenant.id || !outstanding(original) || !input.correctionReason?.trim()) invalid("correctionReason");
    if (original.revision !== input.replacesRevision) invalid("revision");
  }
  if (platformInvoices.some(row => row.tenantId === tenant.id && billed(row) && row.id !== original?.id &&
    (!row.periodStart || !row.periodEnd || row.periodStart >= row.periodEnd ||
      (row.periodStart < input.periodEnd && row.periodEnd > input.periodStart)))) invalid("periodStart");
  const row: InvoiceDetails = {
    ...input, id: uid("inv"), invoiceNumber: numberForYear(today), revision: 1, issuedAt: new Date().toISOString(),
    asOf: today, issueDate: today, status: "issued", collectionReview: false, conflict: false, events: [],
    planId: plan.id, planName: plan.name, planNameAr: plan.nameAr,
  };
  if (original) {
    const before = details(original);
    original.status = "void";
    original.replacedById = row.id;
    original.revision++;
    event(original, "void", today, input.correctionReason);
    appendAuditLog({ tenantId: tenant.id, targetId: original.id, targetType: "invoice", action: "invoice.voided",
      before, after: { ...original, replacementNumber: row.invoiceNumber }, reason: input.correctionReason });
  }
  const reason = input.correctionReason ?? input.overrideReason;
  event(row, "issued", today, reason);
  platformInvoices.unshift(row);
  appendAuditLog({ tenantId: tenant.id, targetId: row.id, targetType: "invoice", action: "invoice.created",
    after: { ...row, originalNumber: original?.invoiceNumber }, reason });
  return ok(details(row));
}

async function changeInvoice(id: string, input: InvoiceChange) {
  const invoice = record(id);
  if (invoice.revision !== input.revision) invalid("revision");
  const before = details(invoice);
  const today = before.asOf;
  const reason = "reason" in input ? input.reason.trim() : undefined;
  if (input.operation !== "pay" && !reason) invalid("reason");
  if ("paymentReference" in input) {
    if (!input.paymentReference.trim()) invalid("paymentReference");
    if (invoice.currency !== "ILS" || input.amount !== invoice.amount) invalid("amount");
    if (!["bank", "cash", "card", "other"].includes(input.paymentMethod)) invalid("paymentMethod");
  }
  if (input.operation === "pay") {
    if (!outstanding(invoice)) invalid("invoiceId");
    if (needsInvoiceReview(invoice)) invalid("periodStart");
    if (input.currency !== undefined && input.currency !== invoice.currency) invalid("currency");
    const prior = before.priorPayment;
    if (input.reversalId || input.bankEvidenceVerified !== undefined) {
      if (!prior || prior.reversalId !== input.reversalId || input.paidAt !== prior.date || input.paymentMethod !== prior.method ||
        (prior.reference !== null && input.paymentReference.trim() !== prior.reference)) invalid("reversalId");
      if (prior.requiresBankEvidence !== input.bankEvidenceVerified) invalid("bankEvidenceVerified");
      if (prior.requiresBankEvidence && (input.paymentReference.trim().length > 120 || /\p{C}/u.test(input.paymentReference.trim()))) invalid("paymentReference");
      if (prior.requiresBankEvidence && platformInvoices.some(row => row.tenantId === invoice.tenantId &&
        row.events.some(e => (e.kind === "payment" || e.kind === "refund") && e.method === "bank" &&
          e.reference?.trim().toLowerCase() === input.paymentReference.trim().toLowerCase()))) invalid("paymentReference");
    }
    if (!validDay(input.paidAt) || (!input.reversalId && input.paidAt < invoice.issueDate) || input.paidAt > today) invalid("paidAt");
    if (input.paymentMethod === "bank" && platformInvoices.some(row => row.tenantId === invoice.tenantId &&
      ["paid", "refunded"].includes(row.status) && row.paymentMethod === "bank" &&
      row.paymentReference?.toLowerCase() === input.paymentReference.trim().toLowerCase())) invalid("paymentReference");
    Object.assign(invoice, { status: "paid", paidAt: input.paidAt, paymentMethod: input.paymentMethod, paymentReference: input.paymentReference.trim() });
    event(invoice, "payment", input.paidAt, undefined, input.reversalId);
  } else if (input.operation === "void") {
    if (!outstanding(invoice) && invoice.status !== "draft") invalid("invoiceId");
    invoice.status = "void";
    event(invoice, "void", today, reason);
  } else {
    const original = invoice.events[invoice.events.length - 1];
    if (invoice.status !== "paid" || original?.kind !== "payment") invalid("invoiceId");
    if (input.operation === "refund") {
      if (!input.confirmed || !validDay(input.refundedAt) || input.refundedAt < original.date || input.refundedAt > today) invalid("refundedAt");
      if (input.paymentMethod === "bank" && platformInvoices.some(row => row.tenantId === invoice.tenantId &&
        row.events.some(e => e.kind === "refund" && e.method === "bank" &&
          e.reference?.toLowerCase() === input.paymentReference.trim().toLowerCase()))) invalid("paymentReference");
      invoice.status = "refunded";
      event(invoice, "refund", input.refundedAt, reason, original.id);
      const refund = invoice.events[invoice.events.length - 1];
      refund.method = input.paymentMethod;
      refund.reference = input.paymentReference.trim();
    } else {
      Object.assign(invoice, { status: "issued", paidAt: null, paymentMethod: null, paymentReference: null });
      event(invoice, "payment_reversed", original.date, reason, original.id);
    }
  }
  invoice.revision++;
  const verbs = { pay: "invoice.paid", void: "invoice.voided", refund: "invoice.refunded", "reverse-payment": "invoice.payment_reversed" } as const;
  const after = input.operation === "pay" && input.bankEvidenceVerified
    ? { ...invoice, eventId: invoice.events[invoice.events.length - 1].id, reasonCode: "verified_legacy_bank_transfer" }
    : invoice;
  appendAuditLog({ action: verbs[input.operation], targetId: id, targetType: "invoice", tenantId: invoice.tenantId, before, after, reason });
  return ok(details(invoice));
}

export const mockInvoices = {
  listInvoices: (tenantId?: string) => ok<PlatformInvoice[]>(platformInvoices.filter(i => !tenantId || i.tenantId === tenantId).map(details)),
  invoice: async (id: string) => ok(details(record(id))),
  createInvoice,
  changeInvoice,
};
