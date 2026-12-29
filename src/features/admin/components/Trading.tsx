import type { Subscription, Tenant } from "@/types";
import { usePlatform } from "../usePlatform";

export function Trading({ tenant, sub }: { tenant: Tenant; sub?: Subscription }) {
  const { text, time } = usePlatform();
  const access = sub?.access;
  const locked = tenant.status === "suspended";
  const stopped = locked || access?.mode === "restricted";
  const reason = locked ? "account_locked" : access?.reason;
  const grace = access?.mode === "grace";
  const end = grace ? access.graceEndsAt : access?.endsAt;
  return <>
    <span className={stopped ? "platform-state platform-stop" : access?.mode === "full" ? "platform-state platform-good" : "platform-state"}>
      {text(stopped ? "restricted" : access ? "trading" : "checkTrading")}
      {reason && <> · <span>{text(reason)}</span></>}
    </span>
    {end ? <span className="text-muted-foreground">
      {text(grace ? "graceUntil" : sub?.status === "trialing" ? "trialEnd" : "validTo")}{" "}
      <time className="inline-block" dateTime={end}><bdi>{time(end)}</bdi></time> · <span className="whitespace-nowrap">{text("hebron")}</span>
    </span> : access?.mode === "review" && <span>{text("noConfirmedEnd")}</span>}
  </>;
}
