import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { useRecordParam } from "@/hooks/useRecordParam";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { PlanDefinition, Tenant } from "@/types";
import type { BranchInput, CompanyDetails } from "@/types/platform";
import { companyQuery, plansQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { Activity } from "./Activity";
import { BranchFields } from "./BranchFields";
import { Access } from "./CompanyAccess";
import { Back, Field, SaveError } from "./Fields";
import { SubscriptionPanel } from "./SubscriptionPanel";
import { InvoiceList } from "./InvoiceList";
import { PracticeAction, PracticeBadge } from "./Practice";
import { Usage } from "./Usage";

const tabs = ["subscription", "branches", "access", "invoices", "activity"] as const;

export function Company({ id }: { id: string }) {
  const [selected] = useRecordParam("tab");
  const tab = tabs.find(key => key === selected) ?? "subscription";
  const { text, name } = usePlatform();
  const current = useQuery({
    ...companyQuery(id),
    refetchInterval: tab === "subscription" || tab === "branches" ? 30_000 : false,
  });
  const { refetch } = current;
  const client = useQueryClient();
  const refreshUsage = useCallback(() => {
    // Refetch alone joins an outstanding first read when there is no cached data.
    void client.cancelQueries({ queryKey: companyQuery(id).queryKey, exact: true });
    void refetch();
  }, [client, id, refetch]);
  const lastTab = useRef(tab);
  useEffect(() => {
    if (lastTab.current !== tab) refreshUsage();
    lastTab.current = tab;
  }, [tab, refreshUsage]);
  useEffect(() => {
    // Separate windows can regain focus without a visibility change. Replace
    // an in-flight cached read so its older snapshot cannot win on return.
    let timer: number | undefined;
    const refresh = () => {
      // A tab switch can deliver both events in the same turn.
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(refreshUsage, 0);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refreshUsage]);
  const plans = useQuery(plansQuery);
  const [edit, setEdit] = useState<Tenant>();
  const [contactKey, setContactKey] = useState(0);
  const [saved, setSaved] = useState(false);
  if (!current.data) return <><Back /><QueryState query={current} /></>;
  const { tenant } = current.data;
  const plan = plans.data?.find(p => p.code === tenant.plan);
  return <>
    <Back />
    <PageHeader title={name(tenant)} divider={false} actions={!edit && <>
      <PracticeAction tenant={tenant} />
      <Button variant="outline"
      data-testid="edit-contact" onClick={() => { setSaved(false); setEdit(tenant); }}><Pencil />{text("contact")}</Button>
    </>} />
    {current.isError && <QueryState query={current} />}
    <div className="surface-panel space-y-4 p-4 sm:p-6" data-testid="company-info">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        {tenant.isPractice && <PracticeBadge />}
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
    <nav aria-label={text("companyRecord")} className="my-4 flex flex-wrap gap-2 sm:my-6">
      {tabs.map(key => <Link key={key} to={`?tenant=${id}&tab=${key}`} aria-current={key === tab ? "page" : undefined}
        className={cn("flex min-h-11 items-center rounded-xl px-4 font-semibold",
          key === tab ? "bg-[hsl(var(--primary-soft))] font-semibold text-[hsl(var(--primary-text))]" : "bg-card hover:bg-muted")}>
        {text(key)}
      </Link>)}
    </nav>
    {plans.isError && <QueryState query={plans} />}
    {tab === "access" && <Access data={current.data} reload={() => void current.refetch()} />}
    {tab === "branches" && <Branches data={current.data} plan={plan} reload={current.refetch} />}
    {tab === "subscription" && plans.data && <SubscriptionPanel tenant={tenant} plans={plans.data} />}
    {tab === "invoices" && <InvoiceList companies={[tenant]} tenant={tenant} />}
    {tab === "activity" && <Activity companies={[tenant]} tenant={tenant} />}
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
  return <form className="surface-panel p-4 sm:p-6" onSubmit={e => {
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

function Branches({ data: { stores, tenant, users }, plan, reload }: {
  data: CompanyDetails; plan?: PlanDefinition; reload: () => Promise<unknown>;
}) {
  const { text, t, name } = usePlatform();
  const pending = api.admin.pendingTenantStore(tenant.id);
  const blocked = pending === "unavailable";
  const saved = blocked ? null : pending;
  const [add, setAdd] = useState(false);
  const [draft, setDraft] = useState<BranchInput>({ name: "" });
  const practice = tenant.isPractice === true;
  // Only a retry may carry a historical sample request for an unmarked shop.
  const branch: BranchInput = saved?.body ?? (practice ? draft : { ...draft, preset: "blank" });
  const save = useAdminWrite(() => api.admin.createTenantStore(tenant.id, branch, saved?.key), () => {
    setAdd(false);
    setDraft({ name: "" });
  }, "stored");
  const presetRejected = !saved && failedField(save.error) === "preset";
  const valid = (input: BranchInput) => !!input.name.trim() && (!presetRejected || (input.preset ?? "blank") === "blank");
  const canSave = !save.isPending && valid(branch);
  return <div className="platform-split">
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{text("branches")} · {stores.length}</h2>
        {!add && !pending && <Button onClick={() => { save.reset(); setAdd(true); }} disabled={save.isPending}><Plus />{text("addBranch")}</Button>}
      </div>
      {blocked && <p role="alert" className="text-sm text-destructive">{text("branchStorage")}</p>}
      {!blocked && (add || saved) && <form className="space-y-4 surface-panel p-4 sm:p-6" onSubmit={e => {
        e.preventDefault();
        if (canSave) {
          setAdd(true);
          setDraft(branch);
          save.mutate();
        }
      }}>
        {saved && !save.isPending
          ? <p role="alert" className="text-sm font-medium">{text("recoverBranch")}</p>
          : <p className="text-sm">{text("branchHint")}</p>}
        <fieldset disabled={save.isPending || !!saved} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <BranchFields value={branch} allowSamples={practice} update={next => {
            setDraft(next);
            if (presetRejected && valid(next)) save.reset();
          }} />
        </fieldset>
        {!saved && (save.error instanceof ApiError && save.error.code === "BRANCH_STORAGE"
          ? <p role="alert" className="text-sm text-destructive">{text("branchStorage")}</p>
          : <SaveError error={save.error} reload={presetRejected ? () => {
            setDraft({ ...branch, preset: "blank" });
            save.reset();
            void reload();
          } : undefined} />)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!canSave}>{saved ? t("common.retry") : text("saveBranch")}</Button>
          {!saved && <Button type="button" disabled={save.isPending} variant="outline" onClick={() => {
            setDraft({ name: "" });
            setAdd(false);
          }}>{t("common.cancel")}</Button>}
        </div>
      </form>}
      {save.isSuccess && <p role="status" className="text-sm text-primary">{text("branchSaved")}</p>}
      <ul className="divide-y surface-panel">
        {stores.map(store => <li key={store.id} className="space-y-1 p-4 sm:px-6">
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
