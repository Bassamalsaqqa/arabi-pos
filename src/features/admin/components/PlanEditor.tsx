import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { PlanDefinition, Tenant } from "@/types";
import type { RetirementImpact } from "@/types/platform";
import { storeDay } from "@/utils/storeTime";
import { readMoney, toWesternDigits } from "@/utils/numbers";
import { plansQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { PracticeBadge } from "./Practice";
import { Field, Pair, SaveError } from "./Fields";

function editPlan(plan: PlanDefinition) {
  return {
    name: plan.name, nameAr: plan.nameAr ?? "", description: plan.description, descriptionAr: plan.descriptionAr,
    monthlyPrice: plan.monthlyPrice?.toFixed(2) ?? "", yearlyPrice: plan.yearlyPrice?.toFixed(2) ?? "",
    maxUsers: String(plan.maxUsers), maxBranches: String(plan.maxBranches), maxProducts: String(plan.maxProducts ?? ""),
    features: (plan.features ?? []).join("\n"), featuresAr: (plan.featuresAr ?? []).join("\n"),
    active: plan.active, menu: plan.capabilities.onlineMenu, sortOrder: String(plan.sortOrder),
  };
}

function list(value: string) {
  return value.split("\n").map(line => line.trim()).filter(Boolean);
}

function validCount(value: string, max: number, minimum = 1) {
  return /^\d+$/.test(value) && +value >= minimum && +value <= max;
}

function impactCounts(companies: RetirementImpact["companies"]) {
  const stop = companies.filter(c => c.sales === "stop").length;
  const deadline = companies.filter(c => c.sales === "deadline").length;
  return {
    stop, deadline, stopsSales: stop > 0 || deadline > 0,
    menu: companies.filter(c => c.menuStops).length,
  };
}

function ImpactSummary({ counts }: { counts: ReturnType<typeof impactCounts> }) {
  const { text } = usePlatform();
  const rows = [
    ["salesStopNow", counts.stop],
    ["salesDeadline", counts.deadline],
    ["menuStops", counts.menu],
  ] as const;
  return <div role={counts.stopsSales ? "alert" : undefined} id="retirementImpact" className="space-y-1 text-sm">
    {!counts.stopsSales && <p className="font-medium">{text("salesUnchanged")}</p>}
    {(counts.stopsSales || counts.menu > 0) && <dl className="space-y-1">
      {rows.map(([key, count]) => count > 0 && <div key={key}
        className={cn("flex items-baseline justify-between gap-2 rounded-md bg-muted px-2.5 py-1.5 font-semibold",
          key === "menuStops" ? "text-warning" : "text-destructive")}>
        <dt>{text(key)}</dt>
        <dd className="num text-base">{count}</dd>
      </div>)}
    </dl>}
  </div>;
}

function RetirementCompanies({ companies }: Pick<RetirementImpact, "companies">) {
  const { name, text, time } = usePlatform();
  const labels = { stop: "salesStopNow", deadline: "salesDeadline", restricted: "salesAlreadyStopped", unchanged: "salesUnchanged" } as const;
  const priority = { stop: 0, deadline: 1, unchanged: 2, restricted: 3 };
  const ordered = [...companies].sort((a, b) => priority[a.sales] - priority[b.sales]);
  return <ul className="max-h-64 divide-y overflow-y-auto rounded-md border px-3 focus-visible:ring-2 focus-visible:ring-ring"
    aria-label={text("affected")} tabIndex={0} data-testid="retirement-companies">
    {ordered.map(company => <li key={company.id} className="space-y-1 py-2.5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap justify-between gap-x-2 font-semibold">
        <bdi>{name(company)}</bdi><bdi dir="ltr" className="font-medium text-muted-foreground">{company.companyCode}</bdi>
      </div>
      <p className={company.sales === "stop" || company.sales === "deadline" ? "font-semibold text-destructive" : undefined}>
        {text(labels[company.sales])}{company.deadline && <> · <time dateTime={company.deadline}><bdi>{time(company.deadline)}</bdi></time></>}
      </p>
      {company.menuStops && <p className="text-warning">{text("menuStops")}</p>}
    </li>)}
  </ul>;
}

export function PlanEditor({ plan, affected, close, onDenied }: {
  onDenied: () => void;
  plan: PlanDefinition; affected: Tenant[]; close: (success: boolean) => void;
}) {
  const { text, name, t, amount, day } = usePlatform();
  const client = useQueryClient();
  const [initial] = useState(() => editPlan(plan));
  const [form, update] = useState(initial);
  const [reason, setReason] = useState("");
  // Keep the displayed review fixed until the operator requests a new one.
  const review = useMutation({ mutationFn: () => api.platform.retirementImpact(plan.id), gcTime: 0, retry: false });
  const [confirmedToken, setConfirmedToken] = useState<string>();
  const retiring = plan.active && !form.active;
  const impact = retiring ? review.data : undefined;
  const retiringAssignedPlan = !!impact?.companies.length;
  const retirementConfirmed = !!impact && confirmedToken === impact.token;
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const monthlyPrice = readMoney(form.monthlyPrice);
  const yearlyPrice = readMoney(form.yearlyPrice);
  const features = list(form.features);
  const featuresAr = list(form.featuresAr);
  const save = useAdminWrite(() => api.platform.updatePlan(plan.id, {
    name: form.name.trim(), nameAr: form.nameAr.trim(), description: form.description.trim(), descriptionAr: form.descriptionAr.trim(),
    monthlyPrice: monthlyPrice!, yearlyPrice: yearlyPrice!, currency: "ILS", maxUsers: +form.maxUsers, maxBranches: +form.maxBranches,
    maxProducts: form.maxProducts ? +form.maxProducts : null, capabilities: { onlineMenu: form.menu }, active: form.active,
    features, featuresAr, sortOrder: +form.sortOrder, reason: reason.trim(), revision: plan.revision,
    ...(impact && { retirement: { token: impact.token, confirmed: retirementConfirmed } }),
  }), () => close(true));
  const forbidden = [save.error, review.error].some(error => error instanceof ApiError && error.status === 403);
  useEffect(() => { if (forbidden) onDenied(); }, [forbidden, onDenied]);
  const stale = failedField(save.error) === "revision";
  const staleImpact = failedField(save.error) === "retirement";
  const locked = save.isPending || stale || save.interrupted;
  const counts = impact && !staleImpact ? impactCounts(impact.companies) : undefined;
  const priceChanged = monthlyPrice !== plan.monthlyPrice || yearlyPrice !== plan.yearlyPrice;
  function focusReview() {
    const target = reviewHeading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }
  function refreshImpact() {
    setConfirmedToken(undefined);
    if (staleImpact) save.reset();
    review.mutate();
  }
  function reloadReview() {
    focusReview();
    refreshImpact();
  }
  // A short loading state can leave the heading near the bottom of the screen.
  // Only reposition a requested review if the operator stayed on its heading.
  useEffect(() => {
    const target = reviewHeading.current;
    if (!retiring || review.isPending || !target || document.activeElement !== target) return;
    const top = target.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight / 3) target.scrollIntoView({ block: "start" });
  }, [retiring, review.isPending, review.data, review.error]);
  if (forbidden) return null;
  const changed = (Object.keys(form) as (keyof typeof form)[]).some(key => form[key] !== initial[key]);
  const valid = changed && !!form.name.trim() && !!form.nameAr.trim() && monthlyPrice != null && yearlyPrice != null
    && validCount(form.maxUsers, 1e6) && validCount(form.maxBranches, 1e6) && validCount(form.sortOrder, 1e6, 0)
    && (!form.maxProducts || validCount(form.maxProducts, 1e9))
    && [features, featuresAr].every(rows => rows.length <= 40 && rows.every(line => line.length <= 120));
  const ready = valid && !!reason.trim() && !save.isPending && !stale
    && !staleImpact && (!retiring || (impact && (!retiringAssignedPlan || retirementConfirmed)) || save.interrupted);
  const limits = [
    ["maxBranches", text("branches")], ["maxUsers", text("activeUsers")], ["maxProducts", t("products.title")],
  ] as const;
  return <form className="platform-split"
    onSubmit={e => { e.preventDefault(); if (ready) save.mutate(); }}>
    <fieldset className="min-w-0 divide-y surface-panel" disabled={locked}>
      <div className="space-y-4 p-4 sm:p-6">
        <h2 className="text-lg font-semibold outline-none" tabIndex={-1} ref={heading}>{text("planEdit")} · <bdi>{name(plan)}</bdi></h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["nameAr", "name"] as const).map(key => <Field key={key} id={key} label={text(key === "nameAr" ? "arName" : "enName")}
            value={form[key]} onChange={e => update({ ...form, [key]: e.target.value })} maxLength={80} required />)}
          {(["monthlyPrice", "yearlyPrice"] as const).map(key => <div key={key} className="grid gap-1.5">
            <Label htmlFor={key}>{text(key)} · ILS</Label>
            <AmountInput required id={key} value={form[key]} onValueChange={value => update({ ...form, [key]: value })} />
          </div>)}
        </div>
        <div className="grid gap-1">
          {(["menu", "active"] as const).map(key => <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium">
            <input type="checkbox" id={key === "menu" ? "planMenu" : "planActive"} checked={form[key]} className="size-5 accent-primary"
              aria-describedby={key === "active" && retiring ? "retirementStatus" : undefined}
              onChange={e => {
                if (key === "active" && plan.active) {
                  if (!e.target.checked) refreshImpact();
                  else {
                    setConfirmedToken(undefined);
                    review.reset();
                    if (staleImpact) save.reset();
                  }
                }
                update({ ...form, [key]: e.target.checked });
              }} />
            {text(key === "menu" ? "onlineMenu" : "planActive")}
          </label>)}
          {retiring && <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-muted px-3 py-1 text-sm">
            <div role="status" aria-atomic="true" id="retirementStatus" className="space-y-1 py-1 font-medium">
              {staleImpact ? text("impactOutdated") : review.isError ? text("impactUnavailable") : !counts ? t("common.loading") : <>
                {counts.stop > 0 && <p className="text-destructive">{text("salesStopNow")} · <bdi>{counts.stop}</bdi></p>}
                {counts.deadline > 0 && <p className="text-destructive">{text("salesDeadline")} · <bdi>{counts.deadline}</bdi></p>}
                {!retiringAssignedPlan && <p>{text("affected")} · 0</p>}
                {retiringAssignedPlan && !counts.stopsSales && <p>{text("salesUnchanged")}</p>}
                {!counts.stopsSales && counts.menu > 0 && <p className="text-warning">{text("menuStops")} · <bdi>{counts.menu}</bdi></p>}
              </>}
            </div>
            <Button type="button" variant="link" className="whitespace-normal px-0 underline" aria-controls="planReview" onClick={focusReview}>
              {text("reviewImpact")}
            </Button>
          </div>}
        </div>
      </div>
      <div className="space-y-4 p-4 sm:p-6">
        <h3 className="font-semibold">{text("advice")}</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          {limits.map(([key, label]) => <Field key={key} id={key} inputMode="numeric" dir="ltr" label={label} value={form[key]}
            required={key !== "maxProducts"} hint={key === "maxProducts" ? text("leaveUnlimited") : undefined}
            onChange={e => update({ ...form, [key]: toWesternDigits(e.target.value) })} />)}
        </div>
      </div>
      <details className="group px-4 sm:px-6">
        <summary className="cursor-pointer py-4 font-medium">{text("planDetails")}<DisclosureIndicator /></summary>
        <div className="grid gap-4 pb-4 sm:pb-6 sm:grid-cols-2">
          {([["descriptionAr", "arDescription"], ["description", "enDescription"], ["featuresAr", "arFeatures"], ["features", "enFeatures"]] as const)
            .map(([key, label]) => <div key={key} className="grid gap-1.5">
              <Label htmlFor={key}>{text(label)}</Label>
              <Textarea id={key} dir="auto" value={form[key]} maxLength={key.startsWith("features") ? 4840 : 240}
                onChange={e => update({ ...form, [key]: e.target.value })} />
            </div>)}
          <Field label={text("sortOrder")} value={form.sortOrder} inputMode="numeric" dir="ltr" id="sortOrder"
            onChange={e => update({ ...form, sortOrder: toWesternDigits(e.target.value) })} />
        </div>
      </details>
    </fieldset>
    <section id="planReview" data-testid="review-plan" className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
      <h2 ref={reviewHeading} tabIndex={-1} className="scroll-mt-6 rounded-sm text-lg font-semibold">
        {text(retiring ? "retirementImpact" : "beforeAfter")}
      </h2>
      {retiring && review.isPending && <p className="text-sm">{t("common.loading")}</p>}
      {retiring && review.isError && <div role="alert" className="space-y-2 text-sm">
        <p className="text-destructive">{text("connection")}</p>
        <Button type="button" variant="outline" onClick={reloadReview}>{t("common.retry")}</Button>
      </div>}
      {staleImpact && <SaveError error={save.error} labels={{ retirement: "retirementChanged" }} reload={reloadReview} />}
      <dl>
        <Pair label={text("effective")}>{day(storeDay())}</Pair>
        {monthlyPrice !== plan.monthlyPrice && <Pair label={text("monthlyPrice")}>
          <bdi dir="ltr">{amount(plan.monthlyPrice)} → {amount(monthlyPrice)}</bdi>
        </Pair>}
        {yearlyPrice !== plan.yearlyPrice && <Pair label={text("yearlyPrice")}>
          <bdi dir="ltr">{amount(plan.yearlyPrice)} → {amount(yearlyPrice)}</bdi>
        </Pair>}
        {!retiring && <Pair label={text("onlineMenu")}>{text(form.active && form.menu ? "available" : "unavailable")}</Pair>}
      </dl>
      {counts && retiringAssignedPlan && <ImpactSummary counts={counts} />}
      {(!retiring || counts) && <div className="border-t text-sm">
        <Link to={"/admin/subscriptions?plan=" + plan.id} className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">
          {text("affected")} · {impact ? impact.companies.length : affected.length}
        </Link>
        {impact && retiringAssignedPlan && <RetirementCompanies companies={impact.companies} />}
        {!retiring && affected.slice(0, 4).map(c => <div className="flex flex-wrap justify-between gap-x-3" key={c.id}>
          <span><bdi>{name(c)}</bdi> {c.isPractice && <PracticeBadge />}</span><bdi className="text-muted-foreground" dir="ltr">{c.companyCode}</bdi>
        </div>)}
      </div>}
      {(!retiring || priceChanged) && <p className="text-sm text-muted-foreground">{text("planImpact")}</p>}
      {!retiring && plan.active && plan.capabilities.onlineMenu && !form.menu &&
        <p role="status" className="text-sm font-medium text-destructive">{text("turnOffPlanMenus")}</p>}
      {!form.active && <p className="text-sm">
        {text("planDisable")}{!!counts?.menu && <> {text("itemsRetained")}</>}
      </p>}
      {impact && retiringAssignedPlan && !staleImpact && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 border-t pt-3 text-sm font-medium">
        <input type="checkbox" required disabled={locked} aria-describedby="retirementImpact"
          className="size-5 shrink-0 accent-primary" checked={retirementConfirmed}
          onChange={e => setConfirmedToken(e.target.checked ? impact.token : undefined)} />
        {text("confirmRetirement")}
      </label>}
      <Field label={text("manualConfirm")} id="planReason" value={reason} required maxLength={500} disabled={locked}
        onChange={e => setReason(e.target.value)} />
      {changed && !valid && <p role="alert" className="text-sm text-destructive">{text("invalid")}</p>}
      {!staleImpact && <SaveError error={save.error} reload={stale ? async () => {
        await client.invalidateQueries({ queryKey: plansQuery.queryKey });
        close(false);
      } : undefined} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" data-testid="save-plan" disabled={!ready} variant={counts?.stopsSales ? "destructive" : "default"}>
          {t(save.interrupted ? "common.retry" : "common.save")}
        </Button>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={() => close(false)}>{t("common.cancel")}</Button>
      </div>
    </section>
  </form>;
}
