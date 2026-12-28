import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/services/api";
import type { Tenant } from "@/types";
import type { InvoiceChange, InvoiceDetails, PlatformMethod } from "@/types/platform";
import { validDay } from "@/utils/billing";
import { useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { Field, SaveError } from "./Fields";

const actions = {
  pay: ["payBill", "payDescription"], refund: ["refundBill", "refundDescription"],
  "reverse-payment": ["reverseBill", "reverseDescription"], void: ["voidBill", "voidDescription"],
} as const;
const methods = ["cash", "bank", "card", "other"] as const;
type Operation = InvoiceChange["operation"];

export interface Entry { row: InvoiceDetails; tenant: Tenant; operation: Operation; linkBank?: boolean }

export function InvoiceEntry({ row, tenant, operation, linkBank, close, reload }: Entry & {
  close: (result?: InvoiceDetails) => void; reload: () => void;
}) {
  const { name, text, t, day, amount } = usePlatform();
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(row.asOf);
  const [method, setMethod] = useState<PlatformMethod | "">("");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [restore, setRestore] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const transfer = operation === "pay" || operation === "refund";
  const isRefund = operation === "refund";
  const firstDay = isRefund ? row.paidAt : row.issueDate;
  const imported = operation === "reverse-payment" && row.termsVersion == null && row.revision === 1
    && row.events[0]?.kind === "payment" && !row.events[0].reference;
  const prior = operation === "pay" && !row.priorPayment?.requiresBankEvidence ? row.priorPayment : null;
  const bank = operation === "pay" && linkBank && row.priorPayment?.requiresBankEvidence ? row.priorPayment : null;
  const receipt = bank ?? (restore ? prior : null);
  const effectiveMethod = receipt?.method ?? method;
  const effectiveDate = receipt?.date ?? date;
  const [title, description] = bank ? ["linkBank", "bankEvidenceHint"] as const
    : row.collectionReview ? ["removeLegacy", "legacyImpact"] as const : actions[operation];
  const save = useAdminWrite(() => {
    const revision = row.revision;
    const payment = {
      revision, amount: row.amount, paymentReference: receipt?.reference ?? reference.trim(),
      paymentMethod: effectiveMethod as PlatformMethod,
    };
    const change: InvoiceChange = operation === "pay"
      ? { operation, ...payment, paidAt: effectiveDate, reversalId: receipt?.reversalId,
        ...(bank && { bankEvidenceVerified: true as const, currency: "ILS" as const }) }
      : operation === "refund" ? { operation, ...payment, refundedAt: effectiveDate, confirmed: true, reason: reason.trim() }
        : { operation, revision, reason: reason.trim() };
    return api.platform.changeInvoice(row.id, change);
  }, close);
  const stale = ["revision", "invoiceId", "periodStart", "reversalId", "amount"].includes(failedField(save.error) ?? "");
  const locked = save.isPending || save.interrupted || stale;
  const hiddenCharacters = (bank || method === "bank") && /\p{C}/u.test(reference.trim());
  const validDate = validDay(date) && !!firstDay && date >= firstDay && date <= row.asOf;
  const total = amount(row.amount, row.currency);
  const validPayment = linkBank ? !!bank && !!reference.trim() && !hiddenCharacters
    : !!receipt || !!(validDate && method && reference.trim() && !hiddenCharacters);
  const reasonReady = operation === "pay" || !!reason.trim();
  const ready = !save.isPending && !stale && reasonReady && (!transfer || (confirmed && validPayment));
  return <form data-testid="entry-form" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5"
    onSubmit={event => { event.preventDefault(); if (ready) save.mutate(); }}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 tabIndex={-1} ref={heading} className="text-lg font-semibold outline-none">{text(title)}</h2>
      <bdi className="num text-2xl font-bold">{total}</bdi>
    </div>
    {!transfer && <div className="grid gap-0.5">
      <strong><bdi>{name(tenant)}</bdi></strong>
      <span className="text-sm text-muted-foreground"><bdi dir="ltr">{tenant.companyCode}</bdi> · <bdi dir="ltr">{row.invoiceNumber}</bdi></span>
    </div>}
    <p className="text-sm">{text(description)}</p>
    {imported && <p data-testid="legacy-transfer-warning" className="rounded-lg bg-muted p-3 text-sm font-medium">
      {text(row.events[0].method === "bank" ? "legacyBankWarning" : "legacyNoLink")}
    </p>}
    {row.paidAt && operation !== "pay" && <p className="text-sm text-muted-foreground">
      {text("paymentDate")} · {day(row.paidAt)} {row.paymentReference && <bdi> · {row.paymentReference}</bdi>}
    </p>}
    <fieldset disabled={locked} className="min-w-0 space-y-4" onChange={() => {
      setConfirmed(false);
      if (save.isError && !locked) save.reset();
    }}>
      {prior && <div className="rounded-lg bg-muted/60 px-3 pb-3 text-sm">
        <Label className="flex min-h-12 cursor-pointer items-center gap-3">
          <input type="checkbox" id="restorePayment" className="size-5 shrink-0 accent-primary" checked={restore}
            onChange={e => setRestore(e.target.checked)} />
          {text("reapplyPayment")}
        </Label>
        <div>{day(prior.date)} · {text(prior.method)} · <bdi>{prior.reference}</bdi></div>
        {restore && <p className="mt-1 text-muted-foreground">{text("priorPaymentHint")}</p>}
      </div>}
      {bank && <p className="rounded-lg bg-muted p-3 text-sm">
        {text("oldInvoice")} · <bdi dir="ltr">{bank.originalNumber}</bdi>
      </p>}
      {transfer && !receipt && <fieldset id="entryMethod" className="min-w-0">
        <legend className="mb-1.5 text-sm font-medium">{text(isRefund ? "refundMethod" : "method")}</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[auto_auto_auto_auto]">
          {methods.map(value => <Label key={value}
            className="flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-input px-2 py-1.5 has-[:checked]:border-primary has-[:checked]:bg-primary-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
            <input type="radio" name="entryMethod" required value={value} className="size-5 shrink-0 accent-primary"
              checked={method === value} onChange={() => setMethod(value)} />
            {text(value)}
          </Label>)}
        </div>
      </fieldset>}
      {transfer && (!receipt || bank) && <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Field id="entryReference" label={text(bank || method === "bank" ? "bankReference" : "reference")}
          value={reference} required maxLength={120} aria-invalid={hiddenCharacters || failedField(save.error) === "paymentReference"}
          autoCapitalize="none" spellCheck={false} hint={hiddenCharacters ? text("retypeBankReference") : undefined}
          onChange={e => setReference(e.target.value)} />
        {!bank && <Field type="date" id="entryDate" label={text(isRefund ? "refundDate" : "paymentDate")} required
          min={firstDay ?? undefined} max={row.asOf} value={date} onChange={e => setDate(e.target.value)}
          aria-invalid={!validDate} hint={!validDate ? text(isRefund ? "invalidRefundDate" : "invalidPaymentDate") : undefined} />}
      </div>}
      {operation !== "pay" && <Field id="entryReason" required maxLength={500} label={text("reason")}
        value={reason} onChange={e => setReason(e.target.value)} />}
    </fieldset>
    {transfer && <Label htmlFor="entryConfirmed"
      className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
      <input id="entryConfirmed" required type="checkbox" disabled={locked || !validPayment || !reasonReady} className="size-6 shrink-0 accent-primary"
        checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
      <span className="grid min-w-0 gap-1">
        <span>{text(bank ? "confirmBankEvidence" : receipt ? "confirmReapply" : isRefund ? "returnedAll" : "receivedAll")}</span>
        <strong className="flex flex-wrap gap-x-3 text-base">
          <bdi className="num">{total}</bdi>
          {effectiveMethod && <bdi>{text(effectiveMethod)}</bdi>}
          {validDay(effectiveDate) && <time dateTime={effectiveDate}><bdi>{day(effectiveDate)}</bdi></time>}
        </strong>
        <strong><bdi>{name(tenant)}</bdi></strong>
        <span className="flex flex-wrap gap-x-3">
          <bdi dir="ltr">{tenant.companyCode}</bdi><bdi dir="ltr">{row.invoiceNumber}</bdi>
        </span>
      </span>
    </Label>}
    {save.interrupted && transfer && <p className="text-sm font-medium">{text("retryEntry")}</p>}
    <SaveError error={save.error} reload={stale ? reload : undefined} labels={{
      paidAt: "invalidPaymentDate", refundedAt: "invalidRefundDate", periodStart: "periodOverlap", paymentReference: "paymentRefUsed",
      revision: "pastInvoice", invoiceId: "pastInvoice", amount: "pastInvoice", reversalId: "paymentLink", bankEvidenceVerified: "bankEvidenceHint",
    }} />
    <div className="flex flex-wrap gap-2">
      <Button data-testid="confirm-entry" type="submit" disabled={!ready} variant={operation === "pay" ? "default" : "destructive"}
        className="min-h-12 max-w-full flex-auto whitespace-normal">
        {save.isPending ? t("common.loading") : save.interrupted ? t("common.retry") : text(title)}
      </Button>
      <Button type="button" variant="outline" disabled={locked} onClick={() => close()}>{t("common.cancel")}</Button>
    </div>
  </form>;
}
