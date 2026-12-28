import { useState } from "react";
import { CalendarClock, PauseCircle, RefreshCw } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { Button } from "./ui/button";

export function AccessNotice() {
  const { access, restricted, refreshSession, user } = useAuth();
  const { locale, t } = useI18n();
  const { store } = useStore();
  const [loading, setLoading] = useState(false);
  if (!access || access.mode === "full" || (access.mode === "review" && user?.role !== "owner")) return null;

  const grace = access.mode === "grace";
  const review = access.mode === "review";
  const label = restricted ? "access.paused" : review ? "access.review" : grace ? "access.grace"
    : access.reason === "trial_ending" ? "access.trial" : access.reason === "due" ? "access.due" : "access.renewal";
  const date = grace ? access.graceEndsAt : access.endsAt;
  const Icon = restricted ? PauseCircle : CalendarClock;
  return (
    <div role="status" data-testid="access-notice"
      className="flex min-h-11 shrink-0 items-center justify-center gap-2 border-b bg-amber-50 px-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-50">
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="py-1 font-medium">{t(label)}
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
