import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { AmountInput } from "@/components/AmountInput";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { searchKey } from "@/utils/searchKey";
import { useRecordParam } from "@/hooks/useRecordParam";
import { api } from "@/services/api";
import type { PlanDefinition, Subscription, Tenant } from "@/types";
import type { InvoiceDetails } from "@/types/platform";
import { anniversary, invoiceAllowed, serviceQuote, subscriptionPaused, validDay } from "@/utils/billing";
import { readMoney } from "@/utils/numbers";
import { storeDay } from "@/utils/storeTime";
import { companiesQuery, invoiceQuery, plansQuery, subscriptionQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { Back, Choice, Field, Pair, SaveError } from "./Fields";

function CompanyPicker({ companies, value, pick, fixed }: {
  companies: Tenant[]; value: string; pick: (id?: string) => void; fixed: boolean;
}) {
  const { name, text } = usePlatform();
  const [search, setSearch] = useState("");
  const term = searchKey(search);
  const options = term ? companies.filter(c =>
    searchKey([c.name, c.nameAr, c.companyCode].join(" ")).includes(term)) : companies;
  return <div className="grid gap-4">
    {!fixed && companies.length > 20 && <Field type="search" id="companyFilter" label={text("billSelect")}
      value={search} onChange={e => {
        setSearch(e.target.value);
        if (value) pick();
      }} />}
    <Choice label={text("company")} id="billCompany" value={value} disabled={fixed} onChange={e => { setSearch(""); pick(e.target.value); }}>
      <option value="">{text("pickCompany")}</option>
      {options.map(c => <option value={c.id} key={c.id}>{name(c)} · {c.companyCode}{c.isPractice && " · " + text("practiceOnly")}</option>)}
    </Choice>
  </div>;
}

export function IssueInvoice({ companies, original }: { companies: Tenant[]; original?: InvoiceDetails }) {
  const { text } = usePlatform();
  const [id, pick] = useRecordParam("tenant");
  const tenant = companies.find(row => row.id === (original?.tenantId ?? id));
  const [locked, setLocked] = useState(false);
  const back = original ? "/admin/invoices?invoice=" + original.id
    : tenant ? `/admin/tenants?tenant=${tenant.id}&tab=invoices` : "/admin/invoices";
  return <>
    <Back to={back}>{original ? original.invoiceNumber : text("invoices")}</Back>
    <PageHeader title={text(original ? "replaceBill" : "newInvoice")} divider={false} />
    <fieldset disabled={locked} className="mb-4 min-w-0 max-w-2xl">
      <CompanyPicker companies={companies} value={tenant?.id ?? ""} pick={pick} fixed={!!original} />
    </fieldset>
    {(tenant?.isPractice || original?.isPractice) && <p className="mb-4 text-sm">{text("practiceExcluded")}</p>}
    {!tenant ? <div className="max-w-xl space-y-4">
      {(id || original) && <p role="alert">{text("missingShop")}</p>}
      {!companies.length && <Button asChild><Link to="/admin/tenants?new=1">{text("newShop")}</Link></Button>}
    </div> : <InvoiceTerms key={tenant.id} tenant={tenant} original={original} lock={setLocked} />}
  </>;
}

interface Snapshot { tenant: Tenant; sub: Subscription | null; plan?: PlanDefinition; original?: InvoiceDetails }

function InvoiceTerms({ tenant, original, lock }: {
  tenant: Tenant; original?: InvoiceDetails; lock: (locked: boolean) => void;
}) {
  const current = useQuery(subscriptionQuery(tenant.id));
  const plans = useQuery(plansQuery);
  const client = useQueryClient();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [version, setVersion] = useState(0);
  const [reloading, setReloading] = useState(false);
  const [failed, setFailed] = useState(false);
  const reload = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      const [sub, list, shops, prior] = await Promise.all([
        client.fetchQuery(subscriptionQuery(tenant.id)), client.fetchQuery(plansQuery), client.fetchQuery(companiesQuery),
        original && client.fetchQuery(invoiceQuery(original.id)),
      ]);
      const shop = shops.find(s => s.id === tenant.id);
      if (!shop) return;
      setSnapshot({ tenant: shop, sub, plan: list.find(p => p.id === sub?.planId), original: prior });
      setVersion(n => n + 1);
      setFailed(false);
    } catch { setFailed(true); }
    finally { setReloading(false); }
  };
  // Wait for a fresh read even when this company was selected earlier. Once editing
  // begins, only an explicit reload may replace the terms the operator reviewed.
  if (!snapshot) {
    if (!current.isFetchedAfterMount || !current.isSuccess) return <QueryState query={current} />;
    if (!plans.isFetchedAfterMount || !plans.isSuccess) return <QueryState query={plans} />;
    setSnapshot({ tenant, sub: current.data, plan: plans.data.find(p => p.id === current.data?.planId), original });
    return null;
  }
  return <>
    {failed && <QueryState query={{ isError: true, refetch: reload }} />}
    <InvoiceDraft key={version} snapshot={snapshot} reload={reload} reloading={reloading} lock={lock} />
  </>;
}

function InvoiceDraft({ snapshot, lock, reload, reloading }: {
  snapshot: Snapshot; lock: (locked: boolean) => void; reload: () => void; reloading: boolean;
}) {
  const { text, t, name, amount, day } = usePlatform();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { tenant, plan, sub, original } = snapshot;
  const today = storeDay(undefined, sub?.access.serverTime);
  const from = sub?.billableFrom;
  const suggested = from && sub ? (from > sub.periodStart ? from : sub.periodStart) : "";
  const [start, setStart] = useState(original?.periodStart ?? suggested);
  const [end, setEnd] = useState(original?.periodEnd ?? (sub?.periodEnd && suggested && sub.periodEnd > suggested ? sub.periodEnd : ""));
  const [due, setDue] = useState("");
  const quote = serviceQuote(sub, start, end, today);
  const interval = quote?.billingInterval;
  const rate = quote?.rate;
  const [entered, setValue] = useState(original?.amount.toFixed(2));
  const value = entered ?? rate?.toFixed(2) ?? "";
  const [override, setOverride] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const price = readMoney(value);
  const datesValid = validDay(start) && validDay(end) && end > start;
  const unsupported = validDay(start) && !quote;
  const different = quote && ((price != null && price !== rate)
    || (datesValid && end !== anniversary(start, quote.billingInterval, quote.anchorDate)));
  const save = useAdminWrite(() => api.platform.createInvoice({
    tenantId: tenant.id, subscriptionId: sub!.id, termsVersion: sub!.revision, currency: "ILS",
    billingInterval: interval!, rate: rate!, amount: price!, periodStart: start, periodEnd: end, dueDate: due,
    note: note.trim() || undefined, overrideReason: different ? override.trim() : undefined,
    ...(original && { replacesInvoiceId: original.id, replacesRevision: original.revision, correctionReason: reason.trim() }),
  }), bill => {
    client.setQueryData(invoiceQuery(bill.id).queryKey, bill);
    navigate("/admin/invoices?invoice=" + bill.id + "&tenant=" + tenant.id, { replace: true });
  });

  const stale = ["servicePeriod", "termsVersion", "rate", "planId", "subscriptionId", "revision", "invoiceId"].includes(failedField(save.error) ?? "");
  const locked = save.isPending || save.interrupted || reloading || stale;
  useEffect(() => {
    lock(locked);
    return () => lock(false);
  }, [lock, locked]);

  if (original && !["issued", "overdue"].includes(original.status)) return <p role="alert">{text("pastInvoice")}</p>;
  if (!invoiceAllowed(tenant, sub, plan) || !sub || !from) return <div className="max-w-xl space-y-4">
    <p data-testid="unbillable" role="status">{text(subscriptionPaused(sub) ? "pausedBilling"
      : sub && !from && sub.rate !== 0 && (sub.status === "active" || sub.status === "past_due")
        ? "renewBeforeBilling" : "unbillable")}</p>
    <Button asChild variant="outline"><Link to={`/admin/tenants?tenant=${tenant.id}&tab=subscription`}>{text("manageTerms")}</Link></Button>
  </div>;

  const ready = !save.isPending && !reloading && !stale && !!quote && datesValid && validDay(due) && due >= today &&
    price != null && price > 0 && (!different || !!override.trim()) && (!original || !!reason.trim());
  return <form data-testid="issue-bill" className="platform-split"
    onSubmit={e => { e.preventDefault(); if (ready) save.mutate(); }}>
    <fieldset disabled={locked} className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b pb-4 text-sm">
        <div><bdi className="font-semibold">{name(plan)}</bdi>{interval && " · " + text(interval)}</div>
        {quote && <div className="text-muted-foreground">{text(quote.periodEnd ? "priorPeriod" : "confirmedRate")} · <bdi className="num font-semibold text-foreground">{amount(rate)}</bdi></div>}
      </div>
      {unsupported && <p role="alert" className="text-sm font-medium text-destructive">{text("paidServiceOnly")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="serviceStart" type="date" label={text("periodFrom")} required value={start}
          min={sub.priorPeriods?.length ? undefined : from} aria-invalid={unsupported}
          hint={<>{text("paidFrom")} · <bdi>{day(from)}</bdi></>}
          onChange={event => {
            const next = event.target.value;
            const offer = serviceQuote(sub, next, undefined, today);
            if (offer?.periodEnd) setEnd(offer.periodEnd);
            else if (offer && (!quote || quote.periodEnd || end === anniversary(start, quote.billingInterval, quote.anchorDate))) {
              setEnd(anniversary(next, offer.billingInterval, offer.anchorDate));
            }
            setStart(next);
          }} />
        <Field id="serviceEnd" type="date" label={text("periodUntil")} required value={end} aria-invalid={!!end && !datesValid}
          hint={text(end && start && !datesValid ? "badPeriod" : "serviceHint")} onChange={e => setEnd(e.target.value)} />
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor="billAmount">{text("billAmount")}</Label>
          <AmountInput id="billAmount" required disabled={!quote} value={value} onValueChange={setValue} aria-invalid={price === 0} />
        </div>
        <Field id="dueDate" type="date" label={text("dueDate")} required value={due} min={today}
          hint={text(due && due < today ? "duePast" : "chargeHint")} onChange={e => setDue(e.target.value)} />
      </div>
      {different && <Field id="overrideReason" label={text("overrideReason")} required value={override} maxLength={500}
        onChange={e => setOverride(e.target.value)} />}
      {original && <Field id="correctionReason" label={text("correctionReason")} required value={reason} maxLength={500}
        onChange={e => setReason(e.target.value)} />}
      <Field id="billNote" label={text("billNote")} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
    </fieldset>
    <section className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{text("billSummary")}</h2>
      <div><bdi className="font-semibold">{name(tenant)}</bdi> · <bdi dir="ltr">{tenant.companyCode}</bdi></div>
      <dl>
        {original && <><Pair label={text("oldInvoice")}>{original.invoiceNumber}</Pair>
          <Pair label={text("priorAmount")}>{amount(original.amount, original.currency)}</Pair></>}
        <Pair label={text("billDate")}>{day(today)}</Pair>
        <Pair label={text("periodFrom")}>{day(start)}</Pair>
        <Pair label={text("endsAtMidnight")}>{day(end)}</Pair>
        <Pair label={text("dueDate")}>{day(due)}</Pair>
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {text("paymentDue")}<bdi className="num text-2xl font-bold">{amount(quote ? price : null)}</bdi>
      </div>
      <p className="text-sm text-muted-foreground">{text(original ? "replaceImpact" : "activationNoBilling")}</p>
      <SaveError error={save.error} reload={stale && !reloading ? reload : undefined}
        labels={{ servicePeriod: "paidServiceOnly", termsVersion: "reviewPlan", subscriptionId: "reviewPlan", invoiceId: "pastInvoice", revision: "pastInvoice",
          periodStart: "periodOverlap", periodEnd: "badPeriod", dueDate: "duePast", overrideReason: "overrideReason" }} />
      <Button data-testid="confirm-issue" type="submit" className="w-full" disabled={!ready}>
        {save.interrupted ? t("common.retry") : text(original ? "confirmReplace" : "newInvoice")}
      </Button>
    </section>
  </form>;
}
