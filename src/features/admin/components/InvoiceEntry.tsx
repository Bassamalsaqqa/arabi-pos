import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/services/api";
import type { Tenant } from "@/types";
import type { InvoiceChange, InvoiceDetails, PlatformMethod } from "@/types/platform";
import { validDay } from "@/utils/billing";
import { useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { Choice, Field, SaveError } from "./Fields";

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
  const bank = linkBank && row.priorPayment?.requiresBankEvidence ? row.priorPayment : null;
  const receipt = bank ?? (restore ? prior : null);
  const [title, description] = bank ? ["linkBank", "bankEvidenceHint"] as const
    : row.collectionReview ? ["removeLegacy", "legacyImpact"] as const : actions[operation];
  const save = useAdminWrite(() => {
    const revision = row.revision;
    const payment = {
      revision, amount: row.amount, paymentReference: receipt?.reference ?? reference.trim(),
      paymentMethod: receipt?.method ?? method as PlatformMethod,
    };
    const change: InvoiceChange = operation === "pay"
      ? { operation, ...payment, paidAt: receipt?.date ?? date, reversalId: receipt?.reversalId,
        ...(bank && { bankEvidenceVerified: true as const, currency: "ILS" as const }) }
      : operation === "refund" ? { operation, ...payment, refundedAt: date, confirmed: true, reason: reason.trim() }
        : { operation, revision, reason: reason.trim() };
    return api.platform.changeInvoice(row.id, change);
  }, close);
  const stale = ["revision", "invoiceId", "periodStart", "reversalId", "amount"].includes(failedField(save.error) ?? "");
  const locked = save.isPending || save.interrupted || stale;
  const hiddenCharacters = !!bank && /\p{C}/u.test(reference.trim());
  const validPayment = linkBank ? !!bank && !!reference.trim() && !hiddenCharacters
    : !!receipt || !!(validDay(date) && firstDay && date >= firstDay && date <= row.asOf && method && reference.trim());
  const ready = !save.isPending && !stale && (!transfer || (confirmed && validPayment)) && (operation === "pay" || !!reason.trim());
  return <form data-testid="entry-form" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5"
    onSubmit={event => { event.preventDefault(); if (ready) save.mutate(); }}>
    <h2 tabIndex={-1} ref={heading} className="text-lg font-semibold outline-none">{text(title)}</h2>
    <div className="flex flex-wrap items-center justify-between gap-3 border-y py-3">
      <div className="grid gap-0.5">
        <strong><bdi>{name(tenant)}</bdi></strong>
        <span className="text-sm text-muted-foreground"><bdi dir="ltr">{tenant.companyCode}</bdi> · <bdi dir="ltr">{row.invoiceNumber}</bdi></span>
      </div>
      <bdi className="num text-xl font-semibold">{amount(row.amount, row.currency)}</bdi>
    </div>
    <p className="text-sm">{text(description)}</p>
    {imported && <p data-testid="legacy-transfer-warning" className="rounded-lg bg-muted p-3 text-sm font-medium">
      {text(row.events[0].method === "bank" ? "legacyBankWarning" : "legacyNoLink")}
    </p>}
    {row.paidAt && operation !== "pay" && <p className="text-sm text-muted-foreground">
      {text("paymentDate")} · {day(row.paidAt)} {row.paymentReference && <bdi> · {row.paymentReference}</bdi>}
    </p>}
    <fieldset disabled={locked} className="min-w-0 space-y-4">
      {prior && <div className="rounded-lg bg-muted/60 px-3 pb-3 text-sm">
        <Label className="flex min-h-12 cursor-pointer items-center gap-3">
          <input type="checkbox" id="restorePayment" className="size-5 shrink-0 accent-primary" checked={restore}
            onChange={e => { setRestore(e.target.checked); setConfirmed(false); }} />
          {text("reapplyPayment")}
        </Label>
        <div>{day(prior.date)} · {text(prior.method)} · <bdi>{prior.reference}</bdi></div>
        {restore && <p className="mt-1 text-muted-foreground">{text("priorPaymentHint")}</p>}
      </div>}
      {bank && <div className="space-y-1 rounded-lg bg-muted p-3 text-sm">
        <p>{text("oldInvoice")} · <bdi dir="ltr">{bank.originalNumber}</bdi></p>
        <p>{text(bank.method)} · <time dateTime={bank.date}><bdi>{day(bank.date)}</bdi></time></p>
      </div>}
      {transfer && !receipt &&
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice id="entryMethod" label={text(isRefund ? "refundMethod" : "method")} required value={method}
            onChange={e => setMethod(e.target.value as PlatformMethod)}>
            <option value="">{text("chooseMethod")}</option>
            {methods.map(value => <option key={value} value={value}>{text(value)}</option>)}
          </Choice>
          <Field type="date" id="entryDate" label={text(isRefund ? "refundDate" : "paymentDate")} required
            min={firstDay ?? undefined} max={row.asOf} value={date} onChange={e => setDate(e.target.value)}
            hint={!validDay(date) || !firstDay || date < firstDay || date > row.asOf ? text(isRefund ? "invalidRefundDate" : "invalidPaymentDate") : undefined} />
        </div>}
      {transfer && (!receipt || bank) && <Field id="entryReference" label={text(bank ? "bankReference" : "reference")}
        value={reference} required maxLength={120} aria-invalid={hiddenCharacters}
        hint={hiddenCharacters ? text("retypeBankReference") : undefined}
        onChange={e => { setReference(e.target.value); if (bank) setConfirmed(false); }} />}
      {operation !== "pay" && <Field id="entryReason" required maxLength={500} label={text("reason")}
        value={reason} onChange={e => setReason(e.target.value)} />}
      {transfer && <Label htmlFor="entryConfirmed" className="flex min-h-11 cursor-pointer items-center gap-3">
        <input id="entryConfirmed" required type="checkbox" disabled={!!bank && !validPayment} className="size-5 shrink-0 accent-primary" checked={confirmed}
          onChange={e => setConfirmed(e.target.checked)} />
        {text(bank ? "confirmBankEvidence" : isRefund ? "returnedAll" : "receivedAll")}
      </Label>}
    </fieldset>
    <SaveError error={save.error} reload={stale ? reload : undefined} labels={{
      paidAt: "invalidPaymentDate", refundedAt: "invalidRefundDate", periodStart: "periodOverlap", paymentReference: "paymentRefUsed",
      revision: "pastInvoice", invoiceId: "pastInvoice", amount: "pastInvoice", reversalId: "paymentLink", bankEvidenceVerified: "bankEvidenceHint",
    }} />
    <div className="flex flex-wrap gap-2">
      <Button data-testid="confirm-entry" type="submit" disabled={!ready} variant={operation === "pay" ? "default" : "destructive"}
        className="max-w-full whitespace-normal">
        {save.interrupted ? t("common.retry") : text(title)}
      </Button>
      <Button type="button" variant="outline" disabled={locked} onClick={() => close()}>{t("common.cancel")}</Button>
    </div>
  </form>;
}
