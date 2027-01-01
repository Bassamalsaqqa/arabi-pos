import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Check, CheckCircle2, Copy, ExternalLink } from "lucide-react";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { runtimeConfig } from "@/config/env";
import type { Tenant } from "@/types";
import type { CompanySetup } from "@/types/platform";
import { subscriptionQuery } from "../queries";
import { usePlatform } from "../usePlatform";
import { Back, Pair } from "./Fields";
import { PracticeBadge, RetirementChecklist } from "./Practice";

export function OwnerLogin({ tenant, username }: { tenant: Tenant; username: string }) {
  const { text, time } = usePlatform();
  // Only the public default username may be prefilled. No credentials in the invitation.
  const defaultOwner = username === "owner";
  const url = "/login?setup=" + encodeURIComponent(tenant.companyCode ?? "") + (defaultOwner ? "&owner=1" : "");
  const link = new URL(url, location.origin).href;
  const subscription = useQuery(subscriptionQuery(tenant.id));
  const sub = subscription.data;
  const grace = sub?.access.mode === "grace";
  const end = grace ? sub.access.graceEndsAt : sub?.access.endsAt;
  const endLabel = text(grace ? "graceUntil" : sub?.status === "trialing" ? "trialEnd" : "validTo");
  const deadline = end && [endLabel, time(end), text("hebron")].join(" · ");
  const invitation = [text(tenant.isPractice ? "practiceInvite" : "realInvite"), link, deadline, !defaultOwner && text("customInvite"), text("inviteHelp")].filter(Boolean).join("\n");
  const [copy, setCopy] = useState<{ value: string; status: "done" | "manual" }>();
  const status = copy?.value === invitation && copy.status;
  if (subscription.isFetching || !subscription.isSuccess || !subscription.isFetchedAfterMount) return <QueryState query={subscription} />;
  return <div className="grid gap-3">
    {end && <p className="text-sm font-medium" data-testid="trial-deadline">
      {endLabel} · <time className="inline-block" dateTime={end}><bdi>{time(end)}</bdi></time> · <span className="whitespace-nowrap">{text("hebron")}</span>
    </p>}
    {!sub || sub.access.mode === "restricted" || ((grace || sub.status === "trialing") && !end)
      ? <p role="status">{text(sub?.access.reason ?? "checkTrading")}</p> : <>
        <p className="text-sm">{text("shareSeparately")}</p>
        <Button data-testid="copy-invite" size="lg" onClick={async () => {
          try {
            await navigator.clipboard.writeText(invitation);
            setCopy({ value: invitation, status: "done" });
          } catch { setCopy({ value: invitation, status: "manual" }); }
        }}>
          {status === "done" ? <Check /> : <Copy />}
          <span aria-live="polite">{text(status === "done" ? "inviteCopied" : "copyInvite")}</span>
        </Button>
        {status === "manual" && <Textarea readOnly rows={7} aria-label={text("copyInvite")} value={invitation} onFocus={e => e.currentTarget.select()} />}
        <Button asChild variant="outline">
          <Link to={url} data-testid="owner-link" target={runtimeConfig.apiMode === "remote" ? "_blank" : undefined} rel="noopener noreferrer">
            {text(tenant.isPractice ? "practiceSignIn" : "firstProduct")}<ExternalLink />
          </Link>
        </Button>
      </>}
  </div>;
}

export function Handoff({ result: { tenant, owner }, source }: { result: CompanySetup; source?: Tenant }) {
  const { t, name, text } = usePlatform();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <div className="mx-auto max-w-lg space-y-4">
    <Back />
    <section className="space-y-4 surface-panel p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <CheckCircle2 aria-hidden className="size-7 shrink-0 text-primary" />
        <h1 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">{text("ready")}</h1>
        {tenant.isPractice && <PracticeBadge />}
      </div>
      <dl className="platform-review">
        <Pair label={text("shopName")}>{name(tenant)}</Pair>
        <Pair label={t("login.companyCode")}>{tenant.companyCode}</Pair>
        <Pair label={t("login.username")}>{owner.username}</Pair>
      </dl>
      <OwnerLogin tenant={tenant} username={owner.username} />
    </section>
    {source && <RetirementChecklist source={source} />}
    <Button asChild variant="link" className="w-full underline">
      <Link to={"/admin/tenants?tenant=" + tenant.id}>{text("companyRecord")}</Link>
    </Button>
  </div>;
}
