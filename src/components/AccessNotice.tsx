import { useState } from "react";
import { CalendarClock, PauseCircle, RefreshCw } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { Button } from "./ui/button";

export function AccessNotice() {
  const { access, restricted, refreshSession, tenant, user } = useAuth();
  const { locale, t } = useI18n();
  const { store } = useStore();
  const [loading, setLoading] = useState(false);
  const practice = tenant?.isPractice === true && <strong data-testid="practice-badge"
    className="shrink-0 bg-[hsl(var(--arabi-honey))] px-2 text-center text-sm font-bold text-warning">{t("access.practice")}</strong>;
  // Only the owner manages the subscription. A trading stop affects every operator.
  if (!access || access.mode === "full" || (!restricted && user?.role !== "owner")) return practice;

  const grace = access.mode === "grace";
  const review = access.mode === "review";
  const label = restricted ? "access.paused" : review ? "access.review" : grace ? "access.grace"
    : access.reason === "trial_ending" ? "access.trial" : access.reason === "due" ? "access.due" : "access.renewal";
  const date = grace ? access.graceEndsAt : access.endsAt;
  const Icon = restricted ? PauseCircle : CalendarClock;
  const urgent = restricted || grace || access.reason === "due";
  return (
    <div role="status" data-testid="access-notice"
      className={`flex min-h-11 shrink-0 items-center justify-center gap-2 border-b px-3 text-sm ${urgent ? "bg-warning-foreground text-warning" : "bg-card text-foreground"}`}>
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="py-1 font-medium">{practice} {t(label)}
        {!restricted && !review && date && store && <> · <time dateTime={date}><bdi>{formatDateTime(date, locale, store.settings?.localization.timezone)}</bdi></time></>}
      </span>
      <Button size="icon" variant="ghost" disabled={loading} title={t("access.check")} aria-label={t("access.check")}
        className="size-11 shrink-0" onClick={async () => {
          setLoading(true);
          await refreshSession().catch(() => undefined);
          setLoading(false);
        }}>
        <RefreshCw className={loading ? "animate-spin motion-reduce:animate-none" : ""} />
      </Button>
    </div>
  );
}
