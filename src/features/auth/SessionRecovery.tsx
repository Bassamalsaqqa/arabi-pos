import { useState } from "react";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

export function SessionRecovery() {
  const { t } = useI18n();
  const { refreshSession, logout } = useAuth();
  const { retry } = useNetworkStatus();
  const [checking, setChecking] = useState(false);
  const restore = async () => {
    setChecking(true);
    try {
      await retry();
      await refreshSession();
    } catch {
      // The failed session remains recoverable from this screen.
    } finally {
      setChecking(false);
    }
  };
  return <main className="grid min-h-dvh place-content-center gap-4 p-4 sm:gap-6 sm:p-6 lg:p-8 text-center">
    <p className="max-w-md text-lg font-semibold" role="alert">{t("login.checkSession")}</p>
    <div className="flex flex-wrap justify-center gap-2">
      <Button onClick={restore} disabled={checking}>{t(checking ? "common.loading" : "common.retry")}</Button>
      <Button onClick={() => void logout()} disabled={checking} variant="outline">{t("nav.logout")}</Button>
    </div>
  </main>;
}
