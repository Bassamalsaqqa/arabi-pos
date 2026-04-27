import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

export function SessionRequired() {
  const { t } = useI18n();

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="card-elevated max-w-md w-full p-8 text-center">
        <div className="h-14 w-14 rounded-2xl bg-accent-soft text-accent mx-auto flex items-center justify-center mb-4">
          <Wallet className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-bold mb-1">{t("pos.sessionRequired")}</h2>
        <p className="text-sm text-muted-foreground mb-5">{t("dashboard.startSession")}</p>
        <div className="flex gap-2 justify-center">
          <Button asChild variant="outline"><Link to="/">{t("nav.dashboard")}</Link></Button>
          <Button asChild className="bg-gradient-primary"><Link to="/cash-sessions">{t("pos.openSessionNow")}</Link></Button>
        </div>
      </div>
    </div>
  );
}
