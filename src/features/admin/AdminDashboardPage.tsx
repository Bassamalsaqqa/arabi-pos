import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronRight, Plus, Search } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { normalizeSearch } from "@/features/pos/utils/catalog";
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
  const rows = useMemo(() => {
    const match = normalizeSearch(search);
    return companies.data?.filter(c => (!plan || plan === c.plan) && (!status || status === c.status)
      && (!match || normalizeSearch([c.companyCode, c.name, c.nameAr, c.city, c.ownerName, c.ownerEmail].join(" ")).includes(match))) ?? [];
  }, [companies.data, plan, status, search]);
  return <>
    <PageHeader title={text("shops")} divider={false} actions={
      <Button asChild><Link to="?new=1"><Plus />{text("newShop")}</Link></Button>
    } />
    <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="relative col-span-2 md:col-auto">
        <Search aria-hidden className="absolute start-3 top-3.5 size-4 text-muted-foreground" />
        <Input type="search" aria-label={text("searchShop")} placeholder={text("searchShop")} autoComplete="off"
          className="ps-9" value={search} onChange={e => { setLimit(40); setSearch(e.target.value); }} />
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
      <div aria-live="polite" className="px-4 py-3 text-sm font-medium text-muted-foreground">
        {rows.length ? text("shops") + " · " + rows.length : text("none")}
      </div>
      <ul className="divide-y">
        {rows.slice(0, limit).map(c => <li className="first:border-t" key={c.id}>
          <Link to={"?tenant=" + c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 p-4 hover:bg-muted/60 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <bdi className="font-semibold">{name(c)}</bdi>
              <div className="text-sm text-muted-foreground"><bdi dir="ltr">{c.companyCode}</bdi></div>
            </div>
            <div className="col-span-2 flex flex-wrap gap-x-3 text-sm text-muted-foreground sm:col-auto sm:grid">
              <span><bdi>{c.ownerName}</bdi></span>
              {c.city && <span><bdi>{c.city}</bdi></span>}
            </div>
            <div className="col-start-2 row-start-1 text-end text-sm sm:col-auto sm:row-auto sm:text-start">
              <p className={c.status === "suspended" ? "font-semibold text-destructive" : "font-medium"}>{text(c.status)}</p>
              <span className="text-muted-foreground">{name(plans.data?.find(p => p.code === c.plan))}</span>
            </div>
            <ChevronRight aria-hidden className="hidden size-4 text-muted-foreground rtl:rotate-180 sm:block" />
          </Link>
        </li>)}
      </ul>
      {rows.length > limit && <Button className="w-full border-t" variant="ghost" onClick={() => setLimit(n => n + 40)}>{text("more")}</Button>}
    </div>}
  </>;
}
