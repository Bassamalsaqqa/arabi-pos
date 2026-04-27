import { NavLink } from "@/components/NavLink";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import {
  LayoutDashboard,
  ShoppingCart,
  Tag,
  Package,
  SlidersHorizontal,
  Wallet,
  BarChart3,
  Receipt,
  Truck,
  Users,
  Settings,
  Store as StoreIcon,
  LogOut,
  Globe,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useState } from "react";

interface NavItem {
  to: string;
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  icon: React.ComponentType<{ className?: string }>;
}

const items: NavItem[] = [
  { to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { to: "/pos", labelKey: "nav.pos", icon: ShoppingCart },
  { to: "/categories", labelKey: "nav.categories", icon: Tag },
  { to: "/products", labelKey: "nav.products", icon: Package },
  { to: "/modifiers", labelKey: "nav.modifiers", icon: SlidersHorizontal },
  { to: "/cash-sessions", labelKey: "nav.cashSessions", icon: Wallet },
  { to: "/reports", labelKey: "nav.reports", icon: BarChart3 },
  { to: "/expenses", labelKey: "nav.expenses", icon: Receipt },
  { to: "/supplier-bills", labelKey: "nav.supplierBills", icon: Truck },
  { to: "/customer-debts", labelKey: "nav.customerDebts", icon: Users },
  { to: "/settings", labelKey: "nav.settings", icon: Settings },
  { to: "/users", labelKey: "nav.users", icon: Users },
];

export function AppSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, locale, dir, setLocale } = useI18n();
  const { logout, user } = useAuth();
  const { store } = useStore();
  const navigate = useNavigate();
  const sidebarName = store?.sidebar?.displayName || store?.name || t("app.name");
  const sidebarTagline = store?.sidebar?.tagline || store?.businessType || t("app.tagline");
  const logoUrl = store?.sidebar?.logoUrl || store?.logoUrl;
  const logoInitials = store?.sidebar?.logoInitials || sidebarName.slice(0, 2).toUpperCase();

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <>
      {/* Mobile/tablet overlay */}
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-sm lg:hidden"
          onClick={onClose}
          aria-hidden
        />
      )}
      <aside
        className={[
          "fixed lg:sticky top-0 z-40 h-screen w-72 shrink-0",
          "bg-sidebar text-sidebar-foreground border-sidebar-border",
          "border-s lg:border-s-0 lg:border-e",
          "flex flex-col transition-transform duration-300",
          open ? "translate-x-0" : dir === "rtl" ? "translate-x-full lg:translate-x-0" : "-translate-x-full lg:translate-x-0",
        ].join(" ")}
        aria-label="Sidebar"
      >
        <div className="px-5 py-5 flex items-center gap-3 border-b border-sidebar-border">
          <div className="h-11 w-11 rounded-xl bg-gradient-primary flex items-center justify-center shadow-glow overflow-hidden text-primary-foreground font-bold">
            {logoUrl ? (
              <img src={logoUrl} alt="" className="h-full w-full object-cover" />
            ) : logoInitials ? (
              <span className="text-sm">{logoInitials}</span>
            ) : (
              <StoreIcon className="h-6 w-6" />
            )}
          </div>
          <div className="min-w-0">
            <div className="font-bold text-base truncate">{sidebarName}</div>
            <div className="text-xs text-sidebar-foreground/60 truncate">{sidebarTagline}</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto scroll-soft px-3 py-4 space-y-1">
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.to === "/"}
              onClick={onClose}
              className="group flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
              activeClassName="!bg-sidebar-accent !text-sidebar-accent-foreground shadow-sm"
            >
              <it.icon className="h-5 w-5 shrink-0 opacity-90 group-hover:opacity-100" />
              <span className="truncate">{t(it.labelKey)}</span>
            </NavLink>
          ))}
        </nav>

        <div className="px-3 py-4 border-t border-sidebar-border space-y-2">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-sidebar-foreground/80 hover:text-sidebar-accent-foreground hover:bg-sidebar-accent"
            onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
          >
            <Globe className="h-4 w-4" />
            {locale === "ar" ? "English" : "العربية"}
          </Button>
          <div className="px-2 py-2 flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-sidebar-accent flex items-center justify-center font-semibold">
              {user?.name?.[0] ?? "?"}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{user?.name}</div>
              <div className="text-xs text-sidebar-foreground/60">{t(`users.role.${user?.role ?? "cashier"}` as TranslationKey)}</div>
            </div>
            <Button size="icon" variant="ghost" onClick={handleLogout} title={t("nav.logout")}>
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen flex w-full bg-background">
      <AppSidebar open={open} onClose={() => setOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col">
        <MobileTopBar onOpen={() => setOpen(true)} />
        <main className="flex-1 min-w-0">{children}</main>
      </div>
    </div>
  );
}

function MobileTopBar({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { store } = useStore();
  return (
    <header className="lg:hidden sticky top-0 z-20 bg-background/80 backdrop-blur border-b">
      <div className="px-4 h-14 flex items-center justify-between">
        <button
          onClick={onOpen}
          className="p-2 rounded-lg hover:bg-muted"
          aria-label="Open menu"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        </button>
        <div className="font-semibold">{store?.sidebar?.displayName || store?.name || t("app.name")}</div>
        <div className="w-9" />
      </div>
    </header>
  );
}
