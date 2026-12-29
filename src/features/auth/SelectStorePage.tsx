import { useEffect, useRef, useState } from "react";
import { Check, LogOut } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { catalogName } from "@/utils/catalog";
import { AccessLayout } from "./AccessLayout";

export default function SelectStorePage() {
  const { tenant, stores, selectedStore, selectStore, logout, refreshSession } = useAuth();
  const { status, retry } = useNetworkStatus();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const tried = useRef(false);
  const target = /^\/(?!\/|admin|login|select-store)/.test(state?.destination) ? state.destination : "/pos";
  const pick = async (id: string) => {
    if (pending) return;
    setPending(id);
    setError("");
    try {
      if (id !== selectedStore?.id) {
        if (status === "offline") await retry();
        await selectStore(id);
      }
      navigate(target, { replace: true });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setError([t("auth.counted"), t("pos.storageFailed")].includes(message) ? message : t("auth.switchFailure"));
    } finally {
      setPending(undefined);
    }
  };
  useEffect(() => {
    if (tried.current || stores.length !== 1) return;
    tried.current = true;
    void pick(stores[0].id);
  });
  if (!tenant) return null;

  return <AccessLayout>
    <h1 className="break-words text-2xl font-bold"><bdi>{catalogName(tenant, locale)}</bdi></h1>
    <h2 className="mb-4 mt-1 text-muted-foreground">{t("branch.choose")}</h2>
    {error && <p role="alert" className="mb-4 font-medium text-destructive">{error}</p>}
    {!stores.length ? <div className="grid gap-4">
      <p role="alert">{t("login.noBranch")}</p>
      <Button variant="outline" onClick={() => void refreshSession().catch(() => undefined)}>{t("common.retry")}</Button>
    </div> : <div className="grid gap-2">
      {stores.map(branch => {
        const active = branch.id === selectedStore?.id;
        return <button key={branch.id} type="button" className="flex min-h-16 w-full items-center gap-4 rounded-2xl bg-muted p-4 text-start hover:bg-primary-soft aria-current:bg-primary-soft aria-current:ring-2 aria-current:ring-primary"
          onClick={() => pick(branch.id)} disabled={!!pending} aria-current={active ? "true" : undefined}>
          <span className="min-w-0 flex-1 break-words">
            <span className="block text-lg font-semibold"><bdi>{catalogName(branch, locale)}</bdi></span>
            {branch.address && <span className="block text-sm text-muted-foreground"><bdi>{branch.address}</bdi></span>}
          </span>
          {pending === branch.id ? <span role="status">{t("common.loading")}</span>
            : active ? <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
              <Check aria-hidden className="size-5" />{t("login.current")}
            </span> : <span className="text-sm font-semibold text-primary">{locale === "ar" ? "اختيار" : "Select"}</span>}
        </button>;
      })}
    </div>}
    <Button className="mt-4" variant="ghost" disabled={!!pending} onClick={() => void logout()}><LogOut className="rtl:rotate-180" />{t("nav.logout")}</Button>
  </AccessLayout>;
}
