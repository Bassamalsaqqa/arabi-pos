import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { LangSwitch } from "@/components/LangSwitch";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { LoginPassword } from "@/features/auth/LoginPassword";
import { usePlatform } from "./usePlatform";
import "./platform.css";

export default function AdminLoginPage() {
  const { t, text, locale } = usePlatform();
  const brand = locale === "ar" ? "AR" : "EN";
  const navigate = useNavigate();
  const network = useNetworkStatus();
  const [visible, show] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<"credentials" | "connection" | "wait">();
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    const data = new FormData(event.currentTarget);
    setError(undefined);
    setLoading(true);
    show(false);
    try {
      if (network.status === "offline") await network.retry();
      await api.admin.login(String(data.get("email")).trim(), String(data.get("password")));
      navigate("/admin", { replace: true });
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 422 ? "credentials"
        : cause instanceof ApiError && cause.status === 429 ? "wait" : "connection");
    } finally {
      setLoading(false);
    }
  };
  return <div className="platform flex min-h-dvh flex-col">
    <header className="flex min-h-16 flex-wrap items-center justify-between bg-card px-4 sm:px-6 lg:px-8">
      <Button asChild variant="ghost" size="sm">
        <Link to="/login"><ArrowLeft className="rtl:rotate-180" />{text("back")}</Link>
      </Button>
      <div className="flex items-center"><LangSwitch /><SunMoonSwitch /></div>
    </header>
    <main className="grid flex-1 place-items-center p-4 sm:p-6 lg:p-8">
      <section className="surface-panel w-full min-w-0 max-w-md space-y-6 p-4 sm:p-8">
        <div className="space-y-2 text-center">
          <img src={`/brand/${brand}-standard.svg`} alt={t("app.name")} className="mx-auto mb-5 h-16 max-w-full object-contain dark:hidden" />
          <img src={`/brand/${brand}-reverse.svg`} alt={t("app.name")} className="mx-auto mb-5 hidden h-16 max-w-full object-contain dark:block" />
          <div className="flex items-center justify-center gap-2 text-sm font-semibold text-primary">
            <ShieldCheck aria-hidden className="size-5" /> {text("console")}
          </div>
          <h1 className="text-2xl font-bold leading-snug">{text("signIn")}</h1>
          <p className="text-sm text-muted-foreground">{t("admin.login.subtitle")}</p>
        </div>
        <form onSubmit={submit} aria-busy={loading} onChange={() => setError(undefined)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email" className="text-base">{text("email")}</Label>
            <Input className="h-12 md:text-base" disabled={loading} autoCapitalize="none" spellCheck={false} id="email" name="email" type="email" dir="ltr" required autoFocus autoComplete="username" maxLength={190} />
          </div>
          <LoginPassword className="h-12" visible={visible} toggle={() => show(v => !v)} disabled={loading} />
          {error && <p role="alert" className="text-sm font-medium text-destructive">
            {error === "connection" ? text("connection") : t(error === "wait" ? "login.attempts" : "admin.login.invalid")}
          </p>}
          <Button className="w-full text-base font-semibold" type="submit" size="lg" disabled={loading}>{t(loading ? "common.loading" : "login.submit")}</Button>
        </form>
      </section>
    </main>
  </div>;
}
