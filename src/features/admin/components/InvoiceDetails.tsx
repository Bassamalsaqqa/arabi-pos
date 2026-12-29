import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import type { Tenant } from "@/types";
import type { InvoiceDetails as Bill, InvoiceEvent } from "@/types/platform";
import { needsInvoiceReview } from "@/utils/billing";
import { signedEventAmount } from "@/utils/companyBalance";
import { invoiceQuery } from "../queries";
import { usePlatform } from "../usePlatform";
import { Back, Pair } from "./Fields";
import { InvoiceEntry, type Entry } from "./InvoiceEntry";
import { PracticeBadge } from "./Practice";
import { InvoiceAction, InvoiceStatus } from "./InvoiceList";

const events = {
  issued: "eventIssue", payment: "eventPay", refund: "eventRefund", void: "eventVoid",
  payment_reversed: "eventReverse", legacy_payment_removed: "eventLegacy", payment_review: "eventReview",
} as const;

function History({ rows }: { rows: InvoiceEvent[] }) {
  const { text, time, day, amount } = usePlatform();
  return <section data-testid="bill-history" className="min-w-0 surface-panel px-4 sm:px-6">
    <h2 className="py-4 text-base font-semibold">{text("invoiceChanges")}</h2>
    {!rows.length && <p className="pb-4 sm:pb-6 text-sm text-muted-foreground">{text("noEvents")}</p>}
    <ol className="text-sm">
      {rows.slice().reverse().map(event => {
        const method = event.method;
        const known = method === "bank" || method === "cash" || method === "card" || method === "other";
        return <li key={event.id} className="space-y-1 border-t py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold">{text(event.kind === "payment" && event.relatedPaymentId ? "linkPayment" : events[event.kind])}</span>
            <bdi className="num">{amount(signedEventAmount(event), event.currency)}</bdi>
          </div>
          <div>{day(event.date)} {method && <> · <bdi>{known ? text(method) : method}</bdi></>}
            {event.reference && <> · <bdi>{event.reference}</bdi></>}</div>
          {event.reason && <p dir="auto">{event.reason}</p>}
          <p className="text-muted-foreground">{text("recorded")} · {time(event.recordedAt)}</p>
        </li>;
      })}
    </ol>
  </section>;
}

export function InvoiceDetails({ row, tenant, fromCompany, reload, refreshing, error }: {
  row: Bill; tenant?: Tenant; fromCompany: boolean; reload: () => Promise<{ isSuccess: boolean }>; refreshing: boolean; error: boolean;
}) {
  const { text, name, locale, time, day, amount } = usePlatform();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const origin = new URLSearchParams(params);
  origin.delete("invoice");
  const linkedInvoice = (id: string) => {
    const next = new URLSearchParams(origin);
    next.set("invoice", id);
    return "?" + next;
  };
  const [entry, setEntry] = useState<Entry>();
  const status = useRef<HTMLSpanElement>(null);
  const started = useRef(false);
  useEffect(() => {
    if (entry) started.current = true;
    else if (started.current) status.current?.focus();
  }, [entry]);
  const close = (bill?: Bill) => {
    if (bill) client.setQueryData(invoiceQuery(bill.id).queryKey, bill);
    setEntry(undefined);
  };
  const current = entry?.row ?? row;
  const open = row.status === "issued" || row.status === "overdue";
  const paid = row.status === "paid" && row.currency === "ILS";
  const legacy = row.collectionReview && row.revision === 1 && row.termsVersion == null;
  const canReverse = paid && (legacy || !row.collectionReview);
  const needsReview = needsInvoiceReview(row);
  const company = `/admin/tenants?tenant=${row.tenantId}&tab=invoices`;
  const view = origin.get("view");
  const companyBack = view ? company + "&view=" + encodeURIComponent(view) : company;
  const canLinkBank = open && !needsReview && row.priorPayment?.requiresBankEvidence;
  const start = (operation: Entry["operation"], linkBank = false) => {
    if (tenant) setEntry({ row, tenant, operation, linkBank });
  };
  return <div data-testid="bill-details">
    {view === "collections" ? <Back to={"?" + origin}>{text("statement")}</Back>
      : <Back to={tenant && fromCompany ? companyBack : "/admin/invoices"}>{tenant && fromCompany ? name(tenant) : text("invoices")}</Back>}
    <PageHeader title={row.invoiceNumber} subtitle={(row.isPractice || tenant?.isPractice) &&
      <><PracticeBadge /> {text("practiceExcluded")}</>} actions={!entry && <span ref={status} tabIndex={-1} className="outline-none">
      <InvoiceStatus row={row} />
    </span>} divider={false} />
    {error && <QueryState query={{ isError: true, refetch: reload }} />}
    <div className="platform-split">
      {entry ? <InvoiceEntry {...entry} close={close} reload={async () => { if ((await reload()).isSuccess) close(); }} /> :
        <section className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {tenant ? <Link className="inline-flex min-h-11 items-center font-semibold text-primary hover:underline" to={company}><bdi>{name(tenant)}</bdi></Link>
                : <span>{text("missingShop")}</span>}
              <div className="text-sm text-muted-foreground"><bdi dir="ltr">{tenant?.companyCode}</bdi></div>
            </div>
            <bdi className="num text-2xl font-bold">{amount(row.amount, row.currency)}</bdi>
          </div>
          {needsReview && <p className="text-sm font-medium text-destructive">
            {text(row.collectionReview ? "legacyCollection" : row.conflict ? "periodOverlap" : "invoiceIncomplete")}
          </p>}
          {tenant && (open || canReverse || row.status === "draft") && <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {canLinkBank && <Button data-testid="bill-link-bank" disabled={refreshing || error}
                onClick={() => start("pay", true)}>{text("linkBank")}</Button>}
              {open && !needsReview && <Button data-testid="bill-pay" variant={canLinkBank ? "outline" : "default"}
                disabled={refreshing || error} onClick={() => start("pay")}>{text(canLinkBank ? "newPayment" : "payBill")}</Button>}
              {open && <InvoiceAction tenantId={row.tenantId}>
                <Button asChild variant="outline"><Link data-testid="bill-replace" to={"/admin/invoices?replace=" + row.id}>
                  {text("replaceBill")}
                </Link></Button>
              </InvoiceAction>}
              {(open || row.status === "draft") && <Button variant="ghost" data-testid="bill-void" className="text-destructive"
                disabled={refreshing || error} onClick={() => start("void")}>{text("voidBill")}</Button>}
              {paid && !row.collectionReview && <Button data-testid="bill-refund" variant="outline" disabled={refreshing || error}
                onClick={() => start("refund")}>{text("refundBill")}</Button>}
              {canReverse && <Button data-testid="bill-reverse-payment" variant="outline" disabled={refreshing || error}
                onClick={() => start("reverse-payment")} className="max-w-full whitespace-normal">{text(legacy ? "removeLegacy" : "reverseBill")}</Button>}
            </div>
            {open && !needsReview && <p className="text-sm text-muted-foreground">{text("fullPayment")}</p>}
          </div>}
          <dl>
            <Pair label={text("billDate")}>{time(row.issuedAt)}</Pair>
            <Pair label={text("dueDate")}>{day(row.dueDate)}</Pair>
            {row.paidAt && <Pair label={text("paymentDate")}>{day(row.paidAt)}</Pair>}
            <Pair label={text("plan")}>{(locale === "ar" && row.planNameAr) || row.planName || row.planId}</Pair>
            <Pair label={text("interval")}>{row.billingInterval && text(row.billingInterval)}</Pair>
            <Pair label={text("rate")}>{amount(row.rate, row.currency)}</Pair>
            <Pair label={text("periodFrom")}>{day(row.periodStart)}</Pair>
            <Pair label={text("endsAtMidnight")}>{day(row.periodEnd)}</Pair>
            {row.overrideReason && <Pair label={text("overrideReason")}>{row.overrideReason}</Pair>}
            {row.note && <Pair label={text("internalNote")}>{row.note}</Pair>}
          </dl>
          <div className="flex flex-wrap gap-x-4 text-sm font-medium text-primary underline underline-offset-4 empty:hidden [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
            {row.replacesInvoiceId && <Link to={linkedInvoice(row.replacesInvoiceId)}>{text("viewOriginal")}</Link>}
            {row.replacedById && <Link to={linkedInvoice(row.replacedById)}>{text("viewReplacement")}</Link>}
          </div>
        </section>}
      <History rows={current.events} />
    </div>
  </div>;
}
