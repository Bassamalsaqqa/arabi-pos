import { useState, type ComponentType, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Globe, LayoutDashboard, ListOrdered, LogOut, Package, PanelLeftClose, PanelLeftOpen, Receipt, Settings, ShoppingCart, SlidersHorizontal, Store as StoreIcon, Tag, Truck, Users, Wallet, BarChart3 } from "lucide-react";
import { SidebarVisibilityProvider, useSidebarVisibility } from "@/app/SidebarVisibility";
import { NavLink } from "@/components/NavLink";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";

interface NavItem {
  to: string;
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  icon: ComponentType<{ className?: string }>;
}

const items: NavItem[] = [
  { to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { to: "/pos", labelKey: "nav.pos", icon: ShoppingCart },
  { to: "/orders", labelKey: "nav.orders", icon: ListOrdered },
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
  const { visible: desktopVisible, hide: hideDesktopSidebar } = useSidebarVisibility();
  const navigate = useNavigate();
  const sidebarSettings = store?.settings?.sidebar ?? store?.sidebar;
  const sidebarName = sidebarSettings?.displayName || store?.name || t("app.name");
  const sidebarTagline = sidebarSettings?.tagline || store?.businessType || t("app.tagline");
  const logoUrl = sidebarSettings?.logoUrl || store?.logoUrl;
  const logoPlaceholder = sidebarSettings?.logoPlaceholder || sidebarSettings?.logoInitials || sidebarName.slice(0, 2).toUpperCase();

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <>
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
          // mobile open vs closed
          open ? "translate-x-0" : dir === "rtl" ? "translate-x-full lg:translate-x-0" : "-translate-x-full lg:translate-x-0",
          // desktop hidden state
          desktopVisible ? "" : "lg:hidden",
        ].join(" ")}
        aria-label="Sidebar"
      >
        <div className="px-5 py-5 flex items-center gap-3 border-b border-sidebar-border">
          <div className="h-11 w-11 rounded-xl bg-gradient-primary flex items-center justify-center shadow-glow overflow-hidden text-primary-foreground font-bold shrink-0">
            {logoUrl ? (
              <img src={logoUrl} alt="" className="h-full w-full object-cover" />
            ) : logoPlaceholder ? (
              <span className="text-sm">{logoPlaceholder}</span>
            ) : (
              <StoreIcon className="h-6 w-6" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-base truncate">{sidebarName}</div>
            <div className="text-xs text-sidebar-muted truncate">{sidebarTagline}</div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="hidden lg:inline-flex h-8 w-8 text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-active shrink-0"
            onClick={hideDesktopSidebar}
            title={t("sidebar.hide")}
            aria-label={t("sidebar.hide")}
          >
            <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
          </Button>
        </div>

        <nav className="flex-1 overflow-y-auto scroll-soft px-3 py-4 space-y-1">
          {items.map((it) => (
            <NavLink
              key={it.to}
              to={it.to}
              end={it.to === "/"}
              onClick={onClose}
              className="group flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-active-foreground transition-colors"
              activeClassName="!bg-sidebar-active !text-sidebar-active-foreground shadow-sm"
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
            className="w-full justify-start gap-2 text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-active"
            onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
          >
            <Globe className="h-4 w-4" />
            {locale === "ar" ? "English" : "العربية"}
          </Button>
          <div className="px-2 py-2 flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-sidebar-active flex items-center justify-center font-semibold">
              {user?.name?.[0] ?? "?"}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{user?.name}</div>
              <div className="text-xs text-sidebar-muted">{t(`users.role.${user?.role ?? "cashier"}` as TranslationKey)}</div>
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

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SidebarVisibilityProvider>
      <AppShellInner>{children}</AppShellInner>
    </SidebarVisibilityProvider>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { visible, show } = useSidebarVisibility();
  const { t } = useI18n();
  const location = useLocation();
  const onPos = location.pathname.startsWith("/pos");
  return (
    <div className="min-h-screen flex w-full bg-background">
      <AppSidebar open={open} onClose={() => setOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col">
        <MobileTopBar onOpen={() => setOpen(true)} />
        <main className="flex-1 min-w-0">{children}</main>
      </div>
      {!visible && (
        <Button
          onClick={show}
          size="icon"
          variant="secondary"
          title={t("sidebar.show")}
          aria-label={t("sidebar.show")}
          className="hidden lg:inline-flex fixed top-4 start-4 z-50 h-10 w-10 rounded-full shadow-lg border bg-card hover:bg-muted"
        >
          <PanelLeftOpen className="h-5 w-5 rtl:rotate-180" />
        </Button>
      )}
      {!onPos && (
        <Button
          asChild
          className="fixed bottom-6 end-6 z-40 h-14 ps-5 pe-6 rounded-full shadow-glow bg-gradient-primary gap-2 text-base font-bold"
          title={t("pos.quickAccess")}
        >
          <Link to="/pos">
            <ShoppingCart className="h-5 w-5" />
            <span className="hidden sm:inline">{t("pos.quickAccess")}</span>
          </Link>
        </Button>
      )}
    </div>
  );
}

function MobileTopBar({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const { store } = useStore();
  const sidebarSettings = store?.settings?.sidebar ?? store?.sidebar;
  return (
    <header className="lg:hidden sticky top-0 z-20 bg-background/80 backdrop-blur border-b">
      <div className="px-4 h-14 flex items-center justify-between gap-2">
        <button
          onClick={onOpen}
          className="p-2 rounded-lg hover:bg-muted"
          aria-label="Open menu"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
        </button>
        <div className="font-semibold flex-1 truncate text-center">{sidebarSettings?.displayName || store?.name || t("app.name")}</div>
        <Button asChild size="sm" className="bg-gradient-primary gap-1.5 h-9">
          <Link to="/pos">
            <ShoppingCart className="h-4 w-4" />
            <span className="text-xs font-semibold">{t("nav.pos")}</span>
          </Link>
        </Button>
      </div>
    </header>
  );
}

