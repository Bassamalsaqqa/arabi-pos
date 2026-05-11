import { Link, useLocation, useNavigate } from "react-router-dom";
import { ChevronDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ThemeToggle } from "@/components/ThemeToggle";
import { HeaderBranchSwitcher } from "@/components/layout/HeaderBranchSwitcher";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useSidebarVisibility } from "@/app/SidebarVisibility";
import { useTopBarSlot } from "@/app/TopBarSlot";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";

const TITLE_MAP: Record<string, TranslationKey> = {
  "/": "nav.dashboard",
  "/pos": "nav.pos",
  "/orders": "nav.orders",
  "/categories": "nav.categories",
  "/products": "nav.products",
  "/modifiers": "nav.modifiers",
  "/cash-sessions": "nav.cashSessions",
  "/reports": "nav.reports",
  "/expenses": "nav.expenses",
  "/supplier-bills": "nav.supplierBills",
  "/customer-debts": "nav.customerDebts",
  "/settings": "nav.settings",
  "/users": "nav.users",
};

interface Props {
  onOpenMobileSidebar: () => void;
}

export function AppTopBar({ onOpenMobileSidebar }: Props) {
  const { t, locale, setLocale } = useI18n();
  const { user, logout, tenant, selectedStore } = useAuth();
  const { store } = useStore();
  const { visible, toggle } = useSidebarVisibility();
  const { actions } = useTopBarSlot();
  const location = useLocation();
  const navigate = useNavigate();

  const titleKey = TITLE_MAP[location.pathname] ?? "app.name";
  const title = t(titleKey);

  const tenantName = tenant ? (locale === "ar" && tenant.nameAr ? tenant.nameAr : tenant.name) : null;
  const branchName = selectedStore
    ? (locale === "ar" && selectedStore.nameAr ? selectedStore.nameAr : selectedStore.name)
    : null;
  const sidebarSettings = store?.settings?.sidebar ?? store?.sidebar;
  const appName = sidebarSettings?.displayName || store?.name || t("app.name");

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <header className="sticky top-0 z-30 bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/65 border-b border-border">
      <div className="px-3 sm:px-4 h-14 flex items-center gap-2">
        {/* Sidebar toggle: mobile opens drawer, desktop collapses sticky sidebar */}
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenMobileSidebar}
          className="lg:hidden text-foreground"
          aria-label={t("sidebar.show")}
        >
          <Menu className="h-5 w-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggle}
          className="hidden lg:inline-flex text-muted-foreground hover:text-foreground"
          title={visible ? t("sidebar.hide") : t("sidebar.show")}
          aria-label={visible ? t("sidebar.hide") : t("sidebar.show")}
        >
          {visible ? (
            <PanelLeftClose className="h-4 w-4 rtl:rotate-180" />
          ) : (
            <PanelLeftOpen className="h-4 w-4 rtl:rotate-180" />
          )}
        </Button>

        {/* Title + tenant/branch */}
        <div className="min-w-0 flex items-center gap-2">
          <h1 className="text-sm sm:text-base font-semibold tracking-tight truncate">{title}</h1>
          {(tenantName || branchName) && (
            <div className="hidden md:flex items-center gap-1.5 ps-3 ms-1 border-s border-border text-xs text-muted-foreground min-w-0">
              <span className="truncate max-w-[140px]" title={tenantName ?? appName}>{tenantName ?? appName}</span>
              {branchName && (
                <>
                  <span className="opacity-50">·</span>
                  <span className="truncate max-w-[140px]" title={branchName}>{branchName}</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Page-specific actions slot */}
        <div className="flex-1 flex items-center justify-end min-w-0 gap-2 overflow-hidden">
          {actions}
        </div>

        {/* Global actions */}
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocale(locale === "ar" ? "en" : "ar")}
            className="h-9 px-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
            title={locale === "ar" ? "English" : "العربية"}
          >
            {locale === "ar" ? "EN" : "ع"}
          </Button>
          <ThemeToggle />
          {location.pathname !== "/pos" && (
            <Button asChild size="sm" className="hidden sm:inline-flex gap-1.5 h-9 ms-1">
              <Link to="/pos">
                <ShoppingCart className="h-4 w-4" />
                <span className="text-xs font-semibold">{t("nav.pos")}</span>
              </Link>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-9 gap-1.5 px-1.5 ms-1" aria-label={user?.name ?? "user"}>
                <div className="h-7 w-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-semibold">
                  {user?.name?.[0]?.toUpperCase() ?? "?"}
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground hidden sm:inline" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                <div className="font-semibold truncate">{user?.name}</div>
                <div className="text-[11px] font-normal text-muted-foreground truncate">{appName}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/settings">{t("nav.settings")}</Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                <LogOut className="h-4 w-4" />
                <span>{t("nav.logout")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
