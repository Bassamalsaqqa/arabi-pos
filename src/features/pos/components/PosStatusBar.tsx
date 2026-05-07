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
    <header className="px-4 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between pos-status-strip shrink-0 gap-2">
      <div className="flex items-center gap-2 min-w-0 text-white/85">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          title={sidebarVisible ? t("sidebar.hide") : t("sidebar.show")}
          aria-label={sidebarVisible ? t("sidebar.hide") : t("sidebar.show")}
          className="hidden lg:inline-flex shrink-0 text-white/85 hover:bg-white/10 hover:text-white"
        >
          {sidebarVisible ? (
            <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
          ) : (
            <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
          )}
        </Button>
        <Button variant="ghost" size="sm" asChild className="gap-2 shrink-0 text-white/85 hover:bg-white/10 hover:text-white">
          <Link to="/"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t("nav.dashboard")}</Link>
        </Button>
        <div className="hidden xl:flex items-center gap-1.5 ms-2 text-[10px] text-white/50">
          <ShortcutChip label={t("pos.shortcut.search")} />
          <ShortcutChip label={t("pos.shortcut.checkout")} />
          <ShortcutChip label={t("pos.shortcut.hold")} />
        </div>
      </div>
      <div className="flex items-center gap-3 sm:gap-4 text-sm flex-wrap">
        <div className="hidden sm:flex items-center gap-2">
          <span className="text-white/60 text-xs uppercase tracking-wide">{t("pos.todayShort")}</span>
          <span className="font-semibold num text-white">{todaySales}</span>
        </div>
        <div className="hidden md:flex items-center gap-2 ps-3 border-s border-white/10">
          <span className="text-white/60 text-xs uppercase tracking-wide">{t("pos.session")}</span>
          <span className="font-semibold num text-white">{sessionSales}</span>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full bg-success/15 ring-1 ring-success/40 px-2.5 py-1 text-xs">
          <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
          <span className="hidden sm:inline text-success-foreground/90 font-medium">{sessionStatus}</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onToggleFullscreen}
          className="gap-1.5 bg-white/5 border-white/15 text-white/90 hover:bg-white/10 hover:text-white"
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
    <kbd className="px-1.5 py-0.5 rounded border border-white/15 bg-white/5 font-mono font-medium tracking-tight text-white/70">
      {label}
    </kbd>
  );
}
