import { type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Shield, LogOut, Globe, LayoutDashboard, Building2, Layers, RefreshCw, FileText, ScrollText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { TranslationKey } from "@/i18n/dictionaries";

interface NavEntry {
  to: string;
  label: TranslationKey;
  icon: ReactNode;
  end?: boolean;
}

const NAV: NavEntry[] = [
  { to: "/admin", label: "admin.nav.overview", icon: <LayoutDashboard className="h-4 w-4" />, end: true },
  { to: "/admin/tenants", label: "admin.nav.tenants", icon: <Building2 className="h-4 w-4" /> },
  { to: "/admin/plans", label: "admin.nav.plans", icon: <Layers className="h-4 w-4" /> },
  { to: "/admin/subscriptions", label: "admin.nav.subscriptions", icon: <RefreshCw className="h-4 w-4" /> },
  { to: "/admin/invoices", label: "admin.nav.invoices", icon: <FileText className="h-4 w-4" /> },
  { to: "/admin/audit", label: "admin.nav.audit", icon: <ScrollText className="h-4 w-4" /> },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const { t, locale, setLocale } = useI18n();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await api.admin.logout();
    toast.success(t("nav.logout"));
    navigate("/admin/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="bg-slate-900 text-white">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between max-w-[1600px] mx-auto">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="font-bold leading-tight">{t("admin.title")}</div>
              <div className="text-xs text-white/60">{t("admin.subtitle")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setLocale(locale === "ar" ? "en" : "ar")} className="gap-2 text-white hover:bg-white/10 hover:text-white">
              <Globe className="h-4 w-4" />
              {locale === "ar" ? "EN" : "AR"}
            </Button>
            <Button variant="ghost" size="sm" onClick={handleLogout} className="gap-2 text-white hover:bg-white/10 hover:text-white">
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">{t("nav.logout")}</span>
            </Button>
          </div>
        </div>
        <nav className="px-4 sm:px-6 lg:px-8 max-w-[1600px] mx-auto">
          <ul className="flex items-center gap-1 overflow-x-auto -mb-px">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      "inline-flex items-center gap-2 px-3 py-2.5 text-sm border-b-2 whitespace-nowrap",
                      isActive
                        ? "border-white text-white"
                        : "border-transparent text-white/70 hover:text-white",
                    )
                  }
                >
                  {item.icon}
                  {t(item.label)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <main className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto">{children}</main>
    </div>
  );
}
