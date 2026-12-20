import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/services/api";
import type { PlanDefinition, Tenant } from "@/types";
import { storeDay } from "@/utils/storeTime";
import { readMoney, toWesternDigits } from "@/utils/numbers";
import { plansQuery, useAdminWrite } from "../queries";
import { failedField, usePlatform } from "../usePlatform";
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

export function PlanEditor({ plan, affected, close }: {
  plan: PlanDefinition; affected: Tenant[]; close: (success: boolean) => void;
}) {
  const { text, name, t, amount, day } = usePlatform();
  const client = useQueryClient();
  const [initial] = useState(() => editPlan(plan));
  const [form, update] = useState(initial);
  const [reason, setReason] = useState("");
  const [retirementConfirmed, setRetirementConfirmed] = useState(false);
  const retiringAssignedPlan = plan.active && !form.active && affected.length > 0;
  const heading = useRef<HTMLHeadingElement>(null);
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
  }), () => close(true));
  const stale = failedField(save.error) === "revision";
  const locked = save.isPending || stale || save.interrupted;
  const changed = (Object.keys(form) as (keyof typeof form)[]).some(key => form[key] !== initial[key]);
  const valid = changed && !!form.name.trim() && !!form.nameAr.trim() && monthlyPrice != null && yearlyPrice != null
    && validCount(form.maxUsers, 1e6) && validCount(form.maxBranches, 1e6) && validCount(form.sortOrder, 1e6, 0)
    && (!form.maxProducts || validCount(form.maxProducts, 1e9))
    && [features, featuresAr].every(rows => rows.length <= 40 && rows.every(line => line.length <= 120));
  const ready = valid && !!reason.trim() && !save.isPending && !stale
    && (!retiringAssignedPlan || retirementConfirmed || save.interrupted);
  const limits = [
    ["maxBranches", text("branches")], ["maxUsers", text("activeUsers")], ["maxProducts", t("products.title")],
  ] as const;
  return <form className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(18rem,1fr)]"
    onSubmit={e => { e.preventDefault(); if (ready) save.mutate(); }}>
    <fieldset className="min-w-0 divide-y rounded-xl border bg-card" disabled={locked}>
      <div className="space-y-4 p-4 sm:p-5">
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
              onChange={e => {
                if (key === "active") setRetirementConfirmed(false);
                update({ ...form, [key]: e.target.checked });
              }} />
            {text(key === "menu" ? "onlineMenu" : "planActive")}
          </label>)}
        </div>
      </div>
      <div className="space-y-3 p-4 sm:p-5">
        <h3 className="font-semibold">{text("advice")}</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          {limits.map(([key, label]) => <Field key={key} id={key} inputMode="numeric" dir="ltr" label={label} value={form[key]}
            required={key !== "maxProducts"} hint={key === "maxProducts" ? text("leaveUnlimited") : undefined}
            onChange={e => update({ ...form, [key]: toWesternDigits(e.target.value) })} />)}
        </div>
      </div>
      <details className="px-4 sm:px-5">
        <summary className="cursor-pointer py-4 font-medium">{text("planDetails")}</summary>
        <div className="grid gap-4 pb-5 sm:grid-cols-2">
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
    <section data-testid="review-plan" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{text("beforeAfter")}</h2>
      <dl>
        <Pair label={text("effective")}>{day(storeDay())}</Pair>
        <Pair label={text("monthlyPrice")}><bdi dir="ltr">{amount(plan.monthlyPrice)} → {amount(monthlyPrice)}</bdi></Pair>
        <Pair label={text("yearlyPrice")}><bdi dir="ltr">{amount(plan.yearlyPrice)} → {amount(yearlyPrice)}</bdi></Pair>
        <Pair label={text("onlineMenu")}>{text(form.active && form.menu ? "available" : "unavailable")}</Pair>
      </dl>
      <p className="text-sm text-muted-foreground">{text("planImpact")}</p>
      <div className="space-y-1 border-y py-3 text-sm">
        <Link to={"/admin/subscriptions?plan=" + plan.id} className="font-semibold text-primary underline underline-offset-4">
          {text("affected")} · {affected.length}
        </Link>
        {affected.slice(0, 4).map(c => <div className="flex flex-wrap justify-between gap-x-3" key={c.id}>
          <bdi>{name(c)}</bdi><bdi className="text-muted-foreground" dir="ltr">{c.companyCode}</bdi>
        </div>)}
      </div>
      {plan.active && plan.capabilities.onlineMenu && (!form.active || !form.menu) &&
        <p className="text-sm font-medium text-destructive">{text("turnOffMenu")}</p>}
      {!form.active && <p className="text-sm">{text("planDisable")}</p>}
      {retiringAssignedPlan && <div className="space-y-2 rounded-lg border border-destructive p-3 text-sm font-medium">
        <p role="alert" id="retirementImpact" className="text-destructive">{text("retirementImpact")}</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <input type="checkbox" required disabled={locked} aria-describedby="retirementImpact"
            className="size-5 shrink-0 accent-destructive" checked={retirementConfirmed}
            onChange={e => setRetirementConfirmed(e.target.checked)} />
          {text("confirmRetirement")}
        </label>
      </div>}
      <Field label={text("manualConfirm")} id="planReason" value={reason} required maxLength={500} disabled={locked}
        onChange={e => setReason(e.target.value)} />
      {changed && !valid && <p role="alert" className="text-sm text-destructive">{text("invalid")}</p>}
      <SaveError error={save.error} reload={stale ? async () => {
        await client.invalidateQueries({ queryKey: plansQuery.queryKey });
        close(false);
      } : undefined} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" data-testid="save-plan" disabled={!ready} variant={retiringAssignedPlan ? "destructive" : "default"}>
          {t(save.interrupted ? "common.retry" : "common.save")}
        </Button>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={() => close(false)}>{t("common.cancel")}</Button>
      </div>
    </section>
  </form>;
}
