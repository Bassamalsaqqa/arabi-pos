import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformChoice } from "./PlatformChoice";
import { searchKey } from "@/utils/searchKey";
import { api } from "@/services/api";
import type { PlatformInvoice, Tenant } from "@/types";
import { needsInvoiceReview, subscriptionPaused } from "@/utils/billing";
import { balanceLabels, inBalance, type BalanceView } from "@/utils/companyBalance";
import { subscriptionQuery } from "../queries";
import { usePlatform } from "../usePlatform";
import { ResultSummary } from "./Fields";
import { PracticeBadge } from "./Practice";
import { CompanyBalance } from "./CompanyBalance";

const states = {
  issued: "invoiceIssued", overdue: "invoiceOverdue", paid: "invoicePaid",
  refunded: "invoiceRefunded", void: "invoiceVoid", draft: "invoiceDraft",
} as const;
const views = { all: "allStates", month: "issued", review: "review", ...states } as const;

export function InvoiceStatus({ row }: { row: PlatformInvoice }) {
  const { text } = usePlatform();
  return <span className={row.status === "overdue" ? "platform-state platform-stop" : row.status === "paid" ? "platform-state platform-good" : "platform-state"}>
    {text(states[row.status])}
  </span>;
}

function isBalanceView(value: string): value is BalanceView {
  return Object.prototype.hasOwnProperty.call(balanceLabels, value);
}

function include(row: PlatformInvoice, view: string) {
  if (isBalanceView(view)) return inBalance(row, view);
  if (view === "review") return needsInvoiceReview(row);
  if (view === "month") return row.currency === "ILS" && !["draft", "void"].includes(row.status)
    && row.issueDate.slice(0, 7) === row.asOf.slice(0, 7) && row.issueDate <= row.asOf;
  return view === "all" || row.status === view;
}

// Only the new charge needs a subscription check. Keep existing documents and payments usable.
export function InvoiceAction({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const { text } = usePlatform();
  const terms = useQuery(subscriptionQuery(tenantId));
  if (!terms.isFetchedAfterMount || !terms.isSuccess) return <QueryState query={terms} />;
  if (!subscriptionPaused(terms.data)) return children;
  return <p role="status" className="w-full text-sm">
    {text("pausedBilling")}{" "}
    <Link className="inline-flex min-h-11 items-center font-medium text-primary underline" to={`/admin/tenants?tenant=${tenantId}&tab=subscription`}>
      {text("manageTerms")}
    </Link>
  </p>;
}

export function InvoiceList({ companies, tenant }: { companies: Tenant[]; tenant?: Tenant }) {
  const { text, name, amount, day } = usePlatform();
  const [params, setParams] = useSearchParams();
  const selected = params.get("status") || params.get("view");
  const view = tenant && selected && isBalanceView(selected) ? selected
    : Object.keys(views).find(key => key === selected) ?? "all";
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(40);
  const list = useQuery({ queryKey: ["admin", "invoices", tenant?.id], queryFn: () => api.platform.listInvoices(tenant?.id), staleTime: 0 });
  const shops = useMemo(() => new Map(companies.map(shop => [shop.id, shop])), [companies]);
  const practiceCompany = tenant && (tenant.isPractice || list.data?.some(row => row.tenantId === tenant.id && row.isPractice));
  const results = useMemo(() => {
    const match = searchKey(search);
    return list.data?.filter(row => {
      if ((tenant && row.tenantId !== tenant.id) || !include(row, view)) return false;
      const shop = shops.get(row.tenantId);
      if (!tenant && (row.isPractice || shop?.isPractice) && ["month", "review", "overdue"].includes(view)) return false;
      if (!match) return true;
      return searchKey([row.invoiceNumber, shop?.name, shop?.nameAr, shop?.companyCode].join(" ")).includes(match);
    });
  }, [list.data, search, shops, tenant, view]);

  function select(value: string) {
    const next = new URLSearchParams(params);
    next.delete("view");
    next.delete("status");
    if (value !== "all") next.set(value in states ? "status" : "view", value);
    setParams(next, { replace: true, preventScrollReset: true });
    setLimit(40);
  }

  const origin = tenant ? "&tenant=" + tenant.id + (view === "all" ? "" : "&view=" + view) : "";
  const create = <Button asChild><Link to={"/admin/invoices?new=1" + (tenant ? "&tenant=" + tenant.id : "")}>
    <Plus aria-hidden />{text("newInvoice")}
  </Link></Button>;
  return <>
    {tenant ? <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{text("invoices")}</h2>
      <InvoiceAction tenantId={tenant.id}>{create}</InvoiceAction>
    </div> : <PageHeader title={text("invoices")} actions={create} divider={false} />}
    {practiceCompany && <p className="mb-4 text-sm">{text("practiceExcluded")}</p>}
    {tenant && !practiceCompany && list.isSuccess && list.isFetchedAfterMount && <CompanyBalance tenantId={tenant.id} rows={list.data}
      select={key => { setSearch(""); select(key); }} />}
    <div className="mb-4 grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(12rem,1fr)]">
      <div className="grid min-w-0 content-start gap-1.5">
        <Label htmlFor="invoiceSearch">{text("findBill")}</Label>
        <Input id="invoiceSearch" className="h-12 placeholder:text-sm" aria-label={text("findBill")} placeholder={tenant ? text("invoiceNo") : text("findBillHint")}
          type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(40); }} />
      </div>
      <PlatformChoice label={text("invoiceState")} value={view} onChange={e => select(e.target.value)}>
        {isBalanceView(view) && <option value={view}>{text(balanceLabels[view])}</option>}
        {Object.entries(views).map(([key, label]) => <option value={key} key={key}>{text(label)}</option>)}
      </PlatformChoice>
    </div>
    {!list.isSuccess || !results || (tenant && !list.isFetchedAfterMount) ? <QueryState query={list} /> : <section className="surface-panel">
      <ResultSummary clear={!results.length && (search || view !== "all") ? () => {
        setSearch("");
        select("all");
      } : undefined}>
        {results.length ? text("invoices") + " · " + results.length : text(list.data.length ? "none" : "noBills")}
      </ResultSummary>
      <ul className="divide-y">
        {results.slice(0, limit).map(row => <li key={row.id} className="first:border-t">
          <Link to={"/admin/invoices?invoice=" + row.id + origin}
            className="grid min-w-0 grid-cols-2 items-center gap-x-4 gap-y-2 p-4 sm:px-6 hover:bg-muted/60 md:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
            <div>
              {!tenant && (row.isPractice || shops.get(row.tenantId)?.isPractice) && <PracticeBadge />}
              <strong className="block font-semibold"><bdi>{tenant ? row.invoiceNumber : name(shops.get(row.tenantId))}</bdi></strong>
              <span className="text-sm text-muted-foreground"><bdi>{tenant ? day(row.issueDate) : row.invoiceNumber}</bdi></span>
            </div>
            <div className="text-end text-sm md:text-start">
              <InvoiceStatus row={row} />
              {needsInvoiceReview(row) && <span className="block font-medium text-destructive">{text("review")}</span>}
            </div>
            <div className="text-sm"><span className="block text-muted-foreground">{text("dueDate")}</span>{day(row.dueDate)}</div>
            <bdi className="num text-end font-semibold">{amount(row.amount, row.currency)}</bdi>
            <span className="col-span-2 flex items-center justify-end gap-1 text-sm font-medium text-primary md:col-auto">
              {text("viewInvoice")}
            </span>
          </Link>
        </li>)}
      </ul>
      {results.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit(n => n + 40)}>{text("more")}</Button>}
    </section>}
  </>;
}
