import { useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { api } from "@/services/api";
import type { CollectionFilters, CollectionPage, CollectionRow } from "@/types/platform";
import { validDay } from "@/utils/billing";
import { addDays, storeDay } from "@/utils/storeTime";
import { failedField, usePlatform } from "../usePlatform";
import { Back, Field } from "./Fields";

function Period({ page, refresh }: { page: CollectionPage; refresh: () => void }) {
  const { text } = usePlatform();
  const [params, setParams] = useSearchParams();
  const [from, setFrom] = useState(page.from);
  const [to, setTo] = useState(page.to);
  const valid = validDay(from) && validDay(to) && from <= to && to <= page.asOf && addDays(from, 30) >= to;

  function apply() {
    if (from === page.from && to === page.to) return refresh();
    const next = new URLSearchParams(params);
    next.set("from", from);
    next.set("to", to);
    setParams(next);
  }

  return <form className="space-y-2" onSubmit={event => { event.preventDefault(); if (valid) apply(); }}>
    <div className="grid min-w-0 items-end gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <Field id="statement-from" type="date" dir="ltr" label={text("statementFrom")} value={from}
        max={page.asOf} required onChange={e => setFrom(e.target.value)} />
      <Field id="statement-to" type="date" dir="ltr" label={text("statementTo")} value={to}
        max={page.asOf} required onChange={e => setTo(e.target.value)} />
      <Button type="submit" disabled={!valid}>{text("statementApply")}</Button>
    </div>
    {valid ? <p className="text-sm text-muted-foreground">{text("statementPeriod")}</p>
      : <p role="alert" className="text-sm text-destructive">{text("statementRange")}</p>}
  </form>;
}

const kinds = { payment: "eventPay", refund: "eventRefund", payment_reversed: "eventReverse" } as const;

function Entry({ row, page }: { row: CollectionRow; page: CollectionPage }) {
  const { text, locale, amount, day, time } = usePlatform();
  const { method } = row;
  const known = method === "bank" || method === "cash" || method === "card" || method === "other";
  const linked = row.kind === "payment" && !!row.relatedPaymentId;
  const period = { view: "collections", from: page.from, to: page.to };
  const invoice = (id: string) => {
    const next = new URLSearchParams({ ...period, invoice: id });
    if (page.company) next.set("tenant", page.company.id);
    return "/admin/invoices?" + next;
  };
  const company = new URLSearchParams({ ...period, tenant: row.tenantId });
  const link = "inline-flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 text-sm font-medium text-primary underline underline-offset-4";

  return <li className="min-w-0 px-4 py-3 sm:px-6">
    {!page.company && (row.name ? <Link className={link} to={"/admin/invoices?" + company}>
      <bdi>{(locale === "ar" && row.nameAr) || row.name}</bdi><bdi dir="ltr">{row.companyCode}</bdi>
    </Link> : <p className="text-sm text-muted-foreground">{text("missingShop")}</p>)}
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <strong className="font-semibold">{text(linked ? "linkPayment" : kinds[row.kind])}</strong>
      <bdi className="num text-lg font-bold">{amount(row.amount, page.currency)}</bdi>
    </div>
    <div className="flex flex-wrap gap-x-3 text-sm">
      <span>{text("statementDate")} · <time dateTime={row.date}><bdi>{day(row.date)}</bdi></time></span>
      {method && <bdi>{known ? text(method) : method}</bdi>}
      {storeDay(page.timezone, row.recordedAt) !== row.date && <span className="text-muted-foreground">
        {text("recorded")} · <time dateTime={row.recordedAt}><bdi>{time(row.recordedAt)}</bdi></time>
      </span>}
    </div>
    <div className="flex flex-wrap gap-x-4">
      <Link className={link} to={invoice(row.invoiceId)}>{text("viewInvoice")} <bdi dir="ltr">{row.invoiceNumber}</bdi></Link>
      {row.relatedInvoiceId && row.relatedInvoiceId !== row.invoiceId && <Link className={link} to={invoice(row.relatedInvoiceId)}>
        {text("oldInvoice")} <bdi dir="ltr">{row.relatedInvoiceNumber}</bdi>
      </Link>}
    </div>
  </li>;
}

export function CollectionStatement() {
  const { text, name, amount, day } = usePlatform();
  const [params] = useSearchParams();
  const tenantId = params.get("tenant") ?? undefined;
  const from = params.get("from") ?? undefined;
  const to = params.get("to") ?? undefined;
  const client = useQueryClient();
  const queryKey = ["admin", "collections", tenantId, from, to];
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: { from, to } as CollectionFilters,
    queryFn: ({ pageParam }) => api.platform.collections({ ...pageParam, tenantId }),
    getNextPageParam: (last): CollectionFilters | undefined =>
      last.nextCursor ? { from: last.from, to: last.to, before: last.nextCursor } : undefined,
    staleTime: 0, retry: false,
  });
  // Restart with the original filters only. Never replay the previous page count after a change.
  const refresh = () => client.resetQueries({ queryKey, exact: true });
  const pages = query.data?.pages ?? [];
  const first = pages[0];
  const company = first?.company;
  const automatic = from === undefined && to === undefined;
  // Continuations use explicit dates. A new local day moves only the default month-to-date range.
  const changed = failedField(query.error) === "before" || pages.some(page =>
    page.company?.id !== company?.id || page.from !== first.from || page.to !== first.to ||
    page.count !== first.count || page.collected !== first.collected || (automatic && page.asOf !== first.asOf));
  const back = tenantId ? "/admin/tenants?tenant=" + encodeURIComponent(tenantId) + "&tab=invoices" : "/admin";
  const month = new URLSearchParams({ view: "collections" });
  if (tenantId !== undefined) month.set("tenant", tenantId);

  if (company?.isPractice) return <>
    <Back to={back}>{text("invoices")}</Back>
    <PageHeader title={name(company)} subtitle={text("practiceExcluded")} />
  </>;
  return <>
    <Back to={back}>{text(tenantId ? "invoices" : "recent")}</Back>
    <PageHeader title={text("statement")} divider={false} subtitle={first && (company
      ? <><bdi>{name(company)}</bdi> · <bdi dir="ltr">{company.companyCode}</bdi></> : text("allCompanies"))}
      actions={!automatic && <Button asChild variant="outline">
        <Link to={"?" + month}>{text("statementMonth")}</Link>
      </Button>} />
    {!first || (!query.isFetchedAfterMount && query.isFetching) || (query.isError && !query.isFetchNextPageError && !changed)
      ? <QueryState query={{ isError: query.isError, refetch: refresh }} /> : <div className="space-y-4">
      <Period key={[tenantId, first.from, first.to].join(":")} page={first} refresh={refresh} />
      {changed ? <div role="alert" className="flex flex-wrap items-center justify-between gap-2">
        {text("statementChanged")}<Button disabled={query.isFetching} onClick={() => void refresh()}>{text("refresh")}</Button>
      </div> : <>
        <section aria-label={text("statementNet")} className="surface-panel">
          <header className="space-y-1 rounded-t-xl bg-primary-soft p-4 sm:px-6">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-semibold">
              <h2>{text("statementNet")}</h2>
              <bdi data-testid="statement-net" className="num text-xl font-bold">{amount(first.collected, first.currency)}</bdi>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 text-sm">
              <span><bdi>{day(first.from)}</bdi> – <bdi>{day(first.to)}</bdi></span>
              <span>{text("statementCount")} · <bdi>{first.count}</bdi></span>
            </div>
          </header>
          {first.count === 0 ? <p role="status" className="p-4 text-muted-foreground">{text("statementEmpty")}</p>
            : <ol className="divide-y" data-testid="collection-rows">
              {pages.flatMap(page => page.rows).map(row => <Entry key={row.id} row={row} page={first} />)}
            </ol>}
        </section>
        {query.isFetchNextPageError ? <QueryState query={{ isError: true, refetch: query.fetchNextPage }} />
          : query.hasNextPage && <Button variant="outline" className="w-full" disabled={query.isFetching}
            onClick={() => void query.fetchNextPage()}>{text("more")}</Button>}
      </>}
    </div>}
  </>;
}
