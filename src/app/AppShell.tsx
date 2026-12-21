import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeftRight, BarChart3, ClipboardList, LayoutDashboard, ListOrdered, LogOut, Menu, Monitor, Package,
  PackageCheck, Receipt, Repeat2, Settings, ShoppingCart, SlidersHorizontal, Tag, Truck, Users, Wallet,
  type LucideIcon,
} from "lucide-react";
import { SidebarVisibilityProvider, useSidebarVisibility } from "@/app/SidebarVisibility";
import { TopBarSlotProvider } from "@/app/TopBarSlot";
import { AppTopBar } from "@/components/layout/AppTopBar";
import { HeaderBranchSwitcher } from "@/components/layout/HeaderBranchSwitcher";
import { NavLink } from "@/components/NavLink";
import { LangSwitch } from "@/components/LangSwitch";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { hasAbility, routeAbilities } from "@/app/abilities";
import { useSavedTender } from "@/hooks/useTenderRecord";
import { AccessNotice } from "@/components/AccessNotice";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { ScanFeedbackContext, useScannerGuard } from "@/hooks/useScannerGuard";
import { OpenSessionDialog } from "@/features/pos/components/OpenSessionDialog";
import { catalogName } from "@/utils/catalog";
import { StaffSwitchDialog } from "@/features/auth/StaffSwitchDialog";

type Destination = "/" | keyof typeof routeAbilities;
type Item = [Destination, TranslationKey, LucideIcon];
type Group = [TranslationKey, Item[]];

const counter: Item[] = [
  ["/pos", "nav.sales", ShoppingCart],
  ["/orders", "nav.receipts", ListOrdered],
  ["/cash-sessions", "nav.drawer", Wallet],
];
const groups: Group[] = [
  ["nav.group.workspace", [
    ["/", "nav.dashboard", LayoutDashboard], ...counter,
  ]],
  ["nav.money", [
    ["/reports", "nav.reports", BarChart3], ["/customer-debts", "nav.customerDebts", Users],
    ["/expenses", "nav.expenses", Receipt], ["/supplier-bills", "nav.supplierBills", Truck],
  ]],
  ["nav.group.catalog", [
    ["/products", "nav.products", Package], ["/categories", "nav.categories", Tag],
    ["/modifiers", "nav.modifiers", SlidersHorizontal],
  ]],
  ["nav.stock", [
    ["/stock-counts", "nav.stockCounts", ClipboardList], ["/purchase-orders", "nav.purchaseOrders", PackageCheck],
    ["/inventory-transfers", "nav.inventoryTransfers", ArrowLeftRight],
  ]],
  ["nav.team", [
    ["/users", "nav.users", Users], ["/settings", "nav.settings", Settings],
  ]],
];

function ShopLinks({ onClose }: { onClose?: () => void }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const { abilities, user, register } = useAuth();
  const sidebar = store?.settings?.sidebar ?? store?.sidebar;
  const name = (locale === "ar" && store?.nameAr && (!sidebar?.displayName || sidebar.displayName === store.name) ? store.nameAr : sidebar?.displayName || store?.name) || t("app.name");
  const tagline = sidebar?.tagline || store?.businessType;
  const logo = sidebar?.logoUrl || store?.logoUrl;
  const initials = sidebar?.logoPlaceholder || sidebar?.logoInitials || name.slice(0, 2).toUpperCase();
  const permitted = ([to]: Item) => to === "/" ? hasAbility(abilities, "reports.read") : hasAbility(abilities, routeAbilities[to]);
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-sidebar-border p-4 pe-10 xl:pe-4">
        <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-sidebar-primary font-semibold text-sidebar-primary-foreground">
          {logo ? <img src={logo} alt="" className="size-full object-contain" /> : initials}
        </div>
        <div className="min-w-0">
          <div className="truncate text-base font-bold">{name}</div>
          {tagline && <div className="truncate text-xs text-sidebar-muted">{tagline}</div>}
        </div>
      </div>
      <nav aria-label={t("nav.sidebar")} className="scroll-soft min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
        {onClose && <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-card px-2 text-foreground">
          <HeaderBranchSwitcher />
          <LangSwitch />
          <SunMoonSwitch />
        </div>}
        {groups.map(([label, items]) => {
          const visible = items.filter(permitted);
          if (!visible.length) return null;
          return <div key={label}>
            <div className="px-3 pb-1 text-xs font-semibold text-sidebar-muted">{t(label)}</div>
            {visible.map(([to, text, Icon]) =>
              <NavLink key={to} to={to} end={to === "/"} onClick={onClose}
                className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-[15px] font-medium hover:bg-sidebar-accent"
                activeClassName="bg-sidebar-active font-bold text-sidebar-active-foreground hover:bg-sidebar-active">
                <Icon aria-hidden className="size-[18px] shrink-0" />
                {t(text)}
              </NavLink>)}
          </div>;
        })}
      </nav>
      <div className="flex items-center gap-2 border-t border-sidebar-border p-4">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{user?.name}</div>
          <div className="truncate text-sm text-sidebar-muted">
            {t(`users.role.${user?.role ?? "cashier"}` as TranslationKey)}{register && " · " + register.name}
          </div>
        </div>
      </div>
    </>
  );
}

function Workspace({ children }: { children: ReactNode }) {
  const { warning, warn, onFocus } = useScannerGuard();
  const { visible } = useSidebarVisibility();
  const { t, dir, locale } = useI18n();
  const { logout, abilities, user, register, selectedStore } = useAuth();
  const { failed, refresh } = useStore();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState<"staff" | "register">();
  const show = (target: "staff" | "register") => { setOpen(false); setSwitching(target); };
  const sell = hasAbility(abilities, "pos.sell");
  const signOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };
  const feedback = warning && (
    <div key={warning.id} role="alert" aria-atomic="true" className="shrink-0 border-s-4 border-destructive bg-muted px-2 text-center text-sm font-semibold text-foreground">
      {t(warning.key)}
    </div>
  );
  return (
    <div className="flex h-dvh w-full bg-background" onFocusCapture={onFocus}>
      {visible && <aside className="hidden w-56 shrink-0 flex-col border-e border-sidebar-border bg-sidebar text-sidebar-foreground xl:flex" aria-label={t("nav.sidebar")}>
        <ShopLinks />
      </aside>}
      <div className="flex min-w-0 flex-1 flex-col">
        <NetworkStatusBanner />
        <AccessNotice />
        <PaymentNotice />
        <AppTopBar onStaff={() => show("staff")} onRegister={() => show("register")} onLogout={signOut} />
        <Sheet open={open} onOpenChange={setOpen}>
          <header className="flex shrink-0 flex-col border-b bg-card min-[600px]:flex-row min-[600px]:items-center xl:hidden">
            {selectedStore && <div data-testid="counter-identity"
              className="flex min-w-0 items-center gap-1.5 px-3 pt-1 text-xs text-muted-foreground min-[600px]:max-w-[42%] min-[600px]:pt-0 md:text-sm">
              <bdi className="truncate font-semibold text-foreground">{catalogName(selectedStore, locale)}</bdi>
              {register && <>· <bdi className="max-w-24 truncate">{register.code}</bdi></>}
              · <bdi className="truncate">{user?.name}</bdi>
            </div>}
            <nav aria-label={t("nav.group.workspace")} className="flex min-w-0 flex-1 gap-1 px-1 py-1">
            {sell && counter.map(([to, key, Icon]) =>
              <NavLink key={to} to={to} className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg font-semibold hover:bg-muted"
                activeClassName="bg-primary/10 text-primary">
                <Icon aria-hidden className="hidden size-5 min-[430px]:block" />{t(key)}
              </NavLink>)}
            <SheetTrigger asChild>
              <Button variant="ghost" className="min-w-0 flex-1 gap-1 px-1 text-base"><Menu />{t("nav.more")}</Button>
            </SheetTrigger>
            </nav>
          </header>
          <SheetContent side={dir === "rtl" ? "right" : "left"} aria-describedby={undefined}
            className="flex h-dvh w-[min(90vw,360px)] flex-col gap-0 border-none bg-sidebar p-0 text-sidebar-foreground">
            <SheetTitle className="sr-only">{t("nav.sidebar")}</SheetTitle>
            <ShopLinks onClose={() => setOpen(false)} />
            <div className="flex flex-wrap justify-between gap-1 bg-card p-2 text-foreground">
              {sell && <Button variant="ghost" onClick={() => show("staff")}><Repeat2 />{t("staff.changeEmployee")}</Button>}
              {sell && register && <Button variant="ghost" onClick={() => show("register")}><Monitor />{t("team.changeDevice")}</Button>}
              <Button variant="ghost" onClick={signOut}><LogOut />{t("nav.logout")}</Button>
            </div>
          </SheetContent>
        </Sheet>
        <main className="min-h-0 min-w-0 flex-1 overflow-auto">
          {failed ? <div role="alert" className="grid h-full place-content-center justify-items-center gap-3 p-5 text-center">
            {t("auth.unavailable")}
            <Button onClick={() => void refresh().catch(() => undefined)}>{t("common.retry")}</Button>
          </div> : <ScanFeedbackContext.Provider value={warn}>{children}</ScanFeedbackContext.Provider>}
        </main>
        {warning?.host ? createPortal(feedback, warning.host) : feedback}
      </div>
      {switching === "staff" && <StaffSwitchDialog onClose={() => setSwitching(undefined)} />}
      {switching === "register" && <OpenSessionDialog open switching onClose={() => setSwitching(undefined)} />}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <SidebarVisibilityProvider>
      <TopBarSlotProvider>
        <Workspace>{children}</Workspace>
      </TopBarSlotProvider>
    </SidebarVisibilityProvider>
  );
}

function PaymentNotice() {
  const { t } = useI18n();
  const { record, failed } = useSavedTender();
  const { pathname } = useLocation();
  if ((!record && !failed) || pathname === "/cash-sessions") return null;
  return <Link to="/cash-sessions" data-testid="saved-tender-link"
    className="flex min-h-11 shrink-0 items-center justify-center gap-2 border-b bg-card px-3 py-1 text-sm font-semibold text-primary underline underline-offset-4">
    <Wallet className="size-4" />{t(failed ? "pos.storageFailed" : "tender.link")}
  </Link>;
}
