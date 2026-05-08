import { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Store as StoreIcon, Globe, Loader2 } from "lucide-react";
import { toast } from "sonner";

export default function LoginPage() {
  const { login } = useAuth();
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: { pathname?: string } } | null;
  const from = state?.from?.pathname ?? "/pos";

  const [companyCode, setCompanyCode] = useState("abu-khalaf");
  const [username, setUsername] = useState("owner");
  const [password, setPassword] = useState("password");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await login(companyCode, username, password, true);
      toast.success(t("login.title"));
      if (session.stores.length > 1 && !session.selectedStore) {
        navigate("/pos", { replace: true });
      } else {
        navigate(from, { replace: true });
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      setError(name === "TenantSuspendedError"
        ? "This company account is suspended. Contact platform support."
        : "Wrong company, username or password");
    } finally {
      setLoading(false);
    }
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
          <div className="flex justify-end mb-6">
            <Button variant="ghost" size="sm" onClick={() => setLocale(locale === "ar" ? "en" : "ar")} className="gap-2">
              <Globe className="h-4 w-4" />
              {locale === "ar" ? "English" : "العربية"}
            </Button>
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
              <Label htmlFor="companyCode">Company code</Label>
              <Input id="companyCode" autoFocus value={companyCode} onChange={(e) => setCompanyCode(e.target.value)} placeholder="abu-khalaf" className="h-12" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="username">{t("login.username")}</Label>
              <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} className="h-12" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("login.password")}</Label>
              <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" className="w-full h-12 text-base bg-gradient-primary hover:opacity-95 shadow-glow" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : t("login.submit")}
            </Button>
            <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
              <div className="font-semibold">Demo companies</div>
              <button type="button" className="block text-start hover:underline" onClick={() => { setCompanyCode("abu-khalaf"); setUsername("owner"); }}>abu-khalaf / owner</button>
              <button type="button" className="block text-start hover:underline" onClick={() => { setCompanyCode("demo-cafe"); setUsername("owner"); }}>demo-cafe / owner</button>
              <button type="button" className="block text-start hover:underline" onClick={() => { setCompanyCode("suspended-shop"); setUsername("owner"); }}>suspended-shop / owner (blocked)</button>
            </div>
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
