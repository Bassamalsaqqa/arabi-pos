import { firstAllowedRoute } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

export default function NotFound() {
  const { t } = useI18n();
  const { abilities, user } = useAuth();
  const admin = useLocation().pathname.startsWith("/admin/");
  const target = admin ? "/admin" : user ? firstAllowedRoute(abilities) : "/login";
  return <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-6">
    <img alt="" src="/app-icon.svg" width="64" height="64" />
    <h1 className="text-center text-2xl font-bold">{t("login.notFound")}</h1>
    <Button asChild size="lg">
      <Link to={target}>{t(admin ? "login.adminHome" : target === "/pos" ? "login.toSale" : target === "/login" ? "login.title" : "nav.dashboard")}</Link>
    </Button>
  </main>;
}
