import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ShieldCheck, LogOut, LayoutDashboard, Building2, Layers, CalendarDays, FileText, ScrollText, Menu, Settings } from "lucide-react";
import { toast } from "sonner";
import { LangSwitch } from "@/components/LangSwitch";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import { usePlatform } from "./usePlatform";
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
  return <nav aria-label={text("console")} className="grid content-start gap-1.5">
    {links.map(([path, label, Icon]) => (
      <NavLink key={path} to={path} end={path === "/admin"} onClick={onSelect}
        className={({ isActive }) => cn("flex min-h-12 items-center gap-3 rounded-lg px-4 py-2",
          isActive ? "bg-[hsl(var(--primary-soft))] font-semibold text-[hsl(var(--primary-text))]" : "hover:bg-muted")}>
        <Icon aria-hidden className="size-5 shrink-0" />{t(label)}
      </NavLink>
    ))}
  </nav>;
}

const shortcuts = links.slice(0, 3);

function MobileNavigation() {
  const { t, text, dir } = usePlatform();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const section = links.slice(shortcuts.length).find(([path]) => pathname === path || pathname === path + "/");
  const item = (active: boolean) => cn(
    "flex min-h-11 min-w-0 flex-auto items-center justify-center gap-1 border-b-2 px-1 text-center text-sm [overflow-wrap:anywhere]",
    active ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground hover:bg-muted",
  );
  const quickLinks = shortcuts.map(([path, label]) => <NavLink key={path} end={path === "/admin"} to={path}
    className={({ isActive }) => item(isActive)}>{t(label)}</NavLink>);
  // Allow two rows of two at larger text sizes without changing keyboard order.
  return <nav aria-label={text("menu")} className="flex flex-wrap px-4 sm:px-6 lg:hidden">
    <div className="flex min-w-0 flex-auto">{quickLinks.slice(0, 2)}</div>
    <div className="flex min-w-0 flex-auto">
      {quickLinks.slice(2)}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger className={item(!!section)} aria-current={section ? "true" : undefined}>
          <Menu aria-hidden className="size-4 shrink-0" />
          <span>{t("nav.more")}{section && <span className="sr-only"> · {t(section[1])}</span>}</span>
        </SheetTrigger>
        <SheetContent side={dir === "rtl" ? "right" : "left"} aria-describedby={undefined} className="overflow-y-auto px-4">
          <SheetHeader className="mb-6 ps-3 pe-9"><SheetTitle>{text("console")}</SheetTitle></SheetHeader>
          <Navigation onSelect={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  </nav>;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { t, text } = usePlatform();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const logout = async () => {
    if (busy) return;
    setBusy(true);
    try { await api.admin.logout(); }
    catch { toast.error(t("auth.localLogout")); }
    finally { navigate("/admin/login", { replace: true }); }
  };
  return <div className="platform min-h-dvh">
    <NetworkStatusBanner />
    <header className="border-b bg-card">
      <div className="mx-auto flex min-h-16 max-w-[1500px] flex-wrap items-center justify-between gap-1 px-4 sm:px-6 lg:px-8">
        <div className="min-w-0 flex-[1_1_6.5rem]">
          <Link to="/admin" className="inline-flex min-h-11 max-w-full items-center gap-1.5 font-bold sm:gap-2.5">
            <ShieldCheck aria-hidden className="size-5 shrink-0 text-primary sm:size-6" />
            <span className="hidden sm:inline">{t("app.name")}</span><span aria-hidden className="hidden h-5 border-s sm:block" />
            <span className="text-sm font-semibold">{text("console")}</span>
          </Link>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-0.5 sm:gap-2">
          <LangSwitch className="max-sm:[&_svg]:hidden" /><SunMoonSwitch />
          <Button variant="ghost" size="sm" aria-label={t("nav.logout")} data-testid="platform-logout" onClick={logout}
            disabled={busy} className="min-w-11 px-2 sm:px-3"><LogOut className="rtl:rotate-180" /><span className="hidden sm:inline">{t("nav.logout")}</span></Button>
        </div>
      </div>
      <MobileNavigation />
    </header>
    <div className="mx-auto max-w-[1500px] lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh overflow-y-auto px-4 py-8 lg:block">
        <Navigation />
      </aside>
      <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  </div>;
}
