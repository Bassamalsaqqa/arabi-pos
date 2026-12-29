import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { PlatformKey } from "@/i18n/platform";
import { api } from "@/services/api";
import type { PlanDefinition, Subscription, Tenant } from "@/types";
import type { BillingInterval, SubscriptionChange, TermsAction } from "@/types/platform";
import { hasAutomaticPeriod, planRate, renewal, validDay } from "@/utils/billing";
import { addDays, storeDay } from "@/utils/storeTime";
import { useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
import { Choice, Field, Pair, SaveError } from "./Fields";
import { Usage } from "./Usage";

const messages: Record<TermsAction, PlatformKey> = {
  "change-plan": "switchHint", renew: "renewHint", extend: "extendHint", edit: "paySeparate",
  pause: "pauseHint", cancel: "cancelHint", resume: "resumeHint",
};

interface Props {
  tenant: Tenant;
  sub: Subscription | null;
  operation: TermsAction;
  plans: PlanDefinition[];
  renew: () => void;
  close: (saved: boolean) => void;
}

export function TermsForm({ tenant, sub, operation, plans, renew, close }: Props) {
  const { text, name, day, time, t, amount } = usePlatform();
  const client = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const existing = plans.find(p => p.id === sub?.planId);
  const assigned = plans.find(p => p.code === tenant.plan);
  const menuAvailable = !tenant.isPractice && tenant.status !== "suspended" && assigned?.active
    && assigned.capabilities.onlineMenu && sub?.access.mode !== "restricted";
  const [planId, setPlan] = useState(existing?.active && sub?.status !== "trialing" ? existing.id : "");
  const [interval, setCadence] = useState<BillingInterval>(sub?.billingInterval ?? "monthly");
  const [until, setUntil] = useState("");
  const [grace, setGrace] = useState(sub?.graceDate ?? "");
  const [note, setNote] = useState(sub?.manualNote ?? "");
  const [billing, setBilling] = useState<"ok" | "due" | "overdue">(sub && sub.billingStatus !== "paused" ? sub.billingStatus : "ok");
  const [reason, setReason] = useState("");
  const today = storeDay(undefined, sub?.access.serverTime);
  const dates = renewal(sub, interval);
  const min = addDays(sub?.periodEnd && sub.periodEnd > today ? sub.periodEnd : today, 1);
  const manual = hasAutomaticPeriod(sub);
  const retiredWindow = manual && !!sub?.access.endsAt;
  const blockedSwitch = manual && operation === "change-plan";
  const needsRenewal = blockedSwitch || (manual && operation === "edit" && (billing !== "ok" || !!grace));
  const choosing = operation === "renew" || (operation === "change-plan" && !manual);
  const plan = plans.find(p => p.id === planId);
  const rate = planRate(plan, interval);
  const unchanged = planId === sub?.planId && sub?.billingInterval === interval && sub?.rate === rate && sub?.currency === "ILS";
  const earlyChange = operation === "renew" && dates.early && !unchanged;
  const incorrectGrace = operation === "edit" && !!grace && grace !== sub?.graceDate && (!validDay(grace) || grace < min);
  const destructive = operation === "pause" || operation === "cancel";
  const common = { reason: reason.trim(), revision: sub?.revision ?? 0 };
  function proposed(): SubscriptionChange | undefined {
    if (needsRenewal) return;
    if (operation === "renew" || operation === "change-plan") {
      if (rate == null || !plan || earlyChange || (operation === "change-plan" && unchanged)) return;
      const terms = { ...common, planId, rate, billingInterval: interval, planRevision: plan.revision };
      return operation === "renew" ? {
        ...terms, operation, expectedPeriodStart: dates.start, expectedPeriodEnd: dates.end, expectedEarly: dates.early,
      } : { ...terms, operation };
    }
    if (!sub) return;
    if (operation === "extend") {
      if (!sub.periodEnd || !validDay(until) || until < min) return;
      return { ...common, operation, currentPeriodEndsAt: until };
    }
    if (operation === "edit") {
      if (incorrectGrace || (sub.billingStatus === billing && (sub.graceDate ?? "") === grace && (sub.manualNote ?? "") === note)) return;
      return { ...common, operation, billingStatus: billing, manualNote: note,
        graceEndsAt: (sub.graceDate ?? "") === grace ? undefined : grace || null };
    }
    return { ...common, operation };
  }
  const payload = proposed();
  const save = useAdminWrite(() => api.platform.changeSubscription(tenant.id, sub?.id, payload!), () => close(true));
  const stale = ["pauseReview", "servicePeriod", "expectedPeriodStart", "revision", "planId", "planRevision", "rate", "status"].includes(failedField(save.error) ?? "");
  const valid = (save.interrupted || (payload && common.reason && !stale)) && !save.isPending;
  const blocked = save.isPending || save.interrupted || stale;
  const action = operation === "renew" && (!sub || sub.status === "trialing") ? "activate" : operation;
  return <form data-testid="terms-preview" className="platform-split"
    onSubmit={e => { e.preventDefault(); if (valid) save.mutate(); }}>
    <section className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">{text(action)} · <bdi>{name(tenant)}</bdi></h2>
      {!blockedSwitch && <p className="text-sm">{text(messages[operation])}</p>}
      <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={blocked}>
        {choosing && <>
          <Choice label={text("plan")} id="termsPlan" required value={planId} onChange={e => setPlan(e.target.value)}>
            <option value="" disabled>{text("plan")}</option>
            {plans.filter(p => p.active).map(p => <option value={p.id} key={p.id}>{name(p)}</option>)}
          </Choice>
          <Choice id="termsInterval" label={text("interval")} value={interval} onChange={e => setCadence(e.target.value as BillingInterval)}>
            <option value="monthly">{text("monthly")}</option><option value="yearly">{text("yearly")}</option>
          </Choice>
        </>}
        {operation === "extend" && <Field type="date" id="extendUntil" className="sm:col-span-2" required min={min}
          label={text("periodUntil")} value={until} hint={text("noReductions")} onChange={e => setUntil(e.target.value)} />}
        {operation === "edit" && <>
          <Choice label={text("billingStatus")} id="collectionState" value={billing} onChange={e => setBilling(e.target.value as typeof billing)}>
            <option value="ok">{text("ok")}</option><option value="due">{text("due")}</option><option value="overdue">{text("late")}</option>
          </Choice>
          <Field type="date" id="graceUntil" disabled={manual || sub?.status === "expired"} label={text("graceUntil")}
            hint={text(manual ? "renewBeforeGrace" : sub?.status === "expired" ? "expiredGrace" : "graceHint")} value={grace}
            min={grace === sub?.graceDate ? undefined : min} onChange={e => setGrace(e.target.value)} />
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="termsNote">{text("internalNote")}</Label>
            <Textarea id="termsNote" value={note} maxLength={2000} dir="auto" onChange={e => setNote(e.target.value)} />
          </div>
        </>}
      </fieldset>
      <dl>
        <Pair label={text("existing")}>{sub ? name(existing) + " · " + text(sub.status === "suspended" ? "paused" : sub.status) : text("noSubscription")}</Pair>
        {sub && <>
          <Pair label={text("rate")}>{sub.billingInterval && sub.currency === "ILS" && sub.rate != null
            ? amount(sub.rate) + " · " + text(sub.billingInterval) : text("unconfirmedPrice")}</Pair>
          <Pair label={text("validTo")}>{manual && !retiredWindow ? text("noConfirmedEnd") : time(sub.access.endsAt)}</Pair>
          <Pair label={text("billingStatus")}>{text(sub.billingStatus === "overdue" ? "late" : sub.billingStatus)}</Pair>
          {sub.graceDate && <Pair label={text("graceUntil")}>{day(sub.graceDate)}</Pair>}
        </>}
        {!needsRenewal && <Pair label={text("effective")}>{operation === "renew" && dates.early
          ? time(sub?.currentPeriodEndsAt) : text("startsNow") + " · " + day(today)}</Pair>}
      </dl>
      {!needsRenewal && <dl className="rounded-lg bg-muted/60 px-3 py-2">
        {choosing && <>
          <Pair label={text("proposed")}>{plan ? name(plan) + " · " + amount(rate) + " / " + text(interval) : text("choosePlan")}</Pair>
          {operation === "renew" && <Pair label={text("nextTerm")}>{day(dates.start)} – {day(dates.end)}</Pair>}
          {plan && <Pair label={text("onlineMenu")}>{text(tenant.isPractice ? "menuOff" : plan.capabilities.onlineMenu ? "available" : "unavailable")}</Pair>}
        </>}
        {operation === "extend" && <Pair label={text("endsAtMidnight")}>{day(until)}</Pair>}
        {operation === "edit" && <>
          <Pair label={text("proposed")}>{text(billing === "overdue" ? "late" : billing)}</Pair>
          <Pair label={text("graceUntil")}>{grace ? day(grace) : text("noGrace")}</Pair>
        </>}
        {!choosing && operation !== "extend" && operation !== "edit" && <Pair label={text("proposed")}>
          {text(operation === "resume" ? "resumeTerms" : operation === "cancel" ? "cancelled" : "paused")}
        </Pair>}
      </dl>}
      {retiredWindow && operation === "renew" && <p className="text-sm font-medium">{text("retiredRenewal")}</p>}
      {manual && !retiredWindow && (operation === "extend" || operation === "renew") &&
        <p className="text-sm font-medium">{text("manualDeadline")}</p>}
      {operation === "renew" && sub?.collectionStatus && sub.collectionStatus !== "ok" &&
        <p className="text-sm font-medium">{text("unpaidReminder")}</p>}
      {earlyChange && <p className="text-sm font-medium text-destructive">{text("renewEarly")}</p>}
      {operation === "change-plan" && unchanged && <p className="text-sm">{text("sameTerms")}</p>}
      {incorrectGrace && <p className="text-sm text-destructive">{text("noReductions")}</p>}
      {operation === "edit" && sub?.graceDate && !grace && <p className="text-sm text-destructive">{text("graceRemove")}</p>}
    </section>
    <div className="min-w-0 space-y-4">
      {choosing && plan && <Usage tenant={tenant} plan={plan} />}
      <div className="space-y-4 surface-panel p-4 sm:p-6">
        {choosing && plan && menuAvailable && !plan.capabilities.onlineMenu &&
          <p role="status" className="text-sm font-medium text-destructive">{text("turnOffMenu")}</p>}
        {needsRenewal && <div role="alert" className="space-y-4 text-sm font-medium">
          <p>{text(retiredWindow ? "retiredRenewal" : "manualStop")}</p>
          <Button type="button" disabled={blocked} onClick={renew}>{text("renew")}</Button>
        </div>}
        <Field id="termsReason" label={text("manualConfirm")} maxLength={500} required value={reason}
          disabled={blocked || needsRenewal} onChange={e => setReason(e.target.value)} />
        <SaveError error={save.error} labels={{ pauseReview: "pauseReview", servicePeriod: "renewBeforeBilling", expectedPeriodStart: "renewalChanged", status: "changed", currentPeriodEndsAt: "noReductions", graceEndsAt: "noReductions" }}
          reload={stale ? async () => { await client.invalidateQueries({ queryKey: ["admin"] }); close(false); } : undefined} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" data-testid="confirm-terms" variant={destructive ? "destructive" : "default"}
            disabled={!valid}>{save.interrupted ? t("common.retry") : text("confirmAction")}</Button>
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => close(false)}>{t("common.cancel")}</Button>
        </div>
      </div>
    </div>
  </form>;
}
