import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, BadgeCheck, Store, Wallet, Plus, RefreshCw, X } from "lucide-react";
import { AccountSummary } from "@/components/AccountSummary";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchKey } from "@/utils/searchKey";
import { api } from "@/services/api";
import type { FollowUp, PlatformOverview } from "@/types/platform";
import { PracticeBadge } from "./components/Practice";
import { companiesQuery } from "./queries";
import { AdminShell } from "./AdminShell";
import { usePlatform } from "./usePlatform";

const initialLimit = 6;

export default function AdminOverviewPage() {
  const { text, day } = usePlatform();
  const summary = useQuery({ queryKey: ["admin", "overview"], queryFn: api.admin.overview, staleTime: 0, retry: false });
  const companies = useQuery(companiesQuery);
  const overview = summary.data;
  return <AdminShell>
    <PageHeader title={text("recent")} divider={false} subtitle={overview && day(overview.asOf)}
      actions={<>
        <Button size="icon" variant="outline" aria-label={text("refresh")} disabled={summary.isFetching || companies.isFetching} onClick={() => {
          void summary.refetch();
          void companies.refetch();
        }}>
          <RefreshCw className={summary.isFetching ? "motion-safe:animate-spin" : ""} />
        </Button>
        <Button asChild><Link to="/admin/tenants?new=1"><Plus />{text("newShop")}</Link></Button>
      </>} />
    {!summary.isSuccess ? <QueryState query={summary} /> : <div className="space-y-6">
      <Highlights data={summary.data} practice={companies.isSuccess ? companies.data.filter(c => c.isPractice).length : undefined} />
      {companies.isError && <QueryState query={companies} />}
      <Attention key={summary.data.attention.length > initialLimit ? "searchable" : "short"} rows={summary.data.attention} />
      <Totals data={summary.data} />
    </div>}
  </AdminShell>;
}

function Highlights({ data, practice }: { data: PlatformOverview; practice?: number }) {
  const { text, locale, amount } = usePlatform();
  const metrics = [
    [locale === "ar" ? "متاجر التدريب" : "Practice shops", practice, Store, ""],
    [locale === "ar" ? "اشتراكات نشطة" : "Active subscriptions", data.activeSubscriptions, BadgeCheck, "platform-good"],
    [text("collected"), data.incomplete ? text("incomplete") : amount(data.collected, data.currency), Wallet, data.incomplete ? "platform-warning" : "platform-info"],
  ] as const;
  return <dl className="platform-metrics">
    {metrics.map(([label, value, Icon, tone]) => <div key={label}>
      <dt className="flex items-center justify-between gap-2 font-bold">{label}<Icon aria-hidden className={`platform-icon ${tone}`} /></dt>
      <dd className="num font-bold"><bdi>{value ?? "—"}</bdi></dd>
    </div>)}
  </dl>;
}

function followUpDateLabel(row: FollowUp) {
  if (row.oldestDue) return "oldestInvoiceDue";
  if (row.access === "grace") return "graceUntil";
  if (row.reasons.includes("trial_ending") || row.reasons.includes("trial_expired")) return "trialEnd";
  if (row.reasons.includes("renewal") || row.reasons.includes("expired")) return "periodUntil";
  return "trialOrServiceEnd";
}

function Attention({ rows }: { rows: FollowUp[] }) {
  const { text, name, amount, day } = usePlatform();
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(initialLimit);
  const term = searchKey(search);
  const matches = term ? rows.filter(row =>
    searchKey([row.name, row.nameAr, row.companyCode].join(" ")).includes(term)) : rows;

  function updateSearch(value: string) {
    setSearch(value);
    setLimit(initialLimit);
  }

  return <section aria-labelledby="follow-up" data-testid="follow-up" className="surface-panel">
    <header className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
      <h2 id="follow-up" className="text-lg font-semibold">
        {text("follow")} <bdi dir="ltr" aria-live="polite" className="num ms-2 text-sm text-muted-foreground">
          {term ? `${matches.length} / ${rows.length}` : rows.length}
        </bdi>
      </h2>
      {rows.length > initialLimit && <div className="relative w-full sm:ms-auto sm:w-80">
        <Input ref={input} type="search" autoComplete="off" aria-label={text("billSelect")} placeholder={text("companyHint")}
          className="placeholder:text-sm [&::-webkit-search-cancel-button]:hidden [&:not(:placeholder-shown)]:pe-11"
          value={search} onChange={e => updateSearch(e.target.value)} />
        {search && <Button type="button" variant="ghost" size="icon" className="absolute end-0 top-0 text-muted-foreground"
          aria-label={text("clearSearch")} onClick={() => { updateSearch(""); input.current?.focus(); }}>
          <X aria-hidden />
        </Button>}
      </div>}
      <Link className="hidden min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline lg:inline-flex" to="/admin/tenants">{text("shops")}</Link>
    </header>
    {matches.length === 0 ? <p className="px-4 pb-4 sm:px-6 text-sm text-muted-foreground">{text(term ? "none" : "noAlerts")}</p> : <ul className="divide-y">
      {matches.slice(0, limit).map(row => {
        const invoice = !!row.oldestDue || row.reasons.includes("invoice_review");
        const tab = invoice ? "invoices" : row.reasons.includes("account_locked") ? "access" : "subscription";
        const date = row.oldestDue || row.deadline;
        return <li key={row.tenantId}>
          <Link to={`/admin/tenants?tenant=${row.tenantId}&tab=${tab}`}
            className="grid grid-cols-[minmax(0,1fr)_fit-content(45%)] items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-muted/70 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(8rem,1.25fr)_auto] sm:px-6">
            <span className="grid min-w-0 gap-0.5">
              <bdi className="font-semibold">{name(row)}</bdi>
              {row.isPractice && <span><PracticeBadge /></span>}
              <span className="text-sm text-muted-foreground"><bdi dir="ltr">{row.companyCode}</bdi></span>
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              {row.reasons.map(reason => <span key={reason}
                className={row.access === "restricted" || reason === "overdue" ? "font-medium text-destructive" : "text-foreground"}>
                {text(reason === "overdue" ? "helpDue" : reason)}
              </span>)}
            </span>
            <span className="col-span-2 flex flex-wrap justify-between gap-x-3 text-sm text-muted-foreground sm:col-auto sm:grid sm:text-end">
              {row.overdue > 0 && <bdi className="num font-bold text-foreground">{amount(row.overdue)}</bdi>}
              {date && <span>{text(followUpDateLabel(row))} <bdi className="whitespace-nowrap">{day(date)}</bdi></span>}
            </span>
            <span className="col-span-2 text-sm font-bold text-primary sm:col-auto">{text("details")}</span>
          </Link>
        </li>;
      })}
    </ul>}
    {matches.length > limit && <Button className="w-full border-t" variant="ghost" onClick={() => setLimit(n => n + 25)}>{text("more")}</Button>}
  </section>;
}

function Totals({ data }: { data: PlatformOverview }) {
  const { text, day, amount } = usePlatform();
  const navigate = useNavigate();
  const totals = [
    ["collected", "collectedHint", `/admin/invoices?view=collections&from=${data.periodStart}&to=${data.asOf}`],
    ["issued", "issuedHint", "/admin/invoices?view=month"],
    ["overdue", "overdueHint", "/admin/invoices?status=overdue"],
    ["monthlyEstimate", "estimateHint", "/admin/subscriptions?view=estimated"],
  ] as const;
  return <section className="space-y-4" data-testid="billing-totals" aria-labelledby="month-totals">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h2 id="month-totals" className="text-lg font-semibold">{text("billing")}</h2>
      <span className="text-sm text-muted-foreground"><bdi>{day(data.periodStart)}</bdi> – <bdi>{day(data.asOf)}</bdi></span>
    </div>
    {data.incomplete && <div className="flex items-start gap-3 rounded-lg border platform-warning p-3 text-sm" role="status">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="space-y-1">
        <strong>{text("incomplete")}</strong>
        <div className="flex flex-wrap gap-x-4">
          {data.unconfirmedSubscriptions > 0 && <Link to="/admin/subscriptions?view=review" className="inline-flex min-h-11 items-center underline underline-offset-4">{text("unconfirmed")} · {data.unconfirmedSubscriptions}</Link>}
          {data.invoiceConflicts > 0 && <Link to="/admin/invoices?view=review" className="inline-flex min-h-11 items-center underline underline-offset-4">{text("conflicts")} · {data.invoiceConflicts}</Link>}
          {data.unknownInvoices > 0 && <Link to="/admin/invoices?view=review" className="inline-flex min-h-11 items-center underline underline-offset-4">{text("unknown")} · {data.unknownInvoices}</Link>}
        </div>
      </div>
    </div>}
    <AccountSummary items={totals.map(([key, hint, target]) => ({
      label: text(key), value: <span data-testid={key}>{amount(data[key], data.currency)}</span>, detail: text(hint),
      onSelect: () => navigate(target),
    }))} />
  </section>;
}
