import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PlatformChoice } from "./components/PlatformChoice";
import { searchKey } from "@/utils/searchKey";
import { useRecordParam } from "@/hooks/useRecordParam";
import { currentTerms, estimated } from "@/utils/billing";
import { AdminShell } from "./AdminShell";
import { PracticeBadge } from "./components/Practice";
import { Trading } from "./components/Trading";
import { ResultSummary } from "./components/Fields";
import { companiesQuery, plansQuery, subscriptionsQuery } from "./queries";
import { usePlatform } from "./usePlatform";

const views = ["all", "practiceOnly", "review", "estimated", "warning", "grace", "restricted", "trialing", "active", "paused", "cancelled"] as const;

export default function AdminSubscriptionsPage() {
  const { text, name, amount } = usePlatform();
  const [id] = useRecordParam("tenant");
  const [selected, select] = useRecordParam("view");
  const [selectedPlan, setPlan] = useRecordParam("plan");
  const view = views.find(key => key === selected) ?? "all";
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(40);
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    next.delete("plan");
    next.delete("view");
    setParams(next, { replace: true, preventScrollReset: true });
    setSearch("");
    setLimit(40);
  };
  const companies = useQuery({ ...companiesQuery, refetchOnWindowFocus: true });
  const plans = useQuery(plansQuery);
  const subs = useQuery(subscriptionsQuery);
  const rows = useMemo(() => {
    const byCompany = new Map(subs.data?.map(sub => [sub.tenantId, sub]));
    const match = searchKey(search);
    return (companies.data ?? []).flatMap(tenant => {
      const sub = byCompany.get(tenant.id);
      const plan = plans.data?.find(p => p.id === sub?.planId);
      const assigned = plans.data?.find(p => p.code === tenant.plan);
      if (selectedPlan && assigned?.id !== selectedPlan) return [];
      if (match && !searchKey([tenant.name, tenant.nameAr, tenant.companyCode, tenant.ownerName, tenant.city].join(" ")).includes(match)) return [];
      const confirmed = currentTerms(tenant, sub, plan);
      const status = sub?.cancelledAt || sub?.status === "cancelled" ? "cancelled"
        : sub?.status === "suspended" || sub?.billingStatus === "paused" ? "paused" : sub?.status;
      const include = view === "all" || (view === "practiceOnly" ? tenant.isPractice : view === "review" ? !confirmed && !tenant.isPractice : view === "estimated" ? estimated(tenant, sub, plan)
        : view === status || view === sub?.access.mode);
      const access = sub?.access.reason ?? sub?.access.mode;
      const detail = confirmed ? status : access === "legacy_terms" ? undefined : "reviewTerms";
      const contract = status === "paused" && sub?.status !== "suspended" ? sub?.status : undefined;
      return include ? [{ tenant, sub, plan: assigned, confirmed, access, detail, contract } as const] : [];
    }).sort((a, b) => (a.sub?.periodEnd ?? "").localeCompare(b.sub?.periodEnd ?? ""));
  }, [subs.data, companies.data, plans.data, search, selectedPlan, view]);
  if (id) return <Navigate to={`/admin/tenants?tenant=${id}&tab=subscription`} replace />;
  const loading = [companies, plans, subs].find(q => !q.isSuccess);
  return <AdminShell>
    <PageHeader title={text("registered")} subtitle={text("warnDays")} divider={false} />
    <div className="platform-filters">
      <div className="grid min-w-0 content-start gap-1.5">
        <Label htmlFor="subscriptionSearch">{text("searchShop")}</Label>
        <Input id="subscriptionSearch" className="h-12 placeholder:text-sm" aria-label={text("searchShop")} placeholder={text("searchShopHint")}
          type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(40); }} />
      </div>
      <PlatformChoice label={text("plan")} value={selectedPlan ?? ""} onChange={e => { setPlan(e.target.value); setLimit(40); }}>
        <option value="">{text("allPlans")}</option>
        {plans.data?.map(plan => <option key={plan.id} value={plan.id}>{name(plan)}</option>)}
      </PlatformChoice>
      <PlatformChoice label={text("termsStatus")} value={view} onChange={e => { select(e.target.value); setLimit(40); }}>
        {views.map(key => <option key={key} value={key}>{text(key === "all" ? "allStates" : key)}</option>)}
      </PlatformChoice>
    </div>
    {loading ? <QueryState query={loading} /> : <section className="surface-panel" data-testid="terms-results">
      <ResultSummary clear={!rows.length && (search || selectedPlan || view !== "all") ? clearFilters : undefined}>
        {rows.length ? text(view === "all" ? "shops" : view) + " · " + rows.length : text("none")}
      </ResultSummary>
      <ul className="divide-y">
        {rows.slice(0, limit).map(({ tenant, sub, plan, confirmed, access, detail, contract }) => <li key={tenant.id} className="first:border-t">
          <Link to={`/admin/tenants?tenant=${tenant.id}&tab=subscription`}
            className="grid min-w-0 grid-cols-[1fr_1.5fr] items-center gap-x-4 gap-y-1.5 p-4 sm:px-6 hover:bg-muted/60 md:grid-cols-[1.5fr_1fr_0.8fr_1.2fr]">
            <div className="col-span-2 min-w-0 md:col-auto">
              <div className="flex flex-wrap items-center gap-2"><bdi className="font-semibold">{name(tenant)}</bdi>{tenant.isPractice && <PracticeBadge />}</div>
              <div className="text-sm text-muted-foreground"><bdi dir="ltr">{tenant.companyCode}</bdi></div>
            </div>
            <div className="col-span-2 flex flex-wrap gap-x-3 text-sm md:col-auto md:grid">
              <Trading tenant={tenant} sub={sub} />
              {contract && <span className="text-muted-foreground">{text("contractStatus")} · {text(contract)}</span>}
              {detail && detail !== access && <span className={confirmed ? "text-muted-foreground" : "font-medium"}>{text(detail)}</span>}
            </div>
            <div className="text-sm">
              <bdi>{name(plan)}</bdi>
              <div className="text-muted-foreground">{plan && !plan.active ? text("retired_plan") : sub?.billingInterval && text(sub.billingInterval)}</div>
            </div>
            <div className="text-end text-sm">
              <bdi className="num font-medium">{confirmed ? amount(sub?.rate) : "—"}</bdi>
              <div className="font-medium text-primary underline">{text("manageTerms")}</div>
            </div>
          </Link>
        </li>)}
      </ul>
      {rows.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit(n => n + 40)}>{text("more")}</Button>}
    </section>}
  </AdminShell>;
}
