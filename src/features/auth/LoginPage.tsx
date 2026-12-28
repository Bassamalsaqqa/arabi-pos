import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runtimeConfig } from "@/config/env";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { InvalidCredentialsError, TenantSuspendedError } from "@/services/session";
import { AccessLayout } from "./AccessLayout";

function loginError(error: unknown): TranslationKey {
  if (error instanceof TenantSuspendedError) return "login.tenantSuspended";
  if (error instanceof InvalidCredentialsError) return "login.invalidCompanyLogin";
  if (error instanceof ApiError && error.status === 429) return "login.attempts";
  if (error instanceof ApiError && error.code === "no_store_access") return "login.noBranch";
  return "login.offline";
}

export default function LoginPage() {
  const { login, loading } = useAuth();
  const { t } = useI18n();
  const { status, retry } = useNetworkStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const destination = location.state?.from;
  const params = new URLSearchParams(location.search);
  const code = params.get("setup") ?? "";
  const setup = /^[a-z0-9_-]{1,80}$/.test(code) ? code : undefined;
  const previous = /^\/(?!\/|admin|login)/.test(destination?.pathname) ? destination.pathname + (destination.search ?? "") : "/pos";
  const mock = runtimeConfig.apiMode === "mock";
  const [remembered] = useState(() => api.auth.rememberedCompanyCode());
  const [companyCode, setCompanyCode] = useState(setup ?? remembered ?? (mock ? "demo-cafe" : ""));
  const defaultOwner = !!setup && params.get("owner") === "1";
  const [username, setUsername] = useState(defaultOwner || (mock && !setup) ? "owner" : "");
  const [password, setPassword] = useState(mock && !setup ? "owner123" : "");
  const [visible, show] = useState(false);
  const [remember, setRemember] = useState(!setup && !!remembered);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || loading || !companyCode.trim() || !username.trim() || !password) return;
    setError(undefined);
    setPending(true);
    show(false);
    try {
      if (status === "offline") await retry();
      const session = await login(companyCode.trim(), username.trim(), password, remember);
      const from = setup && session.tenant.companyCode === setup && session.user.role === "owner" ? "/products?new=1" : previous;
      if (session.selectedStore) navigate(from, { replace: true });
      else navigate("/select-store", { replace: true, state: { destination: from } });
    } catch (cause) {
      setError(loginError(cause));
    } finally {
      setPending(false);
    }
  };

  return <AccessLayout photo>
    <h1 className="mb-4 text-2xl font-bold sm:mb-6">{t("login.title")}</h1>
    {mock && <p className="mb-2 text-muted-foreground">{t("login.mock")}</p>}
    <form onSubmit={submit} aria-busy={pending} onChange={() => setError(undefined)}>
      <fieldset className="space-y-3 sm:space-y-4" disabled={pending}>
        <div className="grid gap-1.5">
          <Label htmlFor="companyCode">{t("login.companyCode")}</Label>
          <Input id="companyCode" name="companyCode" required dir="ltr" maxLength={80}
            autoComplete="organization" autoCapitalize="none" spellCheck={false} autoFocus={!setup && !remembered}
            value={companyCode} onChange={event => setCompanyCode(event.target.value)} className="h-12 text-base" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="username">{t("login.username")}</Label>
          <Input id="username" name="username" required dir="auto" maxLength={80}
            autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={!defaultOwner && !!(setup ?? remembered)}
            value={username} onChange={event => setUsername(event.target.value)} className="h-12 text-base" />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">{t("login.password")}</Label>
          <div className="relative">
            <Input id="password" name="password" required maxLength={255} type={visible ? "text" : "password"}
              autoComplete="current-password" autoFocus={defaultOwner} value={password} onChange={event => setPassword(event.target.value)}
              className="h-12 pe-12 text-base" />
            <Button type="button" variant="ghost" size="icon" className="absolute end-0.5 top-0.5"
              aria-label={t(visible ? "login.hide" : "login.show")} aria-pressed={visible} onClick={() => show(v => !v)}>
              {visible ? <EyeOff /> : <Eye />}
            </Button>
          </div>
        </div>
      </fieldset>
      <Label className="my-1 flex min-h-11 cursor-pointer items-center gap-2.5">
        <Checkbox className="size-5" checked={remember} onCheckedChange={v => setRemember(v === true)} disabled={pending} />
        {t("login.rememberCompany")}
      </Label>
      {error && <p role="alert" className="mb-3 font-medium text-destructive">{t(error)}</p>}
      <Button type="submit" size="lg" className="w-full text-base font-semibold"
        disabled={pending || loading || !companyCode.trim() || !username.trim() || !password}>
        {t(pending ? "common.loading" : "login.submit")}
      </Button>
    </form>
    <div className="mt-2 flex flex-wrap items-start justify-between gap-x-2 text-sm sm:mt-4">
      <details className="open:w-full">
        <summary className="cursor-pointer py-3 font-medium text-primary">{t("login.needHelp")}</summary>
        <p className="mb-2 leading-relaxed text-muted-foreground">{t("login.help")}</p>
      </details>
      <Link to="/admin/login" className="py-3 text-muted-foreground hover:underline">{t("login.adminLink")}</Link>
    </div>
  </AccessLayout>;
}
