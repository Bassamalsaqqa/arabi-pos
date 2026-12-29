import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { CalendarPlus, CirclePause, CirclePlay, CircleX, FilePlus2, Pencil, Repeat2 } from "lucide-react";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import type { PlanDefinition, Subscription, Tenant } from "@/types";
import type { TermsAction } from "@/types/platform";
import { currentTerms, invoiceAllowed, subscriptionPaused } from "@/utils/billing";
import { subscriptionQuery } from "../queries";
import { usePlatform } from "../usePlatform";
import { Pair } from "./Fields";
import { TermsForm } from "./TermsForm";
import { Usage } from "./Usage";

const icons = {
  renew: Repeat2, "change-plan": Pencil, extend: CalendarPlus, edit: Pencil, pause: CirclePause, resume: CirclePlay, cancel: CircleX,
};
function choices(sub: Subscription | null): TermsAction[] {
  if (!sub || sub.status === "cancelled" || sub.cancelledAt) return ["renew"];
  if (subscriptionPaused(sub)) return ["resume", "cancel"];
  return ["renew", "extend", "change-plan", "edit", "pause", "cancel"];
}

export function SubscriptionPanel({ tenant, plans }: { tenant: Tenant; plans: PlanDefinition[] }) {
  const { text, name, time, amount } = usePlatform();
  const current = useQuery(subscriptionQuery(tenant.id));
  const [draft, setDraft] = useState<{ operation: TermsAction; sub: Subscription | null; plans: PlanDefinition[] }>();
  const [saved, setSaved] = useState(false);
  if (draft) return <TermsForm key={draft.operation} tenant={tenant} {...draft}
    renew={() => setDraft({ ...draft, operation: "renew" })}
    close={success => { setDraft(undefined); setSaved(success); }} />;
  if (!current.isSuccess) return <QueryState query={current} />;
  const sub = current.data;
  const plan = plans.find(p => p.id === sub?.planId);
  const confirmed = currentTerms(tenant, sub, plan);
  const assigned = plans.find(p => p.code === tenant.plan);
  const menu = assigned?.active && assigned.capabilities.onlineMenu && sub?.access.mode !== "restricted";
  const billable = invoiceAllowed(tenant, sub, plan);
  return <div className="platform-split">
    <section className="min-w-0 space-y-4 surface-panel p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{text("subscription")}</h2>
        {sub && <span className={sub.access.mode === "restricted" ? "font-semibold text-destructive" : "font-semibold text-primary"}>
          {text(sub.access.mode)}
        </span>}
      </div>
      {tenant.isPractice && <p className="text-sm">{text("practiceTerms")}</p>}
      {saved && <p role="status" className="text-sm font-medium text-primary">{text("termsSaved")}</p>}
      {!confirmed && <p className="text-sm font-medium">{text(sub ? "reviewTerms" : "noSubscription")}</p>}
      {sub && confirmed && !subscriptionPaused(sub) && !sub.billableFrom && !!sub.rate && ["active", "past_due"].includes(sub.status) &&
        <p className="text-sm font-medium">{text("renewBeforeBilling")}</p>}
      {sub && <>
        <dl>
          <Pair label={text("termsStatus")}>{text(sub.status === "suspended" ? "paused" : sub.status)}</Pair>
          <Pair label={text("plan")}>{name(plan)} {plan && !plan.active && text("planRetired")}</Pair>
          <Pair label={text("rate")}>{confirmed && sub.billingInterval ? amount(sub.rate) + " · " + text(sub.billingInterval) : text("unconfirmedPrice")}</Pair>
          <Pair label={text("validTo")}>{sub.access.mode === "review" && !sub.access.endsAt ? text("noConfirmedEnd") : time(sub.access.endsAt)}</Pair>
          <Pair label={text("billingStatus")}>{text(sub.billingStatus === "overdue" ? "late" : sub.billingStatus)}</Pair>
          {sub.graceDate && <Pair label={text("graceUntil")}>{time(sub.access.graceEndsAt)}</Pair>}
          <Pair label={text("onlineMenu")}>{tenant.isPractice ? text("menuOff") : assigned ? text(menu ? "available" : "unavailable") : "—"}</Pair>
          {sub.manualNote && <Pair label={text("internalNote")}>{sub.manualNote}</Pair>}
        </dl>
        {sub.access.reason && (confirmed || sub.access.reason !== "legacy_terms") &&
          <p className="text-sm font-medium">{text(sub.access.reason)}</p>}
      </>}
      {tenant.status === "suspended" ?
        <Link className="flex min-h-11 items-center text-sm font-medium text-primary underline" to={`?tenant=${tenant.id}&tab=access`}>{text("lockedTerms")}</Link> :
        <div data-testid="subscription-actions" className="flex flex-wrap gap-2 border-t pt-4">
          {choices(sub).map((action, index) => {
            const Icon = icons[action];
            return <Button key={action} data-testid={"action-" + action} disabled={current.isFetching}
              variant={index === 0 ? "default" : "outline"} className={action === "cancel" ? "text-destructive" : ""}
              onClick={() => setDraft({ operation: action, sub, plans })}>
              <Icon />{text(action === "renew" && (!sub || sub.status === "trialing") ? "activate" : action)}
            </Button>;
          })}
          {!!billable && <Button asChild variant="outline"><Link to={`/admin/invoices?new=1&tenant=${tenant.id}`}>
            <FilePlus2 />{text("newInvoice")}
          </Link></Button>}
        </div>}
    </section>
    <Usage tenant={tenant} plan={plan} />
  </div>;
}
