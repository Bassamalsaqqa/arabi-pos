import { useState, type FormEvent } from "react";
import { Minus, Plus } from "lucide-react";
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
import { LoginPassword } from "./LoginPassword";
import { AccessLayout } from "./AccessLayout";

function loginError(error: unknown): TranslationKey {
  if (error instanceof TenantSuspendedError) return "login.tenantSuspended";
  if (error instanceof InvalidCredentialsError) return "login.invalidCompanyLogin";
  if (error instanceof ApiError && error.status === 429) return "login.attempts";
  if (error instanceof ApiError && error.code === "no_store_access") return "login.noBranch";
  return "login.offline";
}

export default function LoginPage() {
  const [help, setHelp] = useState(false);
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
      const setupOwner = setup && session.tenant.companyCode === setup && session.user.role === "owner";
      const from = setupOwner ? (session.tenant.isPractice === true ? "/pos" : "/products?new=1") : previous;
      if (session.selectedStore) navigate(from, { replace: true });
      else navigate("/select-store", { replace: true, state: { destination: from } });
    } catch (cause) {
      setError(loginError(cause));
    } finally {
      setPending(false);
    }
  };

  return <AccessLayout>
    <h1 className="mb-3 text-center text-2xl font-bold sm:mb-6 sm:text-[1.75rem]">{t("login.title")}</h1>
    {mock && <p className="mb-2 text-muted-foreground">{t("login.mock")}</p>}
    <form onSubmit={submit} aria-busy={pending} onChange={() => setError(undefined)}>
      <fieldset className="min-w-0 space-y-3 sm:space-y-4" disabled={pending}>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="companyCode" className="text-base">{t("login.companyCode")}</Label>
          <Input id="companyCode" name="companyCode" required dir="ltr" maxLength={80}
            autoComplete="organization" autoCapitalize="none" spellCheck={false} autoFocus={!setup && !remembered}
            value={companyCode} onChange={event => setCompanyCode(event.target.value)} className="h-12 md:text-base" />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="username" className="text-base">{t("login.username")}</Label>
          <Input id="username" name="username" required dir="auto" maxLength={80}
            autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={!defaultOwner && !!(setup ?? remembered)}
            value={username} onChange={event => setUsername(event.target.value)} className="h-12 md:text-base" />
        </div>
        <LoginPassword visible={visible} toggle={() => show(v => !v)} className="h-12"
          autoFocus={defaultOwner} value={password} onChange={event => setPassword(event.target.value)} />
      </fieldset>
      <Label className="my-2 flex min-h-11 cursor-pointer items-center gap-3 text-base leading-snug">
        <Checkbox className="size-5 shrink-0" checked={remember} onCheckedChange={v => setRemember(v === true)} disabled={pending} />
        {t("login.rememberCompany")}
      </Label>
      {error && <p role="alert" className="mb-4 font-medium text-destructive">{t(error)}</p>}
      <Button type="submit" size="lg" className="w-full text-base font-semibold"
        disabled={pending || loading || !companyCode.trim() || !username.trim() || !password}>
        {t(pending ? "common.loading" : "login.submit")}
      </Button>
    </form>
    <div className="mt-2 flex flex-wrap items-start justify-between gap-x-2 text-sm sm:mt-4">
      <button type="button" className="inline-flex min-h-11 items-center gap-2 text-start font-medium text-primary hover:underline"
        aria-expanded={help} aria-controls="login-help" onClick={() => setHelp(!help)}>
        {t("login.needHelp")}{help ? <Minus aria-hidden size={18} /> : <Plus aria-hidden size={18} />}
      </button>
      <Link to="/admin/login" className="min-h-11 py-3 text-muted-foreground hover:underline">{t("login.adminLink")}</Link>
      <p id="login-help" hidden={!help} className="basis-full leading-relaxed text-muted-foreground">{t("login.help")}</p>
    </div>
  </AccessLayout>;
}
