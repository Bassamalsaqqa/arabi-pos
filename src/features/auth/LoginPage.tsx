import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Store as StoreIcon, Loader2, Sparkles, CheckCircle2, Zap } from "lucide-react";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { LangSwitch } from "@/components/LangSwitch";
import { toast } from "sonner";
import { api } from "@/services/api";
import { runtimeConfig } from "@/config/env";
import loginHero from "@/assets/login-hero.jpg";

export default function LoginPage() {
  const { login } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: { pathname?: string } } | null;
  const from = state?.from?.pathname ?? "/pos";

  const rawRemembered = api.auth.rememberedCompanyCode();
  const remembered = rawRemembered === "abu-khalaf" ? null : rawRemembered;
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
    setPassword("owner123");
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-background">
      {/* Brand panel with in-style POS terminal photography */}
      <div className="hidden lg:flex relative text-white p-12 flex-col justify-between overflow-hidden">
        {/* Background photo & modern vignette overlay */}
        <img
          src={loginHero}
          alt="Modern POS Terminal"
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.02] transition-transform duration-1000 ease-out"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/60 to-black/35" />
        <div className="absolute inset-0 bg-black/25 backdrop-blur-[0.5px]" />

        {/* Top Header */}
        <div className="relative z-10">
          <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 shadow-xl">
            <div className="h-10 w-10 rounded-xl bg-primary flex items-center justify-center text-primary-foreground shadow-md">
              <StoreIcon className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-white">{t("app.name")}</div>
              <div className="text-xs text-white/70">
                {locale === "ar" ? "نظام نقاط البيع وإدارة المتاجر" : "Next-Gen Retail & Food POS"}
              </div>
            </div>
          </div>
        </div>

        {/* Hero Value Proposition */}
        <div className="relative z-10 space-y-6 max-w-xl">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-primary/25 border border-primary/40 text-primary-foreground text-xs font-medium backdrop-blur-sm">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            <span>{locale === "ar" ? "إصدار العرض والإدارة السحابية" : "Showcase & Commercial Edition"}</span>
          </div>

          <h2 className="text-4xl xl:text-5xl font-black leading-tight tracking-tight text-white drop-shadow-md">
            {locale === "ar"
              ? "نظام نقاط بيع سحابي متطور لإدارة متجرك ومطعمك"
              : "Modern Cloud POS Built for Speed and Flow"}
          </h2>

          <p className="text-white/85 text-lg leading-relaxed font-normal drop-shadow">
            {locale === "ar"
              ? "تجربة بيع فائقة السرعة، شاشة لمس مخصصة، إدارة الفروع، تتبع المخزون، وجلسات الصندوق بدقة متناهية."
              : "Lightning-fast checkout, responsive touch UI, multi-branch control, inventory ledger, and shift drawer tracking."}
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2 text-sm text-white/90">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-xl border border-white/15">
              <Zap className="h-4 w-4 text-primary shrink-0" />
              <span>{locale === "ar" ? "شاشات لمس وباركود سريعة" : "Touch & Barcode Fast"}</span>
            </div>
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3.5 py-2 rounded-xl border border-white/15">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{locale === "ar" ? "جلسات كاش ومطابقة دقيقة" : "Reconciled Cash Shifts"}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center justify-between text-xs text-white/70 border-t border-white/15 pt-4">
          <span>© {new Date().getFullYear()} {t("app.name")}</span>
          <span>{locale === "ar" ? "واجهة عربية أصيلة مع Western Digits" : "Bilingual RTL & LTR Interface"}</span>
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
            <div className="h-11 w-11 rounded-xl bg-primary flex items-center justify-center text-primary-foreground shadow-md">
              <StoreIcon className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xl font-bold">{t("app.name")}</div>
              <div className="text-xs text-muted-foreground">{t("login.subtitle")}</div>
            </div>
          </div>

          <h1 className="text-3xl font-bold mb-2 tracking-tight">{t("login.title")}</h1>
          <p className="text-muted-foreground mb-8 text-sm">{t("login.subtitle")}</p>

          <form onSubmit={onSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="companyCode">{t("login.companyCode")}</Label>
              <Input
                id="companyCode"
                autoFocus
                value={companyCode}
                onChange={(e) => setCompanyCode(e.target.value)}
                placeholder={t("login.companyCodePlaceholder")}
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="username">{t("login.username")}</Label>
              <Input
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-12 text-base"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-12 text-base"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
              <Checkbox checked={rememberCompany} onCheckedChange={(v) => setRememberCompany(Boolean(v))} />
              <span>{t("login.rememberCompany")}</span>
            </label>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <AnimatedButton variant="sweep" size="lg" block type="submit" disabled={loading} className="h-12 text-base font-semibold">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : t("login.submit")}
            </AnimatedButton>
            {runtimeConfig.apiMode === "mock" && (
              <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
                <div className="font-semibold">{t("login.demoCompanies")}</div>
                <button type="button" className="block text-start hover:underline text-primary" onClick={() => fillDemo("demo-shop", "owner")}>{t("login.demo.akOwner")}</button>
                <button type="button" className="block text-start hover:underline" onClick={() => fillDemo("demo-cafe", "owner")}>{t("login.demo.dcOwner")}</button>
                <button type="button" className="block text-start hover:underline text-muted-foreground" onClick={() => fillDemo("suspended-shop", "owner")}>{t("login.demo.suspended")}</button>
              </div>
            )}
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
