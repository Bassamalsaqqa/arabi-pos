import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Store as StoreIcon, MapPin, ChevronRight, LogOut } from "lucide-react";
import type { Store, Tenant } from "@/types";
import type { TranslationKey } from "@/i18n/dictionaries";

function branchTypeKey(b?: Store["branchType"]): TranslationKey {
  switch (b) {
    case "main": return "branch.main";
    case "market": return "branch.market";
    case "cafe": return "branch.cafe";
    case "warehouse": return "branch.warehouse";
    default: return "branch.other";
  }
}

function TenantChips({ tenant, t }: { tenant: Tenant; t: (k: TranslationKey) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant="secondary">{t(`tenant.plan.${tenant.plan}` as TranslationKey)}</Badge>
      <Badge variant={tenant.status === "active" ? "default" : tenant.status === "suspended" ? "destructive" : "secondary"}>
        {t(`tenant.status.${tenant.status}` as TranslationKey)}
      </Badge>
      {tenant.billingMode === "manual" && <Badge variant="outline">{t("tenant.billing.manual")}</Badge>}
    </div>
  );
}

export default function SelectStorePage() {
  const { user, tenant, stores, selectedStore, selectStore, logout, loading } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();

  // Auto-select if exactly one branch
  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate("/login", { replace: true });
      return;
    }
    if (stores.length === 1 && !selectedStore) {
      selectStore(stores[0].id).then(() => navigate("/pos", { replace: true }));
    } else if (selectedStore) {
      navigate("/pos", { replace: true });
    }
  }, [user, stores, selectedStore, loading, selectStore, navigate]);

  if (loading || !user || !tenant) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-muted border-t-primary" />
      </div>
    );
  }

  const handlePick = async (id: string) => {
    await selectStore(id);
    navigate("/pos", { replace: true });
  };

  const tenantName = locale === "ar" && tenant.nameAr ? tenant.nameAr : tenant.name;

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-3xl">
        <div className="flex items-center justify-between mb-8">
          <div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">
              {t("login.businessAccount")}
            </div>
            <h1 className="text-2xl font-bold">{tenantName}</h1>
            <div className="mt-2"><TenantChips tenant={tenant} t={t} /></div>
          </div>
          <Button variant="ghost" size="sm" onClick={async () => { await logout(); navigate("/login"); }} className="gap-2">
            <LogOut className="h-4 w-4" /> {t("nav.logout")}
          </Button>
        </div>

        <div className="rounded-2xl border bg-card p-6 shadow-sm">
          <div className="mb-4">
            <h2 className="text-lg font-semibold">{t("branch.select")}</h2>
            <p className="text-sm text-muted-foreground">{t("branch.choose")}</p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            {stores.map((s) => {
              const name = locale === "ar" && s.nameAr ? s.nameAr : s.name;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handlePick(s.id)}
                  className="group text-start rounded-xl border bg-background hover:border-primary hover:shadow-md transition-all p-4 flex items-start gap-3"
                >
                  <div className="h-11 w-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <StoreIcon className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold truncate">{name}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Badge variant="outline" className="text-[10px]">{t(branchTypeKey(s.branchType))}</Badge>
                      {s.address && (
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{s.address}</span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-muted-foreground group-hover:text-primary rtl:rotate-180 shrink-0 self-center" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
