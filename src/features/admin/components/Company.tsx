import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { useRecordParam } from "@/hooks/useRecordParam";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import type { PlanDefinition, Tenant } from "@/types";
import type { BranchInput, CompanyDetails } from "@/types/platform";
import { plansQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { BranchFields } from "./BranchFields";
import { Access } from "./CompanyAccess";
import { Back, Field, Pair, SaveError } from "./Fields";

const tabs = ["subscription", "branches", "access", "invoices", "activity"] as const;

export function Company({ id }: { id: string }) {
  const [selected] = useRecordParam("tab");
  const tab = tabs.find(key => key === selected) ?? "subscription";
  const { t, text, name } = usePlatform();
  const current = useQuery({
    queryKey: ["admin", "company", id], queryFn: () => api.admin.company(id), staleTime: 0, retry: false,
  });
  const plans = useQuery(plansQuery);
  const [edit, setEdit] = useState<Tenant>();
  const [contactKey, setContactKey] = useState(0);
  const [saved, setSaved] = useState(false);
  if (!current.data) return <><Back /><QueryState query={current} /></>;
  const { tenant } = current.data;
  const plan = plans.data?.find(p => p.code === tenant.plan);
  return <>
    <Back />
    <PageHeader title={name(tenant)} divider={false} actions={!edit && <Button variant="outline"
      data-testid="edit-contact" onClick={() => { setSaved(false); setEdit(tenant); }}><Pencil />{text("contact")}</Button>} />
    {current.isError && <QueryState query={current} />}
    <div className="space-y-3" data-testid="company-info">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm">
        <strong dir="ltr">{tenant.companyCode}</strong>
        <span className={tenant.status === "suspended" ? "font-semibold text-destructive" : "font-semibold"}>{text(tenant.status)}</span>
        <span>{text("plan")} · {name(plan)}</span>
        <bdi>{tenant.ownerName}</bdi>
        <bdi dir="ltr">{tenant.ownerEmail}</bdi>
        {tenant.city && <bdi>{tenant.city}</bdi>}
      </div>
      {saved && <p role="status" className="text-sm font-medium text-primary">{text("contactSaved")}</p>}
      {edit && <Contact key={contactKey} tenant={edit} reload={async () => {
        const refreshed = await current.refetch();
        if (refreshed.isSuccess) { setEdit(refreshed.data.tenant); setContactKey(key => key + 1); }
      }}
        close={success => { setEdit(undefined); setSaved(success); }} />}
    </div>
    <nav aria-label={text("companyRecord")} className="my-5 flex flex-wrap gap-1 border-y py-2">
      {tabs.map(key => <Link key={key} to={`?tenant=${id}&tab=${key}`} aria-current={key === tab ? "page" : undefined}
        className={cn("flex min-h-11 items-center rounded-lg px-3 text-sm",
          key === tab ? "bg-[hsl(var(--primary-soft))] font-semibold text-[hsl(var(--primary-text))]" : "hover:bg-muted")}>
        {text(key)}
      </Link>)}
    </nav>
    {plans.isError && <QueryState query={plans} />}
    {tab === "access" && <Access data={current.data} reload={() => void current.refetch()} />}
    {tab === "branches" && <Branches data={current.data} plan={plan} />}
    {tab === "subscription" && <div className="space-y-4">
      <Usage tenant={tenant} plan={plan} />
      <Button asChild><Link to={"/admin/subscriptions?tenant=" + id}>{t("admin.nav.subscriptions")}</Link></Button>
    </div>}
    {tab === "invoices" && <Button asChild><Link to={"/admin/invoices?tenant=" + id}>{t("admin.nav.invoices")}</Link></Button>}
    {tab === "activity" && <Button asChild><Link to={"/admin/audit?tenant=" + id}>{t("admin.nav.audit")}</Link></Button>}
  </>;
}

function Contact({ tenant, reload, close }: { tenant: Tenant; reload: () => void; close: (saved: boolean) => void }) {
  const { text, t } = usePlatform();
  const [form, setForm] = useState({
    name: tenant.name, nameAr: tenant.nameAr ?? "", city: tenant.city ?? "", ownerName: tenant.ownerName, ownerEmail: tenant.ownerEmail,
  });
  const save = useAdminWrite(() => api.admin.updateTenant(tenant.id, { ...form, revision: tenant.revision }), () => close(true));
  const stale = failedField(save.error) === "revision";
  const valid = form.name.trim() && form.ownerName.trim() && form.ownerEmail.trim() && !stale;
  const fields = [
    ["name", text("shopName"), 160], ["nameAr", text("shopAr"), 160],
    ["ownerName", t("admin.ownerName"), 120], ["ownerEmail", t("admin.ownerEmail"), 190], ["city", t("admin.city"), 80],
  ] as const;
  return <form className="rounded-xl border bg-card p-4" onSubmit={e => {
    e.preventDefault();
    if (valid && !save.isPending) save.mutate();
  }}>
    <fieldset disabled={save.isPending || save.interrupted} className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {fields.map(([key, label, max]) => <Field key={key} id={key} label={label} maxLength={max} value={form[key]}
        type={key === "ownerEmail" ? "email" : "text"} onChange={e => setForm({ ...form, [key]: e.target.value })} />)}
      <div className="flex flex-wrap gap-2 self-end">
        <Button type="submit" data-testid="save-contact" disabled={!valid}>{t("common.save")}</Button>
        <Button type="button" variant="outline" onClick={() => close(false)}>{t("common.cancel")}</Button>
      </div>
    </fieldset>
    <SaveError error={save.error} reload={stale ? reload : undefined} />
    {save.interrupted && <Button type="submit">{t("common.retry")}</Button>}
  </form>;
}

export function Usage({ tenant, plan }: { tenant: Tenant; plan?: PlanDefinition }) {
  const { text, t } = usePlatform();
  const rows = [
    [text("branches"), tenant.storesCount, plan?.maxBranches],
    [text("users"), tenant.activeUsersCount, plan?.maxUsers],
    [t("products.title"), tenant.productsCount, plan?.maxProducts],
  ] as const;
  return <section className="space-y-2 rounded-xl border bg-card p-4 sm:p-5">
    <h2 className="font-semibold">{text("usage")}</h2>
    <dl className="divide-y">
      {rows.map(([label, used, max]) => <Pair label={label} key={label}>
        <bdi dir="ltr" className="num">{used ?? "—"} / {max ?? "—"}</bdi>
        {used != null && max != null && used > max && <span className="ms-2 text-sm text-amber-800 dark:text-amber-300">{text("above")}</span>}
      </Pair>)}
    </dl>
    <p className="text-sm text-muted-foreground">{text("advisory")}</p>
  </section>;
}

function Branches({ data: { stores, tenant, users }, plan }: { data: CompanyDetails; plan?: PlanDefinition }) {
  const { text, t, name } = usePlatform();
  const [add, setAdd] = useState(false);
  const [branch, setBranch] = useState<BranchInput>({ name: "" });
  const save = useAdminWrite(() => api.admin.createTenantStore(tenant.id, branch), () => {
    setAdd(false);
    setBranch({ name: "" });
  });
  return <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(17rem,1fr)]">
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{text("branches")} · {stores.length}</h2>
        {!add && <Button onClick={() => { save.reset(); setAdd(true); }} disabled={save.isPending}><Plus />{text("addBranch")}</Button>}
      </div>
      {add && <form className="space-y-4 rounded-xl border bg-card p-4" onSubmit={e => {
        e.preventDefault();
        if (branch.name.trim() && !save.isPending) save.mutate();
      }}>
        <p className="text-sm">{text("branchHint")}</p>
        <fieldset disabled={save.isPending || save.interrupted} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <BranchFields value={branch} update={setBranch} />
        </fieldset>
        <SaveError error={save.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!branch.name.trim() || save.isPending}>{save.interrupted ? t("common.retry") : text("saveBranch")}</Button>
          <Button type="button" disabled={save.isPending || save.interrupted} variant="outline" onClick={() => { setBranch({ name: "" }); setAdd(false); }}>{t("common.cancel")}</Button>
        </div>
      </form>}
      {save.isSuccess && <p role="status" className="text-sm text-primary">{text("branchSaved")}</p>}
      <ul className="divide-y rounded-xl border bg-card">
        {stores.map(store => <li key={store.id} className="space-y-1 p-4">
          <h3 className="font-semibold"><bdi>{name(store)}</bdi></h3>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>{text("users")} · {users.filter(u => u.active && u.storeIds?.includes(store.id)).length}</span>
            {store.address && <bdi>{store.address}</bdi>}{store.phone && <bdi dir="ltr">{store.phone}</bdi>}
          </div>
        </li>)}
      </ul>
    </section>
    <Usage tenant={tenant} plan={plan} />
  </div>;
}
