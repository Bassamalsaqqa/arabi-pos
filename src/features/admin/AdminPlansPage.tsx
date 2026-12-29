import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Pencil, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import type { PlanDefinition } from "@/types";
import { AdminShell } from "./AdminShell";
import { Back, Pair } from "./components/Fields";
import { PlanEditor } from "./components/PlanEditor";
import { companiesQuery, plansQuery } from "./queries";
import { AdminPlansContext } from "./adminPlansContext";
import { usePlatform } from "./usePlatform";

function PlanCompanies({ plan, count }: { plan: PlanDefinition; count?: number }) {
  const { text, name } = usePlatform();
  if (!count) return <dl><Pair label={text("affected")}>{count}</Pair></dl>;
  return <Link to={"/admin/subscriptions?plan=" + encodeURIComponent(plan.id)}
    className="flex min-h-11 items-center justify-between gap-2 text-sm font-medium text-primary hover:underline">
    <span>{text("affected")}<span className="sr-only"> · <bdi>{name(plan)}</bdi></span></span>
    <span className="flex items-center gap-1 font-semibold">
      {count}<ChevronRight aria-hidden className="size-4 shrink-0 rtl:rotate-180" />
    </span>
  </Link>;
}

export default function AdminPlansPage() {
  const { text, t, name, amount } = usePlatform();
  const access = useContext(AdminPlansContext);
  const canEdit = access?.canManagePlans;
  const plans = useQuery(plansQuery);
  const companies = useQuery(companiesQuery);
  const [edit, setEdit] = useState<PlanDefinition>();
  const editing = canEdit && edit;
  const [saved, setSaved] = useState(false);
  const affected = (plan: PlanDefinition) => companies.data?.filter(c => c.plan === plan.code);
  return <AdminShell>
    {access?.draft && !editing && <Back to={"/admin/tenants?new=1" + (access.draft.sourceId ? "&practiceSourceId=" + access.draft.sourceId : "")}>{text("returnToSetup")}</Back>}
    <PageHeader divider={false} title={t("admin.nav.plans")} subtitle={text("advisory")} />
    {!canEdit && <p role="alert" className="mb-4 font-medium">{text("plansReadOnly")}</p>}
    {saved && <p role="status" className="mb-4 text-sm font-medium text-primary">{text("planSaved")}</p>}
    {(!plans.data || plans.isError) && <QueryState query={plans} />}
    {(!companies.data || companies.isError) && <QueryState query={companies} />}
    {!editing && plans.isSuccess && !plans.data.length && <div className="flex flex-wrap items-center justify-between gap-3 surface-panel p-4 sm:p-6">
      <p role="status" className="font-medium">{text("emptyPlans")}</p>
      <Button variant="outline" disabled={plans.isFetching} onClick={() => void plans.refetch()}>
        <RefreshCw aria-hidden />{text("refresh")}
      </Button>
    </div>}
    {editing && companies.data ? <PlanEditor plan={editing} affected={affected(editing) ?? []} onDenied={access.deny} close={success => {
      setEdit(undefined);
      setSaved(success);
    }} /> : <div className="grid gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
      {plans.data?.map(plan => <section key={plan.id} className="flex min-w-0 flex-col gap-4 surface-panel p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold"><bdi>{name(plan)}</bdi></h2>
          <span className={plan.active ? "text-sm font-medium text-primary" : "text-sm font-medium text-destructive"}>
            {text(plan.active ? "active" : "planRetired")}
          </span>
        </div>
        <div>
          <dl className="space-y-0.5">
            <Pair label={text("monthlyPrice")}><span className="num text-base">{amount(plan.monthlyPrice, plan.currency)}</span></Pair>
            <Pair label={text("yearlyPrice")}>{amount(plan.yearlyPrice, plan.currency)}</Pair>
          </dl>
          <PlanCompanies plan={plan} count={companies.isSuccess && plans.isSuccess ? affected(plan)?.length : undefined} />
        </div>
        <dl className="flex-1">
          <Pair label={text("branches")}>{plan.maxBranches}</Pair>
          <Pair label={text("activeUsers")}>{plan.maxUsers}</Pair>
          <Pair label={t("products.title")}>{plan.maxProducts === null ? text("noLimit") : plan.maxProducts}</Pair>
          <Pair label={text("onlineMenu")}>{text(plan.active && plan.capabilities.onlineMenu ? "available" : "unavailable")}</Pair>
        </dl>
        {canEdit && <Button variant="outline" className="w-full whitespace-normal" data-testid={"edit-" + plan.id} disabled={!companies.isSuccess || !plans.isSuccess || plans.isFetching}
          onClick={() => { setSaved(false); setEdit(plan); }}>
          <Pencil aria-hidden />{text("planEdit")}<span className="sr-only"> · <bdi>{name(plan)}</bdi></span>
        </Button>}
      </section>)}
    </div>}
  </AdminShell>;
}
