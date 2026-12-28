import { useContext, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Check, CheckCircle2, ChevronDown, Copy, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { runtimeConfig } from "@/config/env";
import { api } from "@/services/api";
import type { PlanDefinition, TenantPlan } from "@/types";
import type { BillingInterval, BranchInput, CompanyInput, CompanySetup, PlatformPolicy } from "@/types/platform";
import { planRate } from "@/utils/billing";
import { createClientId } from "@/utils/runtime";
import { toWesternDigits } from "@/utils/numbers";
import { plansQuery, policyQuery, useAdminWrite } from "../queries";
import { AdminPlansContext, type SetupDraft } from "../adminPlansContext";
import { failedField, usePlatform } from "../usePlatform";
import { BranchFields } from "./BranchFields";
import { Back, Choice, Field, Pair, Password, SaveError } from "./Fields";

export function Setup() {
  const { text } = usePlatform();
  const flow = useContext(AdminPlansContext);
  const [draft] = useState(flow?.draft);
  const policy = useQuery(policyQuery);
  const plans = useQuery(plansQuery);
  const [created, setCreated] = useState<CompanySetup>();
  if (created) return <Handoff result={created} />;
  return <>
    <Back />
    <PageHeader title={text("newShop")} divider={false} />
    {(!policy.data || policy.isError) && <QueryState query={policy} />}
    {policy.data && (!plans.data || plans.isError) && <QueryState query={plans} />}
    {plans.data && policy.data &&
      <SetupForm draft={draft} unavailable={policy.isError || plans.isError} checkingPlans={plans.isFetching}
        plans={plans.data} policy={policy.data} done={setCreated} reload={async () => {
          await Promise.all([policy.refetch(), plans.refetch()]);
        }} />}
  </>;
}

function SetupForm({ draft, plans, policy, done, reload, unavailable, checkingPlans }: {
  draft?: SetupDraft; unavailable: boolean; checkingPlans: boolean;
  plans: PlanDefinition[]; policy: PlatformPolicy; done: (result: CompanySetup) => void; reload: () => Promise<void>;
}) {
  const { text, t, name, amount } = usePlatform();
  const flow = useContext(AdminPlansContext);
  const [suffix] = useState(() => draft?.suffix ?? createClientId().slice(0, 6));
  const [form, setForm] = useState(draft?.form ?? {
    name: "", nameAr: "", ownerName: "", ownerEmail: "", ownerUsername: "owner", city: "",
  });
  const [ownerPassword, setOwnerPassword] = useState("");
  const [branch, setBranch] = useState<BranchInput>(draft?.branch ?? { name: "", preset: "blank" });
  const [custom, setCustom] = useState(draft?.custom);
  const [choice, setChoice] = useState<{ code: TenantPlan; paid: boolean }>({ code: "trial", paid: false });
  const [trial, setTrial] = useState(draft?.trial ?? true);
  const [interval, setCadence] = useState<BillingInterval>(draft?.interval ?? "monthly");
  const slug = toWesternDigits(form.name.trim()).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "");
  const companyCode = custom ?? ((slug || "shop") + "-" + suffix);
  const eligible = plans.filter(p => planRate(p, interval) != null);
  const plan = eligible.find(p => p.code === choice.code && (choice.paid || planRate(p, interval) === 0));
  const rate = planRate(plan, interval);
  // A free or unavailable quote ends any earlier paid choice, including after a refresh.
  useEffect(() => {
    if (choice.paid && !rate) setChoice({ code: choice.code, paid: false });
  }, [choice, rate]);
  const payload: CompanyInput = {
    ...branch, ...form, ownerPassword, companyCode, plan: plan?.code ?? "trial", planRevision: plan?.revision, rate, billingInterval: interval, status: trial ? "trial" : "active",
    branchName: branch.name.trim() || form.name.trim(), branchNameAr: branch.name.trim() ? undefined : form.nameAr.trim(),
    expectedTrialDurationDays: trial ? policy.trialDurationDays : undefined,
  };
  const save = useAdminWrite(() => api.admin.createTenant(payload), done);
  const field = failedField(save.error);
  const stale = !!field && ["plan", "planRevision", "rate", "expectedTrialDurationDays", "ownerPassword"].includes(field);
  const interrupted = save.interrupted;
  const login = useRef<HTMLDetailsElement>(null);
  const options = useRef<HTMLDetailsElement>(null);
  const codeValid = /^[a-z0-9_-]{1,80}$/.test(companyCode);
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim());
  const loginValid = codeValid && !!form.ownerUsername.trim();
  useEffect(() => {
    if (field === "companyCode" && login.current) login.current.open = true;
    if (rate == null && options.current) options.current.open = true;
  }, [field, rate]);
  const valid = interrupted || (!unavailable && form.name.trim() && form.ownerName.trim() && loginValid
    && emailValid && ownerPassword.trim().length >= policy.minimumPasswordLength
    && rate != null && !stale);
  const bind = (key: keyof typeof form) => ({
    value: form[key], "aria-invalid": field === key,
    onChange: (event: ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: event.target.value }),
  });
  const select = (event: ChangeEvent<HTMLSelectElement>) => {
    const selected = eligible.find(p => p.code === event.target.value);
    if (selected) setChoice({ code: selected.code, paid: planRate(selected, interval) !== 0 });
  };
  const trialLabel = text("trial") + " · " + policy.trialDurationDays + " " + text("days");
  const needsPlan = !plan && !interrupted && !unavailable && !save.isPending && !checkingPlans;
  return <form className="platform-split"
    onChange={() => { if (save.isError && !stale && !interrupted) save.reset(); }}
    onSubmit={event => {
      event.preventDefault();
      if (valid && !save.isPending) save.mutate();
    }}>
    {checkingPlans && !interrupted && <p role="status" className="col-span-full">{t("common.loading")}</p>}
    {needsPlan && !eligible.length && <div className="col-span-full flex flex-wrap items-center gap-3 surface-panel p-4">
      <p role="alert" className="grow basis-80 text-sm font-medium">{text(flow?.canManagePlans ? "noPricedPlans" : "askForPlan")}</p>
      {flow?.canManagePlans ? <Button asChild variant="outline">
        <Link to="/admin/plans" onClick={() => flow.keep({ form, branch, suffix, custom, trial, interval })}>
          {text("managePlans")}
        </Link>
      </Button> : <Button type="button" variant="outline" onClick={reload}>
        {text("refreshPlans")}
      </Button>}
    </div>}
    <fieldset className="min-w-0 divide-y surface-panel" disabled={save.isPending || interrupted}>
      <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
        <Field id="companyName" label={text("shopName")} autoComplete="organization" required maxLength={160} {...bind("name")} />
        <Field id="ownerName" required label={t("admin.ownerName")} maxLength={120} {...bind("ownerName")} />
        <Field id="ownerEmail" required label={t("admin.ownerEmail")} type="email" dir="ltr" maxLength={190} {...bind("ownerEmail")}
          aria-invalid={field === "ownerEmail" || (!!form.ownerEmail && !emailValid)}
          hint={form.ownerEmail && !emailValid ? text("checkEmail") : undefined} />
        <Password minimum={policy.minimumPasswordLength} value={ownerPassword} update={setOwnerPassword} />
      </div>
      <details ref={login} data-testid="setup-login" className="group px-4 sm:px-6">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm">
          <span className="grid min-w-0 gap-1">
            <strong>{text("ownerLogin")}</strong>
            <span className="flex flex-wrap gap-x-4 gap-y-1 group-open:hidden">
              <span>{t("login.companyCode")} <bdi dir="ltr">{companyCode}</bdi></span>
              <span>{t("login.username")} <bdi>{form.ownerUsername}</bdi></span>
            </span>
          </span>
          <ChevronDown aria-hidden className="size-5 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-4 pb-4 sm:grid-cols-2">
          <Field id="companyCode" label={t("login.companyCode")} hint={text("codeHint")} required maxLength={80}
            dir="ltr" autoCapitalize="none" spellCheck={false} aria-invalid={field === "companyCode" || !codeValid}
            value={companyCode} onChange={e => setCustom(toWesternDigits(e.target.value).toLowerCase().trim())} />
          <Field id="ownerUsername" required label={t("login.username")} autoCapitalize="none" spellCheck={false} maxLength={80}
            {...bind("ownerUsername")} aria-invalid={!form.ownerUsername.trim()} />
        </div>
      </details>
      <details ref={options} data-testid="setup-options" className="group px-4 sm:px-6">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
          {text("setupOptions")}<ChevronDown className="size-4 transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-4 pb-4 sm:pb-6 sm:grid-cols-2">
          <Choice id="startAs" label={text("startAs")} value={trial ? "trial" : "active"} onChange={e => setTrial(e.target.value === "trial")}>
            <option value="trial">{plan ? trialLabel : text("trial")}</option>
            <option value="active">{text("active")}</option>
          </Choice>
          <Choice id="startPlan" label={text("plan")} required disabled={!eligible.length} value={plan?.code ?? ""} onChange={select}>
            {!plan && <option value="" disabled>{text(eligible.length ? "selectPlan" : "emptyPlans")}</option>}
            {eligible.map(p => <option key={p.id} value={p.code}>{name(p)}</option>)}
          </Choice>
          <Choice id="interval" label={text("interval")} value={interval} onChange={e => setCadence(e.target.value as BillingInterval)}>
            <option value="monthly">{text("monthly")}</option><option value="yearly">{text("yearly")}</option>
          </Choice>
          <Field id="city" label={t("admin.city")} maxLength={80} {...bind("city")} />
          <Field id="nameAr" label={text("shopAr")} maxLength={160} {...bind("nameAr")} />
          <BranchFields initial={name(form)} value={branch} update={setBranch} />
        </div>
      </details>
    </fieldset>
    <section data-testid="setup-summary" className="min-w-0 space-y-4 surface-panel p-4 sm:p-6 xl:sticky xl:top-6">
      <div>
        <h2 className="text-lg font-semibold">{text("shopReview")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{text("defaults")}</p>
      </div>
      <dl>
        <Pair label={text("shopName")}>{name(form)}</Pair>
        <Pair label={t("login.companyCode")}>{companyCode}</Pair>
        {branch.name.trim() && <Pair label={text("branchName")}>{branch.name.trim()}</Pair>}
        {branch.preset && branch.preset !== "blank" && <Pair label={text("preset")}>{text(branch.preset)}</Pair>}
        <Pair label={t("admin.owner")}>{form.ownerName}</Pair>
        {!interrupted && plan && <Pair label={text("startAs")}>{trial ? trialLabel : text("active")}</Pair>}
      </dl>
      {!interrupted && plan && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary-soft p-3">
        <div className="grid gap-0.5">
          <strong><bdi>{name(plan)}</bdi></strong>
          <span className="text-sm">{text("rate")} · {text(interval)}</span>
        </div>
        <bdi className="num text-xl font-bold">{amount(rate)}</bdi>
      </div>}
      {branch.preset && branch.preset !== "blank" && <p className="text-sm font-medium">{text("presetNote")}</p>}
      {(interrupted || plan) && <p className="text-sm text-muted-foreground">{text(interrupted ? "recoverSetup" : trial ? "trialNote" : "termsNote")}</p>}
      {!loginValid && <p role="alert" className="text-sm text-destructive">{text("checkLogin")}</p>}
      {needsPlan && eligible.length > 0 && <div className="space-y-2">
        <p role="alert" className="text-sm font-medium">{text("choosePlan")}</p>
        <Button type="button" variant="outline" className="w-full" aria-controls="startPlan" onClick={() => {
          if (options.current) options.current.open = true;
          options.current?.querySelector<HTMLSelectElement>("#startPlan")?.focus();
        }}>{text("selectPlan")}</Button>
      </div>}
      <SaveError error={save.error} reload={stale ? async () => { await reload(); save.reset(); } : undefined} />
      <Button size="lg" className="w-full" type="submit" data-testid="create-company" disabled={!valid || save.isPending}>
        {save.isPending ? t("common.loading") : interrupted ? t("common.retry") : text("create")}
      </Button>
    </section>
  </form>;
}

function Handoff({ result: { tenant, owner } }: { result: CompanySetup }) {
  const { t, name, text } = usePlatform();
  // Only opt into the public default. Custom usernames and passwords stay out of links.
  const url = "/login?setup=" + encodeURIComponent(tenant.companyCode ?? "") + (owner.username === "owner" ? "&owner=1" : "");
  const link = new URL(url, location.origin).href;
  const [copy, setCopy] = useState<"done" | "manual">();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <div className="mx-auto max-w-lg space-y-4">
    <Back />
    <section className="space-y-6 surface-panel p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <CheckCircle2 aria-hidden className="size-7 shrink-0 text-primary" />
        <h1 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">{text("ready")}</h1>
      </div>
      <dl>
        <Pair label={text("shopName")}>{name(tenant)}</Pair>
        <Pair label={t("login.companyCode")}>{tenant.companyCode}</Pair>
        <Pair label={t("login.username")}>{owner.username}</Pair>
      </dl>
      <p className="text-sm">{text("handoff")}</p>
      <div className="grid gap-2">
        <Button asChild size="lg" className="whitespace-normal">
          <Link to={url} data-testid="owner-link" target={runtimeConfig.apiMode === "remote" ? "_blank" : undefined} rel="noopener noreferrer">
            {text("firstProduct")}<ExternalLink />
          </Link>
        </Button>
        <Button variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setCopy("done"); } catch { setCopy("manual"); }
        }}>{copy === "done" ? <Check /> : <Copy />}{text(copy === "done" ? "copied" : "copyLink")}</Button>
        {copy === "manual" && <Input readOnly dir="ltr" aria-label={text("copyLink")} value={link} onFocus={e => e.currentTarget.select()} />}
      </div>
    </section>
    <Button asChild variant="ghost" className="w-full">
      <Link to={"/admin/tenants?tenant=" + tenant.id}>{text("companyRecord")}</Link>
    </Button>
  </div>;
}
