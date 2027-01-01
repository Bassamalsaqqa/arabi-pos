import { Maximize2, Minimize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTopBarActions } from "@/app/TopBarSlot";
import { useI18n } from "@/i18n/I18nProvider";
import { useFullscreen } from "@/hooks/useFullscreen";

export function PosTopBarActions({ open }: { open: boolean }) {
  const { t } = useI18n();
  const { isFullscreen, toggle } = useFullscreen();
  useTopBarActions(
    <div className="hidden min-w-0 items-center gap-3 lg:flex">
      {open && <span className="hidden min-w-0 items-center gap-2 text-sm min-[1184px]:flex">
        <span className="size-2 shrink-0 rounded-full bg-success" />
        <span className="truncate">{t("pos.shared")}</span>
      </span>}
      <Button variant="ghost" size="icon" className="size-11 shrink-0" onClick={toggle}
        aria-label={isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}>
        {isFullscreen ? <Minimize2 /> : <Maximize2 />}
      </Button>
    </div>,
    [open, isFullscreen, toggle, t],
  );
  return null;
}
