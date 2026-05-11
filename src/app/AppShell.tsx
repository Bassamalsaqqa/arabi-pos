import { useState, type ComponentType, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, Check, ChevronsUpDown, Globe, LayoutDashboard, ListOrdered, LogOut, Package, PanelLeftClose, PanelLeftOpen, Receipt, Settings, ShoppingCart, SlidersHorizontal, Store as StoreIcon, Tag, Truck, Users, Wallet, BarChart3 } from "lucide-react";
import { SidebarVisibilityProvider, useSidebarVisibility } from "@/app/SidebarVisibility";
import { NavLink } from "@/components/NavLink";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ThemeToggle";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";

interface NavItem {
  to: string;
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  icon: ComponentType<{ className?: string }>;
}

interface NavGroup {
  labelKey: NavItem["labelKey"];
  items: NavItem[];
}

const groups: NavGroup[] = [
  {
    labelKey: "nav.group.workspace",
    items: [
      { to: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
      { to: "/pos", labelKey: "nav.pos", icon: ShoppingCart },
      { to: "/orders", labelKey: "nav.orders", icon: ListOrdered },
    ],
  },
  {
    labelKey: "nav.group.catalog",
    items: [
      { to: "/categories", labelKey: "nav.categories", icon: Tag },
      { to: "/products", labelKey: "nav.products", icon: Package },
      { to: "/modifiers", labelKey: "nav.modifiers", icon: SlidersHorizontal },
    ],
  },
  {
    labelKey: "nav.group.operations",
    items: [
      { to: "/cash-sessions", labelKey: "nav.cashSessions", icon: Wallet },
      { to: "/expenses", labelKey: "nav.expenses", icon: Receipt },
      { to: "/supplier-bills", labelKey: "nav.supplierBills", icon: Truck },
      { to: "/customer-debts", labelKey: "nav.customerDebts", icon: Users },
    ],
  },
  {
    labelKey: "nav.group.insights",
    items: [
      { to: "/reports", labelKey: "nav.reports", icon: BarChart3 },
    ],
  },
  {
    labelKey: "nav.group.admin",
    items: [
      { to: "/settings", labelKey: "nav.settings", icon: Settings },
      { to: "/users", labelKey: "nav.users", icon: Users },
    ],
  },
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
          <div className="h-11 w-11 rounded-xl bg-sidebar-primary text-sidebar-primary-foreground flex items-center justify-center overflow-hidden font-bold shrink-0 ring-1 ring-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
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
            <div className="text-[11px] uppercase tracking-wider text-sidebar-muted truncate">{sidebarTagline}</div>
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

        <BranchSwitcher />

        <nav className="flex-1 overflow-y-auto scroll-soft px-3 py-4 space-y-5">
          {groups.map((group) => (
            <div key={group.labelKey} className="space-y-1">
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted/80">
                {t(group.labelKey)}
              </div>
              {group.items.map((it) => (
                <NavLink
                  key={it.to}
                  to={it.to}
                  end={it.to === "/"}
                  onClick={onClose}
                  className="group relative flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-active-foreground transition-colors before:absolute before:inset-y-1.5 before:start-0 before:w-[3px] before:rounded-full before:bg-transparent"
                  activeClassName="!bg-sidebar-active !text-sidebar-active-foreground shadow-[var(--shadow-xs)] before:!bg-sidebar-primary"
                >
                  <span className="h-7 w-7 rounded-lg bg-sidebar-accent/40 group-hover:bg-sidebar-accent flex items-center justify-center shrink-0 transition-colors">
                    <it.icon className="h-4 w-4 opacity-90 group-hover:opacity-100" />
                  </span>
                  <span className="truncate">{t(it.labelKey)}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="px-3 py-3 border-t border-sidebar-border space-y-2">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 justify-start gap-2 text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-accent rounded-lg"
              onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
            >
              <Globe className="h-4 w-4" />
              {locale === "ar" ? "English" : "العربية"}
            </Button>
            <ThemeToggle />
          </div>
          <div className="px-2 py-2 flex items-center gap-3 rounded-xl bg-sidebar-accent/40">
            <div className="h-9 w-9 rounded-full bg-sidebar-primary text-sidebar-primary-foreground flex items-center justify-center font-semibold">
              {user?.name?.[0] ?? "?"}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium truncate">{user?.name}</div>
              <div className="text-[10px] uppercase tracking-wider text-sidebar-muted">{t(`users.role.${user?.role ?? "cashier"}` as TranslationKey)}</div>
            </div>
            <Button size="icon" variant="ghost" onClick={handleLogout} title={t("nav.logout")} className="text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-accent">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}

function BranchSwitcher() {
  const { tenant, stores, selectedStore, selectStore } = useAuth();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  if (!tenant) return null;

  const tenantName = locale === "ar" && tenant.nameAr ? tenant.nameAr : tenant.name;
  const branchName = selectedStore
    ? (locale === "ar" && selectedStore.nameAr ? selectedStore.nameAr : selectedStore.name)
    : t("branch.select");

  const handlePick = async (id: string) => {
    if (id === selectedStore?.id) return;
    // Best-effort: clear known POS local caches so the new branch starts clean.
    try {
      const ls = window.localStorage;
      Object.keys(ls).forEach((k) => {
        if (k.startsWith("pos.heldCarts") || k.startsWith("pos.cart") || k.startsWith("pos.favorites")) {
          ls.removeItem(k);
        }
      });
    } catch {
      /* noop */
    }
    await selectStore(id);
    await queryClient.invalidateQueries();
    navigate("/pos");
  };

  if (stores.length <= 1) {
    return (
      <div className="px-4 py-2 border-b border-sidebar-border">
        <div className="flex items-center gap-2 text-xs text-sidebar-muted">
          <Building2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate" title={tenantName}>{tenantName}</span>
        </div>
        <div className="mt-1 text-[11px] text-sidebar-muted/70 truncate" title={branchName}>{branchName}</div>
      </div>
    );
  }

  return (
    <div className="px-3 py-2 border-b border-sidebar-border">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="w-full flex items-center gap-2 rounded-lg px-2 py-2 text-start hover:bg-sidebar-accent transition-colors"
            title={t("branch.switch")}
          >
            <div className="h-8 w-8 rounded-lg bg-sidebar-accent/60 flex items-center justify-center shrink-0">
              <Building2 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[10px] uppercase tracking-wider text-sidebar-muted truncate">{tenantName}</div>
              <div className="text-sm font-semibold truncate">{branchName}</div>
            </div>
            <ChevronsUpDown className="h-3.5 w-3.5 text-sidebar-muted shrink-0" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>{t("branch.switch")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {stores.map((s) => {
            const name = locale === "ar" && s.nameAr ? s.nameAr : s.name;
            const active = s.id === selectedStore?.id;
            return (
              <DropdownMenuItem
                key={s.id}
                onClick={() => handlePick(s.id)}
                className="relative ps-8 pe-2"
              >
                <span className="absolute start-2 top-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center">
                  {active && <Check className="h-4 w-4" />}
                </span>
                <span className="flex-1 truncate text-start">{name}</span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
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
      {!visible && !onPos && (
        <button
          onClick={show}
          title={t("sidebar.show")}
          aria-label={t("sidebar.show")}
          className="hidden lg:flex group fixed top-20 start-0 z-40 items-center gap-1.5 h-10 ps-1.5 pe-2.5 rounded-e-full border border-s-0 border-sidebar-border bg-sidebar text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-accent shadow-md transition-all hover:ps-2 hover:pe-3"
        >
          <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
          <span className="text-[11px] font-medium uppercase tracking-wider opacity-0 max-w-0 overflow-hidden group-hover:opacity-100 group-hover:max-w-[120px] transition-all">
            {t("sidebar.show")}
          </span>
        </button>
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
        <ThemeToggle />
        <Button asChild size="sm" className="gap-1.5 h-9">
          <Link to="/pos">
            <ShoppingCart className="h-4 w-4" />
            <span className="text-xs font-semibold">{t("nav.pos")}</span>
          </Link>
        </Button>
      </div>
    </header>
  );
}

