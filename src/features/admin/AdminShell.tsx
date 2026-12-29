import { useContext, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ShieldCheck, LogOut, LayoutDashboard, Building2, Layers, CalendarDays, FileText, ScrollText, Menu, Settings } from "lucide-react";
import { toast } from "sonner";
import { LangSwitch } from "@/components/LangSwitch";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { api } from "@/services/api";
import { usePlatform } from "./usePlatform";
import { AdminPlansContext } from "./adminPlansContext";
import "./platform.css";

const links = [
  ["/admin", "admin.nav.overview", LayoutDashboard],
  ["/admin/tenants", "admin.nav.tenants", Building2],
  ["/admin/invoices", "admin.nav.invoices", FileText],
  ["/admin/subscriptions", "admin.nav.subscriptions", CalendarDays],
  ["/admin/plans", "admin.nav.plans", Layers],
  ["/admin/audit", "admin.nav.audit", ScrollText],
  ["/admin/settings", "admin.nav.settings", Settings],
] as const;

function Navigation({ onSelect }: { onSelect?: () => void }) {
  const { t, text } = usePlatform();
  return <nav aria-label={text("console")} className={onSelect ? "platform-directory" : "platform-links"}>
    {links.map(([path, label, Icon]) => (
      <NavLink key={path} to={path} end={path === "/admin"} onClick={onSelect}>
        <Icon aria-hidden className="size-5 shrink-0" />{t(label)}
      </NavLink>
    ))}
  </nav>;
}

const shortcuts = links.slice(0, 3);

function MobileNavigation({ operator }: { operator?: string }) {
  const { t, text } = usePlatform();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const section = links.slice(shortcuts.length).find(([path]) => pathname === path || pathname === path + "/");
  return <nav aria-label={text("menu")} className="platform-dock">
    {shortcuts.map(([path, label, Icon]) => <NavLink key={path} end={path === "/admin"} to={path}>
      <Icon aria-hidden className="size-5" />{t(label)}
    </NavLink>)}
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger aria-current={section ? "true" : undefined}>
        <Menu aria-hidden className="size-5" />
        <span>{t("nav.more")}{section && <span className="sr-only"> · {t(section[1])}</span>}</span>
      </SheetTrigger>
      <SheetContent side="bottom" aria-describedby={undefined} className="platform-sheet">
        <SheetHeader>
          <SheetTitle>{text("console")}</SheetTitle>
          {operator && <bdi className="text-sm text-muted-foreground [overflow-wrap:anywhere] min-[544px]:hidden">{operator}</bdi>}
        </SheetHeader>
        <Navigation onSelect={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  </nav>;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { t, text } = usePlatform();
  const operator = useContext(AdminPlansContext)?.operatorName;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const logout = async () => {
    if (busy) return;
    setBusy(true);
    try { await api.admin.logout(); }
    catch { toast.error(t("auth.localLogout")); }
    finally { navigate("/admin/login", { replace: true }); }
  };
  return <div className="platform platform-shell">
    <aside className="platform-rail">
      <img src="/brand/mark.svg" width="48" height="48" alt={t("app.name")} />
      <Navigation />
    </aside>
    <div className="min-w-0">
      <NetworkStatusBanner />
      <header className="border-b bg-card">
        <div className="mx-auto flex min-h-[72px] max-w-[1500px] flex-wrap items-center gap-x-1 gap-y-1 px-2 py-2 sm:gap-x-3 sm:px-6 lg:px-8">
          <Link to="/admin" className="me-auto inline-flex min-h-11 items-center gap-2 font-bold">
            <ShieldCheck aria-hidden className="platform-icon hidden sm:block" />
            <img className="sm:hidden" src="/brand/mark.svg" width="36" height="36" alt="" />
            <span className="max-sm:text-sm">{text("console")}</span>
          </Link>
          <div className="ms-auto flex flex-wrap items-center gap-0.5 sm:gap-2">
            <LangSwitch className="max-sm:[&_svg]:hidden" /><SunMoonSwitch />
            {operator && <bdi className="hidden min-w-0 border-s ps-4 text-sm font-semibold [overflow-wrap:anywhere] min-[544px]:block">{operator}</bdi>}
            <Button variant="ghost" size="sm" aria-label={t("nav.logout")} data-testid="platform-logout" onClick={logout}
              disabled={busy} className="min-w-11 px-2 sm:px-3"><LogOut className="rtl:rotate-180" /><span className="hidden sm:inline">{t("nav.logout")}</span></Button>
          </div>
        </div>
      </header>
      <main className="mx-auto min-w-0 max-w-[1500px] p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
    <MobileNavigation operator={operator} />
  </div>;
}
