import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { searchKey } from "@/utils/searchKey";
import { useRecordParam } from "@/hooks/useRecordParam";
import { AdminShell } from "./AdminShell";
import { Company } from "./components/Company";
import { Setup } from "./components/CompanySetup";
import { PracticeBadge } from "./components/Practice";
import { Trading } from "./components/Trading";
import { ResultSummary } from "./components/Fields";
import { companiesQuery, plansQuery, subscriptionsQuery } from "./queries";
import { usePlatform } from "./usePlatform";

export default function AdminDashboardPage() {
  const [id] = useRecordParam("tenant");
  const [add] = useRecordParam("new");
  const [sourceId] = useRecordParam("practiceSourceId");
  const [params] = useSearchParams();
  const { text } = usePlatform();
  return <AdminShell>
    {id ? <Company key={id} id={id} /> : add !== "1" ? <CompanyList /> :
      params.has("practiceSourceId") && !sourceId ? <p role="alert">{text("invalidSource")}</p> :
        <Setup key={sourceId} sourceId={sourceId} />}
  </AdminShell>;
}

function CompanyList() {
  const { text, t, name } = usePlatform();
  const companies = useQuery({ ...companiesQuery, refetchOnWindowFocus: true });
  const plans = useQuery(plansQuery);
  const subscriptions = useQuery(subscriptionsQuery);
  const byTenant = useMemo(() => new Map(subscriptions.data?.map(sub => [sub.tenantId, sub])), [subscriptions.data]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [plan, setPlan] = useState("");
  const [limit, setLimit] = useState(40);
  const clearFilters = () => {
    setSearch("");
    setPlan("");
    setStatus("");
    setLimit(40);
  };
  const rows = useMemo(() => {
    const match = searchKey(search);
    return companies.data?.filter(c => (!plan || plan === c.plan) && (!status || (status === "practiceOnly" ? c.isPractice : status === c.status))
      && (!match || searchKey([c.companyCode, c.name, c.nameAr, c.city, c.ownerName, c.ownerEmail].join(" ")).includes(match))) ?? [];
  }, [companies.data, plan, status, search]);
  const addCompany = <Button asChild size="lg" className="max-w-full whitespace-normal px-4">
    <Link to="?new=1"><Plus aria-hidden />{text("newShop")}</Link>
  </Button>;
  if (companies.isSuccess && companies.data.length === 0) return <>
    <PageHeader title={text("shops")} divider={false} />
    {plans.isError && <QueryState query={plans} />}
    <section data-testid="company-results" className="max-w-xl space-y-4 surface-panel p-4 sm:p-6">
      <div className="space-y-1" role="status">
        <h2 className="text-lg font-semibold">{text("noCompanies")}</h2>
        <p className="text-sm text-muted-foreground">{text("firstCompanyHint")}</p>
      </div>
      {addCompany}
    </section>
  </>;
  return <>
    <PageHeader title={text("shops")} divider={false} actions={addCompany} />
    <div className="platform-filters">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-3.5 hidden size-4 text-muted-foreground sm:block" />
        <Input type="search" aria-label={text("searchShop")} placeholder={text("searchShopHint")} autoComplete="off"
          className="placeholder:text-sm sm:ps-9" value={search} onChange={e => { setLimit(40); setSearch(e.target.value); }} />
      </div>
      <NativeSelect aria-label={text("plan")} value={plan} onChange={e => { setLimit(40); setPlan(e.target.value); }}>
        <option value="">{text("allPlans")}</option>
        {plans.data?.map(p => <option key={p.code} value={p.code}>{name(p)}</option>)}
      </NativeSelect>
      <NativeSelect aria-label={t("common.status")} value={status} onChange={e => { setLimit(40); setStatus(e.target.value); }}>
        <option value="">{text("allStates")}</option>
        {(["active", "trial", "suspended", "practiceOnly"] as const).map(key => <option key={key} value={key}>{text(key)}</option>)}
      </NativeSelect>
    </div>
    {!companies.isSuccess ? <QueryState query={companies} /> : <div className="surface-panel" data-testid="company-results">
      {plans.isError && <QueryState query={plans} />}
      {subscriptions.isError && <QueryState query={subscriptions} />}
      <ResultSummary clear={!rows.length ? clearFilters : undefined}>
        {rows.length ? text("shops") + " · " + rows.length : text("none")}
      </ResultSummary>
      <ul className="divide-y">
        {rows.slice(0, limit).map(c => <li className="first:border-t" key={c.id}>
          <Link to={"?tenant=" + c.id + (c.status === "suspended" ? "&tab=access" : "")} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 p-4 sm:px-6 hover:bg-muted/60 sm:gap-x-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><bdi className="font-semibold">{name(c)}</bdi>{c.isPractice && <PracticeBadge />}</div>
              <div className="text-sm text-muted-foreground"><bdi dir="ltr">{c.companyCode}</bdi></div>
            </div>
            <div className="col-span-2 flex flex-wrap gap-x-3 text-sm text-muted-foreground sm:col-auto sm:grid">
              <span><bdi>{c.ownerName}</bdi></span>
              {c.city && <span><bdi>{c.city}</bdi></span>}
            </div>
            <div className="col-span-2 flex min-w-0 flex-wrap gap-x-3 text-sm sm:col-auto sm:grid">
              <p className={c.status === "suspended" ? "font-semibold text-destructive" : c.status === "active" ? "font-semibold text-primary" : "font-medium"}>
                {t("common.status")} · {text(c.status)}
              </p>
              <span className="text-muted-foreground">{text("plan")} · <bdi>{name(plans.data?.find(p => p.code === c.plan))}</bdi></span>
            </div>
            <ChevronRight aria-hidden className="col-start-2 row-start-1 size-4 text-muted-foreground sm:col-start-4 sm:row-span-2 rtl:rotate-180" />
            <div className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:col-span-3">
              <Trading tenant={c} sub={subscriptions.isSuccess ? byTenant.get(c.id) : undefined} />
              <span className="font-medium text-primary underline">{text(c.status === "suspended" ? "access" : "manageTerms")}</span>
            </div>
          </Link>
        </li>)}
      </ul>
      {rows.length > limit && <Button className="w-full border-t" variant="ghost" onClick={() => setLimit(n => n + 40)}>{text("more")}</Button>}
    </div>}
  </>;
}
