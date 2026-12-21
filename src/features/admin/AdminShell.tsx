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
        className={({ isActive }) => cn("flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-sm",
          isActive ? "bg-[hsl(var(--primary-soft))] font-semibold text-[hsl(var(--primary-text))]" : "hover:bg-muted")}>
        <Icon aria-hidden className="size-[18px]" />{t(label)}
      </NavLink>
    ))}
  </nav>;
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { t, text, dir } = usePlatform();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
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
      <div className="mx-auto flex min-h-16 max-w-[1500px] flex-wrap items-center justify-between gap-1 px-2 sm:px-6">
        <div className="flex min-w-28 flex-1 items-center gap-1">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild><Button variant="ghost" size="icon" className="shrink-0 lg:hidden" aria-label={text("menu")}><Menu /></Button></SheetTrigger>
            <SheetContent side={dir === "rtl" ? "right" : "left"} aria-describedby={undefined} className="overflow-y-auto px-4">
              <SheetHeader className="mb-6 px-3"><SheetTitle>{text("console")}</SheetTitle></SheetHeader>
              <Navigation onSelect={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Link to="/admin" className="flex min-h-11 min-w-0 items-center gap-2.5 font-bold">
            <ShieldCheck className="hidden size-6 shrink-0 text-primary sm:block" />
            <span className="hidden sm:inline">{t("app.name")}</span><span aria-hidden className="hidden h-5 border-s sm:block" />
            <span className="break-words text-sm font-semibold">{text("console")}</span>
          </Link>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-0.5 sm:gap-2">
          <LangSwitch /><SunMoonSwitch />
          <Button variant="ghost" size="sm" aria-label={t("nav.logout")} data-testid="platform-logout" onClick={logout}
            disabled={busy} className="min-w-11 px-2 sm:px-3"><LogOut className="rtl:rotate-180" /><span className="hidden sm:inline">{t("nav.logout")}</span></Button>
        </div>
      </div>
      <nav aria-label={text("recent")} className="flex items-stretch border-t px-1 lg:hidden">
        {links.slice(0, 3).map(([path, label]) => <NavLink key={path} end={path === "/admin"} to={path}
          className={cn("grid min-h-11 min-w-0 flex-1 place-items-center border-b-2 px-1 text-center text-sm",
            pathname === path ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground")}>
          {t(label)}
        </NavLink>)}
      </nav>
    </header>
    <div className="mx-auto max-w-[1500px] lg:grid lg:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh overflow-y-auto border-e bg-card px-4 py-6 lg:block">
        <Navigation />
      </aside>
      <main className="min-w-0 px-4 py-5 md:p-7 lg:p-9">{children}</main>
    </div>
  </div>;
}
