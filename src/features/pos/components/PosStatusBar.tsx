import { Link } from "react-router-dom";
import { ArrowLeft, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { useSidebarVisibility } from "@/app/SidebarVisibility";

interface PosStatusBarProps {
  todaySales: string;
  sessionSales: string;
  sessionStatus: string;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

export function PosStatusBar({ todaySales, sessionSales, sessionStatus, isFullscreen, onToggleFullscreen }: PosStatusBarProps) {
  const { t } = useI18n();
  const { visible: sidebarVisible, toggle: toggleSidebar } = useSidebarVisibility();

  return (
    <header className="px-4 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between bg-card border-b shrink-0 gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          title={sidebarVisible ? t("sidebar.hide") : t("sidebar.show")}
          aria-label={sidebarVisible ? t("sidebar.hide") : t("sidebar.show")}
          className="hidden lg:inline-flex shrink-0"
        >
          {sidebarVisible ? (
            <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
          ) : (
            <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
          )}
        </Button>
        <Button variant="ghost" size="sm" asChild className="gap-2 shrink-0">
          <Link to="/"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t("nav.dashboard")}</Link>
        </Button>
        {/* Shortcut hints — UI hint chips only (handlers wired separately if/when implemented). */}
        <div className="hidden xl:flex items-center gap-1.5 ms-2 text-[10px] text-muted-foreground/80">
          <ShortcutChip label={t("pos.shortcut.search")} />
          <ShortcutChip label={t("pos.shortcut.checkout")} />
          <ShortcutChip label={t("pos.shortcut.hold")} />
        </div>
      </div>
      <div className="flex items-center gap-3 sm:gap-5 text-sm flex-wrap">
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

function ShortcutChip({ label }: { label: string }) {
  return (
    <kbd className="px-1.5 py-0.5 rounded border bg-muted/60 font-mono font-medium tracking-tight">
      {label}
    </kbd>
  );
}
