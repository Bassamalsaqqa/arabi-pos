import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Shield, Loader2, ArrowLeft } from "lucide-react";
import { LangSwitch } from "@/components/LangSwitch";
import { Link } from "react-router-dom";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { toast } from "sonner";
import { runtimeConfig } from "@/config/env";

export default function AdminLoginPage() {
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const [email, setEmail] = useState(runtimeConfig.apiMode === "mock" ? "admin@palsync.test" : "");
  const [password, setPassword] = useState(runtimeConfig.apiMode === "mock" ? "admin123" : "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.admin.login(email, password);
      toast.success(t("admin.login.title"));
      navigate("/admin", { replace: true });
    } catch {
      setError(t("admin.login.invalid"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-2 bg-background">
      {/* Brand panel */}
      <div
        className="hidden lg:flex relative text-white p-12 flex-col justify-between overflow-hidden"
        style={{
          background:
            "linear-gradient(135deg, hsl(222 30% 10%) 0%, hsl(225 32% 14%) 45%, hsl(234 55% 22%) 100%)",
        }}
      >
        <div className="absolute inset-0 opacity-20" style={{
          backgroundImage:
            "radial-gradient(circle at 20% 20%, hsl(var(--primary)) 0%, transparent 40%), radial-gradient(circle at 80% 80%, hsl(var(--primary-glow)) 0%, transparent 40%)",
        }} />
        <div className="relative flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-white/10 backdrop-blur flex items-center justify-center">
            <Shield className="h-7 w-7" />
          </div>
          <div className="text-2xl font-bold">{t("admin.title")}</div>
        </div>
        <div className="relative space-y-4">
          <h2 className="text-4xl font-extrabold leading-tight">{t("admin.subtitle")}</h2>
          <p className="text-white/70 text-lg">
            {locale === "ar"
              ? "إدارة المتاجر، الاشتراكات، الفواتير، والمستخدمين عبر المنصة."
              : "Manage tenants, subscriptions, billing and users across the platform."}
          </p>
        </div>
        <div className="relative text-sm text-white/60">© {new Date().getFullYear()} {t("app.name")}</div>
      </div>

      {/* Form */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="flex justify-between items-center mb-6">
            <Button asChild variant="ghost" size="sm" className="gap-2">
              <Link to="/login"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t("admin.backToApp")}</Link>
            </Button>
            <div className="flex items-center gap-2">
              <LangSwitch />
              <SunMoonSwitch />
            </div>
          </div>

          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="h-11 w-11 rounded-xl bg-gradient-primary text-primary-foreground flex items-center justify-center">
              <Shield className="h-6 w-6" />
            </div>
            <div className="text-xl font-bold">{t("admin.title")}</div>
          </div>

          <h1 className="text-3xl font-bold mb-2">{t("admin.login.title")}</h1>
          <p className="text-muted-foreground mb-8">{t("admin.login.subtitle")}</p>

          <form onSubmit={onSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">{t("admin.email")}</Label>
              <Input id="email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className="h-12" dir="ltr" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" dir="ltr" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <AnimatedButton variant="sweep" type="submit" block className="w-full !py-3 text-base" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin inline-block" /> : t("login.submit")}
            </AnimatedButton>
            {runtimeConfig.apiMode === "mock" && <p className="text-xs text-muted-foreground text-center">{t("login.demo")}</p>}
          </form>
        </div>
      </div>
    </div>
  );
}
