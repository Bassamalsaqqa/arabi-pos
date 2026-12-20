import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";

export default function NotFound() {
  const { t } = useI18n();
  const admin = useLocation().pathname.startsWith("/admin/");
  return <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-6">
    <h1 className="text-center text-2xl font-bold">{t("login.notFound")}</h1>
    <Button asChild size="lg">
      <Link to={admin ? "/admin" : "/pos"}>{t(admin ? "login.adminHome" : "login.toSale")}</Link>
    </Button>
  </main>;
}
