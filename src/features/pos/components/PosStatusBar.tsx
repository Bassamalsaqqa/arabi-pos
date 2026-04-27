import { Link } from "react-router-dom";
import { ArrowLeft, Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

interface PosStatusBarProps {
  todaySales: string;
  sessionSales: string;
  sessionStatus: string;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

export function PosStatusBar({ todaySales, sessionSales, sessionStatus, isFullscreen, onToggleFullscreen }: PosStatusBarProps) {
  const { t } = useI18n();

  return (
    <header className="h-14 px-4 flex items-center justify-between bg-card border-b shrink-0 gap-3">
      <Button variant="ghost" size="sm" asChild className="gap-2">
        <Link to="/"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t("nav.dashboard")}</Link>
      </Button>
      <div className="flex items-center gap-3 sm:gap-5 text-sm">
        <div className="hidden sm:flex items-center gap-2">
          <span className="text-muted-foreground">{t("pos.todayShort")}:</span>
          <span className="font-semibold num">{todaySales}</span>
        </div>
        <div className="hidden md:flex items-center gap-2">
          <span className="text-muted-foreground">{t("pos.session")}:</span>
          <span className="font-semibold num">{sessionSales}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          <span className="hidden sm:inline text-xs text-muted-foreground">{sessionStatus}</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onToggleFullscreen}
          className="gap-1.5"
          title={isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          <span className="hidden lg:inline">{isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}</span>
        </Button>
      </div>
    </header>
  );
}
