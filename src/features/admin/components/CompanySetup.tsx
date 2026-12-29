import { useContext, useEffect, useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { addDays, defaultTimeZone, storeDay } from "@/utils/storeTime";
import { api } from "@/services/api";
import type { PlanDefinition, Tenant, TenantPlan } from "@/types";
import type { BillingInterval, BranchInput, CompanyInput, CompanySetup, PlatformPolicy, StarterPreset } from "@/types/platform";
import { planRate } from "@/utils/billing";
import { createClientId } from "@/utils/runtime";
import { toWesternDigits } from "@/utils/numbers";
import { companyQuery, plansQuery, policyQuery, useAdminWrite } from "../queries";
import { AdminPlansContext, type SetupDraft } from "../adminPlansContext";
import { failedField, usePlatform } from "../usePlatform";
import { BranchFields } from "./BranchFields";
import { Handoff } from "./CompanyHandoff";
import { PracticeAction, PracticeBadge, RetirementChecklist } from "./Practice";
import { Back, Choice, Field, Pair, Password, SaveError } from "./Fields";

export function Setup({ sourceId }: { sourceId?: string }) {
  const { text } = usePlatform();
  const flow = useContext(AdminPlansContext);
  const [draft] = useState(flow?.draft?.sourceId === sourceId ? flow?.draft : undefined);
  const original = useQuery({ ...companyQuery(sourceId ?? ""), enabled: !!sourceId });
  const source = original.data?.tenant;
  const policy = useQuery(policyQuery);
  const plans = useQuery(plansQuery);
  const [created, setCreated] = useState<CompanySetup>();
  if (created) return <Handoff result={created} source={source} />;
  if (sourceId) {
    if (!original.isFetchedAfterMount || !source) return <><Back /><QueryState query={original} /></>;
    if (source.id !== sourceId || !source.isPractice) return <><Back /><p role="alert">{text("invalidSource")}</p></>;
    if (source.realTenantId) return <div className="max-w-lg space-y-4">
      <Back />
      <div><PracticeAction tenant={source} /></div>
      <RetirementChecklist source={source} />
    </div>;
  }
  return <>
    {source ? <Back to={`?tenant=${source.id}`}>{source.companyCode}</Back> : <Back />}
    <PageHeader title={text(source ? "startReal" : "newShop")} divider={false} />
    {original.isError && <QueryState query={original} />}
    {(!policy.data || policy.isError) && <QueryState query={policy} />}
    {policy.data && (!plans.data || plans.isError) && <QueryState query={plans} />}
    {plans.data && policy.data &&
      <SetupForm source={source} draft={draft} unavailable={policy.isError || plans.isError || original.isError} checkingPlans={plans.isFetching || policy.isFetching || original.isFetching}
        plans={plans.data} policy={policy.data} reloadPolicy={policy.refetch} done={setCreated} reload={async () => {
          await Promise.all([policy.refetch(), plans.refetch(), sourceId && original.refetch()]);
        }} />}
  </>;
}

function SetupForm({ source, draft, plans, policy, done, reloadPolicy, reload, unavailable, checkingPlans }: {
  source?: Tenant; draft?: SetupDraft; reloadPolicy: () => Promise<unknown>; unavailable: boolean; checkingPlans: boolean;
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
  const [practice, setPractice] = useState(!source && !!draft?.practice);
  const [reviewed, setReviewed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [custom, setCustom] = useState(draft?.custom ?? (source ? "" : undefined));
  const [choice, setChoice] = useState<{ code?: TenantPlan; paid: boolean }>({ code: source ? undefined : "trial", paid: false });
  const [trial, setTrial] = useState(draft?.trial ?? (source ? undefined : true));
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
  const trialDays = trial ? policy.trialDurationDays : undefined;
  useEffect(() => setConfirmed(false), [plan?.code, plan?.revision, rate, interval, trial, trialDays]);
  const sample = practice && branch.preset && branch.preset !== "blank" ? branch.preset : undefined;
  const payload: CompanyInput = {
    ...branch, ...form, ownerPassword, companyCode, plan: plan?.code ?? "trial", planRevision: plan?.revision, rate, billingInterval: interval, status: trial ? "trial" : "active",
    isPractice: practice, preset: sample ?? "blank",
    ...(source && { practiceSourceId: source.id, practiceReviewed: reviewed }),
    branchName: branch.name.trim() || form.name.trim(), branchNameAr: branch.name.trim() ? undefined : form.nameAr.trim(),
    expectedTrialDurationDays: trialDays,
  };
  const save = useAdminWrite(() => api.admin.createTenant(payload), done);
  const field = failedField(save.error);
  // A clean start can reject a reused password under the same field as a
  // policy change. Refresh the minimum without discarding the agreed terms.
  const rejectedPassword = !!source && field === "ownerPassword";
  useEffect(() => {
    if (rejectedPassword) void reloadPolicy();
  }, [rejectedPassword, reloadPolicy]);
  const stale = !rejectedPassword && !!field && ["plan", "planRevision", "rate", "expectedTrialDurationDays", "ownerPassword", "practiceSourceId", "preset"].includes(field);
  const interrupted = save.interrupted;
  const login = useRef<HTMLDetailsElement>(null);
  const options = useRef<HTMLDetailsElement>(null);
  const codeValid = /^[a-z0-9_-]{1,80}$/.test(companyCode) && companyCode !== source?.companyCode;
  const sameEmail = !!source && form.ownerEmail.trim().toLowerCase() === source.ownerEmail.toLowerCase();
  const emailValid = !sameEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim());
  const loginValid = codeValid && !!form.ownerUsername.trim();
  useEffect(() => {
    if ((source || field === "companyCode") && login.current) login.current.open = true;
    if (rate == null && options.current) options.current.open = true;
  }, [field, rate, source]);
  const valid = interrupted || (!rejectedPassword && !unavailable && !checkingPlans && (!practice || sample)
    && (!source || (reviewed && confirmed && trial !== undefined)) && form.name.trim() && form.ownerName.trim() && loginValid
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
    onChange={() => { if (save.isError && !stale && !interrupted && !rejectedPassword) save.reset(); }}
    onSubmit={event => {
      event.preventDefault();
      if (valid && !save.isPending) save.mutate();
    }}>
    {checkingPlans && !interrupted && <p role="status" className="col-span-full">{t("common.loading")}</p>}
    {needsPlan && !eligible.length && <div className="col-span-full flex flex-wrap items-center gap-3 surface-panel p-4">
      <p role="alert" className="grow basis-80 text-sm font-medium">{text(flow?.canManagePlans ? "noPricedPlans" : "askForPlan")}</p>
      {flow?.canManagePlans ? <Button asChild variant="outline">
        <Link to="/admin/plans" onClick={() => flow.keep({ form, branch, suffix, custom, trial, interval, practice, sourceId: source?.id })}>
          {text("managePlans")}
        </Link>
      </Button> : <Button type="button" variant="outline" onClick={reload}>
        {text("refreshPlans")}
      </Button>}
    </div>}
    <fieldset className="min-w-0 divide-y surface-panel" disabled={save.isPending || interrupted}>
      {source ? <section className="space-y-2 p-4 text-sm sm:px-6">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <bdi className="font-semibold">{name(source)}</bdi>
          <PracticeBadge />
        </div>
        <p className="font-medium text-destructive">{text("stopConversion")}</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
          <input id="practiceReviewed" type="checkbox" required className="size-5 shrink-0 accent-primary"
            checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
          {text("reviewPractice")}
        </label>
        <p>{text("realSetup")}</p>
      </section> : <fieldset className="grid min-w-0 gap-3 p-4 sm:p-6">
        <legend className="float-start w-full text-sm font-semibold">{text("shopStart")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(["startEmpty", "startPractice"] as const).map(mode => <Label key={mode}
            className="flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
            <input id={mode} type="radio" name="shopStart" className="size-5 shrink-0 accent-primary" value={mode}
              checked={practice === (mode === "startPractice")} onChange={() => {
                setPractice(mode === "startPractice");
                setBranch({ ...branch, preset: "blank" });
              }} />
            {text(mode)}
          </Label>)}
        </div>
        {practice && <>
          <Choice id="preset" label={text("preset")} required value={sample ?? ""}
            onChange={e => setBranch({ ...branch, preset: e.target.value as StarterPreset })}>
            <option value="" disabled>{text("sampleChoice")}</option>
            {(["market", "cafe", "bakery"] as const).map(key => <option value={key} key={key}>
              {text(key)} · {text(key === "market" ? "fiveProducts" : "fourProducts")}
            </option>)}
          </Choice>
          {sample && <p role="status" className="text-sm font-medium">{text(`${sample}Stock`)}</p>}
          <p className="text-sm text-muted-foreground">{text("sampleHint")}</p>
        </>}
      </fieldset>}
      <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
        <Field id="companyName" label={text("shopName")} autoComplete="organization" required maxLength={160} {...bind("name")} />
        <Field id="ownerName" required label={t("admin.ownerName")} maxLength={120} {...bind("ownerName")} />
        <Field id="ownerEmail" required label={t("admin.ownerEmail")} type="email" dir="ltr" maxLength={190} {...bind("ownerEmail")}
          aria-invalid={field === "ownerEmail" || (!!form.ownerEmail && !emailValid)}
          hint={sameEmail ? text("emailUsed") : form.ownerEmail && !emailValid ? text("checkEmail") : undefined} />
        <Password minimum={policy.minimumPasswordLength} value={ownerPassword} update={value => {
          setOwnerPassword(value);
          if (rejectedPassword) save.reset();
        }} />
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
          <Field id="companyCode" label={t("login.companyCode")} hint={companyCode && source?.companyCode === companyCode ? text("codeUsed") : text("codeHint")} required maxLength={80}
            dir="ltr" autoCapitalize="none" spellCheck={false} aria-invalid={field === "companyCode" || (!!companyCode && !codeValid)}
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
          <Choice id="startAs" label={text("startAs")} required value={trial === undefined ? "" : trial ? "trial" : "active"} onChange={e => setTrial(e.target.value === "trial")}>
            {source && <option value="" disabled>{text("selectStatus")}</option>}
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
    <section data-testid="setup-summary" className="min-w-0 space-y-3 surface-panel p-4 sm:px-5 xl:sticky xl:top-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 className="text-lg font-semibold">{text("shopReview")}</h2>
          {practice && <PracticeBadge />}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{text("defaults")}</p>
      </div>
      <dl className="platform-review">
        <Pair label={text("shopName")}>{name(form)}</Pair>
        <Pair label={t("login.companyCode")}>{companyCode}</Pair>
        {branch.name.trim() && <Pair label={text("branchName")}>{branch.name.trim()}</Pair>}
        <Pair label={text("preset")}>{sample ? text(sample) + " · " + text(`${sample}Stock`) : text(practice ? "sampleChoice" : "emptyStock")}</Pair>
        <Pair label={t("admin.owner")}>{form.ownerName}</Pair>
        {!interrupted && plan && <>
          <Pair label={text("startAs")}>{trial === undefined ? text("selectStatus") : trial ? trialLabel : text("active")}</Pair>
          {trial && <TrialEstimate days={policy.trialDurationDays} />}
          <Pair label={text("onlineMenu")}>{text(practice ? "menuOff" : plan.capabilities.onlineMenu ? "available" : "unavailable")}</Pair>
        </>}
      </dl>
      {!interrupted && plan && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary-soft px-3 py-2">
        <div className="grid gap-0.5">
          <strong>{text("plan")} · <bdi>{name(plan)}</bdi></strong>
          <span className="text-sm">{text(trial ? "futureRate" : "rate")} · {text(interval)}</span>
        </div>
        <bdi className="num text-xl font-bold">{amount(rate)}</bdi>
      </div>}
      {interrupted ? <p className="text-sm">{text("recoverSetup")}</p> : plan && trial !== undefined && <>
        <p className="text-sm">{text("noPayment")} {text(trial ? "trialNote" : "termsNote")}</p>
        {source && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
          <input id="confirmTerms" type="checkbox" required disabled={save.isPending || stale || checkingPlans} checked={confirmed}
            className="size-5 shrink-0 accent-primary" onChange={e => setConfirmed(e.target.checked)} />
          <span>{text("confirmTerms")} · <bdi>{name(plan)}</bdi> · {trial ? trialLabel : text("active")} · <bdi>{amount(rate)}</bdi> / {text(interval)}</span>
        </label>}
      </>}
      {!loginValid && (!source || !!companyCode) && <p role="alert" className="text-sm text-destructive">{text("checkLogin")}</p>}
      {needsPlan && eligible.length > 0 && <div className="space-y-2">
        <p role="alert" className="text-sm font-medium">{text("choosePlan")}</p>
        <Button type="button" variant="outline" className="w-full" aria-controls="startPlan" onClick={() => {
          if (options.current) options.current.open = true;
          options.current?.querySelector<HTMLSelectElement>("#startPlan")?.focus();
        }}>{text("selectPlan")}</Button>
      </div>}
      <SaveError error={save.error} labels={{
        preset: practice ? "reviewSamples" : "samplesRestricted",
        ownerPassword: source && ownerPassword.trim().length >= policy.minimumPasswordLength ? "newRealPassword" : "passwordRule", practiceSourceId: "sourceChanged", practiceReviewed: "stopConversion",
      }} reload={stale ? async () => { setConfirmed(false); await reload(); save.reset(); } : undefined} />
      <Button size="lg" className="w-full" type="submit" data-testid="create-company" disabled={!valid || save.isPending}>
        {save.isPending ? t("common.loading") : interrupted ? t("common.retry") : text("create")}
      </Button>
    </section>
  </form>;
}

// Laravel adds calendar days in Hebron, preserving wall time across clock changes.
function TrialEstimate({ days }: { days: number }) {
  const { text, day, locale } = usePlatform();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const clock = new Intl.DateTimeFormat(locale, { timeZone: defaultTimeZone, timeStyle: "short", numberingSystem: "latn" });
  return <Pair label={text("estimateEnd")}>
    {day(addDays(storeDay(defaultTimeZone, now), days))} · <span className="whitespace-nowrap">{clock.format(now)}</span> · <span className="whitespace-nowrap">{text("hebron")}</span>
  </Pair>;
}
