import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Store as StoreIcon, Loader2 } from "lucide-react";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { LangSwitch } from "@/components/LangSwitch";
import { toast } from "sonner";
import { api } from "@/services/api";
import { runtimeConfig } from "@/config/env";

export default function LoginPage() {
  const { login } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: { pathname?: string } } | null;
  const from = state?.from?.pathname ?? "/pos";

  const remembered = api.auth.rememberedCompanyCode();
  const [companyCode, setCompanyCode] = useState(remembered ?? (runtimeConfig.apiMode === "mock" ? "demo-shop" : ""));
  const [username, setUsername] = useState(runtimeConfig.apiMode === "mock" ? "owner" : "");
  const [password, setPassword] = useState(runtimeConfig.apiMode === "mock" ? "owner123" : "");
  const [rememberCompany, setRememberCompany] = useState(Boolean(remembered));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (remembered) setRememberCompany(true);
  }, [remembered]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await login(companyCode, username, password, rememberCompany);
      toast.success(t("login.title"));
      if (session.stores.length > 1 && !session.selectedStore) {
        navigate("/select-store", { replace: true });
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      setError(name === "TenantSuspendedError" ? t("login.tenantSuspended") : t("login.invalidCompanyLogin"));
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (code: string, user: string) => {
    setCompanyCode(code);
    setUsername(user);
    setPassword("password");
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-background">
      {/* Brand panel */}
      <div className="hidden lg:flex relative bg-gradient-primary text-primary-foreground p-12 flex-col justify-between overflow-hidden">
        <div className="absolute inset-0 opacity-10" style={{
          backgroundImage: "radial-gradient(circle at 20% 20%, white 0%, transparent 40%), radial-gradient(circle at 80% 80%, white 0%, transparent 40%)",
        }} />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center">
              <StoreIcon className="h-7 w-7" />
            </div>
            <div className="text-2xl font-bold">{t("app.name")}</div>
          </div>
        </div>
        <div className="relative space-y-4">
          <h2 className="text-4xl font-extrabold leading-tight">
            {locale === "ar" ? "نظام نقاط بيع بسيط لإدارة محلك بسرعة" : "Simple POS to run your shop fast"}
          </h2>
          <p className="text-primary-foreground/80 text-lg">
            {locale === "ar"
              ? "مبيعات، مصروفات، ديون عملاء، فواتير موردين — كل شيء في مكان واحد."
              : "Sales, expenses, customer debts, supplier bills — all in one place."}
          </p>
        </div>
        <div className="relative text-sm text-primary-foreground/70">
          © {new Date().getFullYear()} {t("app.name")}
        </div>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="flex justify-end items-center gap-2 mb-6">
            <LangSwitch />
            <SunMoonSwitch />
          </div>

          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="h-11 w-11 rounded-xl bg-gradient-primary flex items-center justify-center">
              <StoreIcon className="h-6 w-6 text-primary-foreground" />
            </div>
            <div className="text-xl font-bold">{t("app.name")}</div>
          </div>

          <h1 className="text-3xl font-bold mb-2">{t("login.title")}</h1>
          <p className="text-muted-foreground mb-8">{t("login.subtitle")}</p>

          <form onSubmit={onSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="companyCode">{t("login.companyCode")}</Label>
              <Input id="companyCode" autoFocus value={companyCode} onChange={(e) => setCompanyCode(e.target.value)} placeholder={t("login.companyCodePlaceholder")} className="h-12" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="username">{t("login.username")}</Label>
              <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} className="h-12" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
              <Checkbox checked={rememberCompany} onCheckedChange={(v) => setRememberCompany(Boolean(v))} />
              <span>{t("login.rememberCompany")}</span>
            </label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <AnimatedButton variant="sweep" size="lg" block type="submit" disabled={loading} className="h-12">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : t("login.submit")}
            </AnimatedButton>
            {runtimeConfig.apiMode === "mock" && <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
              <div className="font-semibold">{t("login.demoCompanies")}</div>
              <button type="button" className="block text-start hover:underline" onClick={() => fillDemo("abu-khalaf", "owner")}>{t("login.demo.akOwner")}</button>
              <button type="button" className="block text-start hover:underline" onClick={() => fillDemo("demo-cafe", "owner")}>{t("login.demo.dcOwner")}</button>
              <button type="button" className="block text-start hover:underline" onClick={() => fillDemo("suspended-shop", "owner")}>{t("login.demo.suspended")}</button>
            </div>}
          </form>

          <div className="mt-8 pt-6 border-t text-center">
            <a href="/admin/login" className="text-sm text-muted-foreground hover:text-primary transition-colors">
              {t("login.adminLink")} ↗
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
