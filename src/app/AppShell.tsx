import { useState, type ComponentType, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, ListOrdered, LogOut, Package, PackageCheck, Receipt, Settings, ShoppingCart, SlidersHorizontal, Store as StoreIcon, Tag, Truck, Users, Wallet, BarChart3, Repeat2, ClipboardList, ArrowLeftRight } from "lucide-react";
import { SidebarVisibilityProvider, useSidebarVisibility } from "@/app/SidebarVisibility";
import { TopBarSlotProvider } from "@/app/TopBarSlot";
import { AppTopBar } from "@/components/layout/AppTopBar";
import { NavLink } from "@/components/NavLink";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { hasAbility, routeAbilities, type AppAbility } from "@/app/abilities";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { StaffSwitchDialog } from "@/features/auth/StaffSwitchDialog";

interface NavItem {
  to: string;
  labelKey: Parameters<ReturnType<typeof useI18n>["t"]>[0];
  icon: ComponentType<{ className?: string }>;
  ability?: AppAbility;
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
      { to: "/pos", labelKey: "nav.pos", icon: ShoppingCart, ability: routeAbilities["/pos"] },
      { to: "/orders", labelKey: "nav.orders", icon: ListOrdered, ability: routeAbilities["/orders"] },
    ],
  },
  {
    labelKey: "nav.group.catalog",
    items: [
      { to: "/categories", labelKey: "nav.categories", icon: Tag, ability: routeAbilities["/categories"] },
      { to: "/products", labelKey: "nav.products", icon: Package, ability: routeAbilities["/products"] },
      { to: "/modifiers", labelKey: "nav.modifiers", icon: SlidersHorizontal, ability: routeAbilities["/modifiers"] },
    ],
  },
  {
    labelKey: "nav.group.operations",
    items: [
      { to: "/cash-sessions", labelKey: "nav.cashSessions", icon: Wallet, ability: routeAbilities["/cash-sessions"] },
      { to: "/expenses", labelKey: "nav.expenses", icon: Receipt, ability: routeAbilities["/expenses"] },
      { to: "/supplier-bills", labelKey: "nav.supplierBills", icon: Truck, ability: routeAbilities["/supplier-bills"] },
      { to: "/purchase-orders", labelKey: "nav.purchaseOrders", icon: PackageCheck, ability: routeAbilities["/purchase-orders"] },
      { to: "/inventory-transfers", labelKey: "nav.inventoryTransfers", icon: ArrowLeftRight, ability: routeAbilities["/inventory-transfers"] },
      { to: "/customer-debts", labelKey: "nav.customerDebts", icon: Users, ability: routeAbilities["/customer-debts"] },
    ],
  },
  {
    labelKey: "nav.group.insights",
    items: [
      { to: "/reports", labelKey: "nav.reports", icon: BarChart3, ability: routeAbilities["/reports"] },
    ],
  },
  {
    labelKey: "nav.group.admin",
    items: [
      { to: "/stock-counts", labelKey: "nav.stockCounts", icon: ClipboardList, ability: routeAbilities["/stock-counts"] },
      { to: "/settings", labelKey: "nav.settings", icon: Settings, ability: routeAbilities["/settings"] },
      { to: "/users", labelKey: "nav.users", icon: Users, ability: routeAbilities["/users"] },
    ],
  },
];

export function AppSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, dir } = useI18n();
  const { logout, user, abilities } = useAuth();
  const { store } = useStore();
  const { visible: desktopVisible } = useSidebarVisibility();
  const navigate = useNavigate();
  const [staffOpen, setStaffOpen] = useState(false);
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
          "fixed start-0 top-0 z-40 h-screen w-60 shrink-0 lg:sticky",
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
        </div>

        

        <nav className="flex-1 overflow-y-auto scroll-soft px-3 py-4 space-y-5">
          {groups.map((group) => ({ ...group, items: group.items.filter((item) => hasAbility(abilities, item.ability)) }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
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
            <Button size="icon" variant="ghost" onClick={() => setStaffOpen(true)} title={t("staff.title")} className="text-sidebar-muted hover:text-sidebar-active-foreground hover:bg-sidebar-accent">
              <Repeat2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </aside>
      <StaffSwitchDialog open={staffOpen} onClose={() => setStaffOpen(false)} />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SidebarVisibilityProvider>
      <TopBarSlotProvider>
        <AppShellInner>{children}</AppShellInner>
      </TopBarSlotProvider>
    </SidebarVisibilityProvider>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const { abilities } = useAuth();
  const onPos = location.pathname.startsWith("/pos");
  const canSell = hasAbility(abilities, "pos.sell");
  return (
    <div className="min-h-screen flex w-full bg-background">
      <AppSidebar open={open} onClose={() => setOpen(false)} />
      <div className="flex-1 min-w-0 flex flex-col h-screen">
        <NetworkStatusBanner />
        <AppTopBar onOpenMobileSidebar={() => setOpen(true)} />
        <main className="flex-1 min-w-0 min-h-0 overflow-auto">{children}</main>
      </div>
      {!onPos && canSell && (
        <AnimatedButton
          variant="shine"
          size="lg"
          onClick={() => navigate("/pos")}
          title={t("pos.quickAccess")}
          className="fixed bottom-6 end-6 z-40 !rounded-full !px-6 shadow-glow gap-2"
        >
          <ShoppingCart className="h-5 w-5 inline-block me-2 align-[-3px]" aria-hidden="true" />
          <span className="hidden sm:inline">{t("pos.quickAccess")}</span>
        </AnimatedButton>
      )}
    </div>
  );
}

