import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronRight, Plus, RotateCcw, Search } from "lucide-react";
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
import { companiesQuery, plansQuery } from "./queries";
import { usePlatform } from "./usePlatform";

export default function AdminDashboardPage() {
  const [id] = useRecordParam("tenant");
  const [add] = useRecordParam("new");
  return <AdminShell>
    {id ? <Company key={id} id={id} /> : add === "1" ? <Setup /> : <CompanyList />}
  </AdminShell>;
}

function CompanyList() {
  const { text, t, name } = usePlatform();
  const companies = useQuery(companiesQuery);
  const plans = useQuery(plansQuery);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [plan, setPlan] = useState("");
  const [limit, setLimit] = useState(40);
  const resultCount = useRef<HTMLDivElement>(null);
  const clearFilters = () => {
    setSearch("");
    setPlan("");
    setStatus("");
    setLimit(40);
    resultCount.current?.focus();
  };
  const rows = useMemo(() => {
    const match = searchKey(search);
    return companies.data?.filter(c => (!plan || plan === c.plan) && (!status || status === c.status)
      && (!match || searchKey([c.companyCode, c.name, c.nameAr, c.city, c.ownerName, c.ownerEmail].join(" ")).includes(match))) ?? [];
  }, [companies.data, plan, status, search]);
  const addCompany = <Button asChild size="lg" className="max-w-full whitespace-normal px-4">
    <Link to="?new=1"><Plus aria-hidden />{text("newShop")}</Link>
  </Button>;
  if (companies.isSuccess && companies.data.length === 0) return <>
    <PageHeader title={text("shops")} divider={false} />
    {plans.isError && <QueryState query={plans} />}
    <section data-testid="company-results" className="max-w-xl space-y-4 rounded-xl border bg-card p-5">
      <div className="space-y-1" role="status">
        <h2 className="text-lg font-semibold">{text("noCompanies")}</h2>
        <p className="text-sm text-muted-foreground">{text("firstCompanyHint")}</p>
      </div>
      {addCompany}
    </section>
  </>;
  return <>
    <PageHeader title={text("shops")} divider={false} actions={addCompany} />
    <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="relative col-span-2 md:col-auto">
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
        {(["active", "trial", "suspended"] as const).map(key => <option key={key} value={key}>{text(key)}</option>)}
      </NativeSelect>
    </div>
    {!companies.isSuccess ? <QueryState query={companies} /> : <div className="rounded-xl border bg-card" data-testid="company-results">
      {plans.isError && <QueryState query={plans} />}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div ref={resultCount} tabIndex={-1} role="status" className="text-sm font-medium text-muted-foreground">
          {rows.length ? text("shops") + " · " + rows.length : text("none")}
        </div>
        {!rows.length && <Button type="button" variant="outline" className="whitespace-normal" onClick={clearFilters}>
          <RotateCcw aria-hidden />{text("clearFilters")}
        </Button>}
      </div>
      <ul className="divide-y">
        {rows.slice(0, limit).map(c => <li className="first:border-t" key={c.id}>
          <Link to={"?tenant=" + c.id} className="grid grid-cols-[minmax(0,1fr)_fit-content(38%)_auto] items-center gap-x-2 gap-y-1 p-4 hover:bg-muted/60 sm:gap-x-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <bdi className="font-semibold">{name(c)}</bdi>
              <div className="text-sm text-muted-foreground"><bdi dir="ltr">{c.companyCode}</bdi></div>
            </div>
            <div className="col-span-2 flex flex-wrap gap-x-3 text-sm text-muted-foreground sm:col-auto sm:grid">
              <span><bdi>{c.ownerName}</bdi></span>
              {c.city && <span><bdi>{c.city}</bdi></span>}
            </div>
            <div className="col-start-2 row-start-1 min-w-0 text-end text-sm sm:col-auto sm:row-auto sm:text-start">
              <p className={c.status === "suspended" ? "font-semibold text-destructive" : c.status === "active" ? "font-semibold text-primary" : "font-medium"}>
                {text(c.status)}
              </p>
              <bdi className="text-muted-foreground">{name(plans.data?.find(p => p.code === c.plan))}</bdi>
            </div>
            <ChevronRight aria-hidden className="col-start-3 row-span-2 row-start-1 size-4 text-muted-foreground sm:col-auto sm:row-auto rtl:rotate-180" />
          </Link>
        </li>)}
      </ul>
      {rows.length > limit && <Button className="w-full border-t" variant="ghost" onClick={() => setLimit(n => n + 40)}>{text("more")}</Button>}
    </div>}
  </>;
}
