import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, ChevronRight, Plus, RefreshCw } from "lucide-react";
import { AccountSummary } from "@/components/AccountSummary";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { api } from "@/services/api";
import type { FollowUp, PlatformOverview } from "@/types/platform";
import { AdminShell } from "./AdminShell";
import { usePlatform } from "./usePlatform";

export default function AdminOverviewPage() {
  const { text, day } = usePlatform();
  const summary = useQuery({ queryKey: ["admin", "overview"], queryFn: api.admin.overview, staleTime: 0, retry: false });
  const overview = summary.data;
  return <AdminShell>
    <PageHeader title={text("recent")} divider={false} subtitle={overview && day(overview.asOf)}
      actions={<>
        <Button size="icon" variant="outline" aria-label={text("refresh")} disabled={summary.isFetching} onClick={() => void summary.refetch()}>
          <RefreshCw className={summary.isFetching ? "motion-safe:animate-spin" : ""} />
        </Button>
        <Button asChild><Link to="/admin/tenants?new=1"><Plus />{text("newShop")}</Link></Button>
      </>} />
    {!summary.isSuccess ? <QueryState query={summary} /> : <div className="space-y-6">
      <Attention rows={summary.data.attention} />
      <Totals data={summary.data} />
    </div>}
  </AdminShell>;
}

function Attention({ rows }: { rows: FollowUp[] }) {
  const { text, name, amount, day } = usePlatform();
  const [limit, setLimit] = useState(6);
  return <section aria-labelledby="follow-up" data-testid="follow-up" className="rounded-xl border bg-card">
    <header className="flex flex-wrap items-center justify-between gap-x-2 border-b px-4 py-3 sm:px-5 lg:py-1">
      <h2 id="follow-up" className="text-lg font-semibold">{text("follow")} <span className="num ms-2 text-sm text-muted-foreground">{rows.length}</span></h2>
      <Link className="hidden min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline lg:inline-flex" to="/admin/tenants">{text("shops")}</Link>
    </header>
    {rows.length === 0 ? <p className="p-5 text-sm text-muted-foreground">{text("noAlerts")}</p> : <ul className="divide-y">
      {rows.slice(0, limit).map(row => {
        const invoice = !!row.oldestDue || row.reasons.includes("invoice_review");
        const tab = invoice ? "invoices" : row.reasons.includes("account_locked") ? "access" : "subscription";
        const due = row.oldestDue || row.deadline;
        return <li key={row.tenantId}>
          <Link to={`/admin/tenants?tenant=${row.tenantId}&tab=${tab}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 hover:bg-muted/70 sm:grid-cols-[minmax(11rem,1fr)_minmax(9rem,1.2fr)_auto_auto] sm:px-5">
            <span className="grid min-w-0 gap-0.5">
              <bdi className="font-semibold">{name(row)}</bdi>
              <span className="text-sm text-muted-foreground"><bdi dir="ltr">{row.companyCode}</bdi></span>
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              {row.reasons.map(reason => <span key={reason}
                className={row.access === "restricted" || reason === "overdue" ? "font-medium text-destructive" : "text-foreground"}>
                {text(reason === "overdue" ? "helpDue" : reason)}
              </span>)}
            </span>
            <span className="col-span-2 flex flex-wrap justify-between gap-x-3 text-sm text-muted-foreground sm:col-auto sm:grid sm:min-w-28 sm:text-end">
              {row.overdue > 0 && <bdi className="num font-bold text-foreground">{amount(row.overdue)}</bdi>}
              {due && <span>{text("followDate")} <bdi>{day(due)}</bdi></span>}
            </span>
            <ChevronRight aria-hidden className="hidden size-4 text-muted-foreground rtl:rotate-180 sm:block" />
          </Link>
        </li>;
      })}
    </ul>}
    {rows.length > limit && <Button className="w-full border-t" variant="ghost" onClick={() => setLimit(n => n + 25)}>{text("more")}</Button>}
  </section>;
}

function Totals({ data }: { data: PlatformOverview }) {
  const { text, day, amount } = usePlatform();
  const navigate = useNavigate();
  const totals = [
    ["collected", "collectedHint", undefined],
    ["issued", "issuedHint", "/admin/invoices?view=month"],
    ["overdue", "overdueHint", "/admin/invoices?status=overdue"],
    ["monthlyEstimate", "estimateHint", "/admin/subscriptions?view=estimated"],
  ] as const;
  return <section className="space-y-3" data-testid="billing-totals" aria-labelledby="month-totals">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h2 id="month-totals" className="text-lg font-semibold">{text("billing")}</h2>
      <span className="text-sm text-muted-foreground"><bdi>{day(data.periodStart)}</bdi> – <bdi>{day(data.asOf)}</bdi></span>
    </div>
    {data.incomplete && <div className="flex items-start gap-3 rounded-lg border border-amber-600/60 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100" role="status">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="space-y-1">
        <strong>{text("incomplete")}</strong>
        <div className="flex flex-wrap gap-x-4">
          {data.unconfirmedSubscriptions > 0 && <Link to="/admin/subscriptions?view=review" className="underline underline-offset-4">{text("unconfirmed")} · {data.unconfirmedSubscriptions}</Link>}
          {data.invoiceConflicts > 0 && <Link to="/admin/invoices?view=review" className="underline underline-offset-4">{text("conflicts")} · {data.invoiceConflicts}</Link>}
          {data.unknownInvoices > 0 && <Link to="/admin/invoices?view=review" className="underline underline-offset-4">{text("unknown")} · {data.unknownInvoices}</Link>}
        </div>
      </div>
    </div>}
    <AccountSummary className="grid-cols-2 xl:grid-cols-4" items={totals.map(([key, hint, target]) => ({
      label: text(key), value: <span data-testid={key}>{amount(data[key], data.currency)}</span>, detail: text(hint),
      onSelect: target ? () => navigate(target) : undefined,
    }))} />
  </section>;
}
