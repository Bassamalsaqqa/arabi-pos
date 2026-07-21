import { CloudOff, RefreshCw } from "lucide-react";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

export function NetworkStatusBanner() {
  const { status, retry } = useNetworkStatus();
  const { t } = useI18n();
  if (status !== "offline") return null;

  return (
    <div className="flex min-h-10 items-center justify-center gap-2 bg-destructive px-3 py-2 text-sm font-medium text-destructive-foreground" role="alert">
      <CloudOff className="h-4 w-4 shrink-0" />
      <span>{t("network.offline")}</span>
      <Button size="sm" variant="ghost" className="h-7 text-destructive-foreground hover:bg-white/15 hover:text-white" onClick={() => void retry()}>
        <RefreshCw className="h-3.5 w-3.5 me-1" />{t("network.retry")}
      </Button>
    </div>
  );
}
