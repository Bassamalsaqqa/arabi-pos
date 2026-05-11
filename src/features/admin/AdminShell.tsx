import { type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Shield, LogOut, Globe, LayoutDashboard, Building2, Layers, RefreshCw, FileText, ScrollText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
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
      <header
        className="text-white relative overflow-hidden border-b border-white/5"
        style={{
          background:
            "linear-gradient(135deg, hsl(220 32% 11%) 0%, hsl(220 30% 14%) 45%, hsl(158 40% 16%) 100%)",
        }}
      >
        <div
          className="absolute inset-0 opacity-30 pointer-events-none"
          style={{
            background:
              "radial-gradient(600px 200px at 80% -20%, hsl(var(--primary-glow) / 0.55), transparent 60%), radial-gradient(500px 180px at 10% 120%, hsl(var(--accent) / 0.35), transparent 60%)",
          }}
        />
        <div className="relative px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between max-w-[1600px] mx-auto">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="h-10 w-10 rounded-xl flex items-center justify-center shadow-lg ring-1 ring-white/15"
              style={{ background: "var(--gradient-primary)" }}
            >
              <Shield className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold leading-tight tracking-tight">{t("admin.title")}</span>
                <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-white/10 ring-1 ring-white/15 px-2 py-0.5 text-[10px] uppercase tracking-wider text-white/80">
                  <Sparkles className="h-3 w-3" />
                  Demo
                </span>
              </div>
              <div className="text-xs text-white/60 truncate">{t("admin.subtitle")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle variant="topbar" />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
              className="gap-2 text-white hover:bg-white/10 hover:text-white ring-1 ring-white/10"
            >
              <Globe className="h-4 w-4" />
              {locale === "ar" ? "EN" : "AR"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              className="gap-2 text-white hover:bg-white/10 hover:text-white ring-1 ring-white/10"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">{t("nav.logout")}</span>
            </Button>
          </div>
        </div>
        <nav className="relative px-4 sm:px-6 lg:px-8 max-w-[1600px] mx-auto">
          <ul className="flex items-center gap-1 overflow-x-auto -mb-px">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      "inline-flex items-center gap-2 px-3.5 py-3 text-sm border-b-2 whitespace-nowrap transition-colors",
                      isActive
                        ? "border-[hsl(var(--primary-glow))] text-white bg-white/5"
                        : "border-transparent text-white/65 hover:text-white hover:bg-white/5",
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

      <main className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto animate-fade-in">{children}</main>
    </div>
  );
}
