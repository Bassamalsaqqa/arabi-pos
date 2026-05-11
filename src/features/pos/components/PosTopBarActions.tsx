import { Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTopBarActions } from "@/app/TopBarSlot";
import { useI18n } from "@/i18n/I18nProvider";

interface Props {
  todaySales: string;
  sessionSales: string;
  sessionStatus: string;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

export function PosTopBarActions({
  todaySales,
  sessionSales,
  sessionStatus,
  isFullscreen,
  onToggleFullscreen,
}: Props) {
  const { t } = useI18n();

  useTopBarActions(
    <div className="flex items-center gap-3 sm:gap-4 text-sm flex-wrap min-w-0">
      <div className="hidden sm:flex items-center gap-2 min-w-0">
        <span className="text-muted-foreground text-[11px] uppercase tracking-wide">{t("pos.todayShort")}</span>
        <span className="font-semibold num truncate">{todaySales}</span>
      </div>
      <div className="hidden md:flex items-center gap-2 ps-3 border-s border-border min-w-0">
        <span className="text-muted-foreground text-[11px] uppercase tracking-wide">{t("pos.session")}</span>
        <span className="font-semibold num truncate">{sessionSales}</span>
      </div>
      <div
        className="inline-flex items-center gap-2 rounded-full bg-[hsl(var(--success-soft))] ring-1 ring-[hsl(var(--success)/0.35)] px-2.5 py-0.5 text-xs"
        title={sessionStatus}
      >
        <span className="h-2 w-2 rounded-full bg-[hsl(var(--success))] animate-pulse" />
        <span className="hidden lg:inline text-[hsl(var(--success))] font-medium truncate max-w-[200px]">
          {sessionStatus}
        </span>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={onToggleFullscreen}
        className="gap-1.5 h-8"
        title={isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}
      >
        {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        <span className="hidden xl:inline">{isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}</span>
      </Button>
    </div>,
    [todaySales, sessionSales, sessionStatus, isFullscreen, onToggleFullscreen, t],
  );

  return null;
}
