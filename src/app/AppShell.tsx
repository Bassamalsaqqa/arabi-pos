import { Suspense, useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeftRight, BarChart3, LayoutGrid, ClipboardList, LayoutDashboard, ReceiptText, LogOut, Monitor, Package,
  PackageCheck, Receipt, Repeat2, Settings, ShoppingBasket, SlidersHorizontal, Tag, Truck, Users, Wallet,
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
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useAuth } from "@/app/AuthProvider";
import { BranchSelection } from "@/app/BranchSelection";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { hasAbility, routeAbilities } from "@/app/abilities";
import { useSavedTender } from "@/hooks/useTenderRecord";
import { AccessNotice } from "@/components/AccessNotice";
import { NetworkStatusBanner } from "@/components/NetworkStatusBanner";
import { ScanFeedbackContext, useScannerGuard } from "@/hooks/useScannerGuard";
import { OpenSessionDialog } from "@/features/pos/components/OpenSessionDialog";
import { StaffSwitchDialog } from "@/features/auth/StaffSwitchDialog";

import { useOperatorTextSize } from "@/hooks/useOperatorTextSize";
import "./shop-shell.css";

type Destination = "/" | keyof typeof routeAbilities;
type Item = [Destination, TranslationKey, LucideIcon];
type Group = [TranslationKey, Item[]];

const counter: Item[] = [
  ["/pos", "nav.sales", ShoppingBasket],
  ["/orders", "nav.receipts", ReceiptText],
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

const shortcuts: Item[] = [...counter, ["/products", "nav.products", Package], ["/reports", "nav.reports", BarChart3]];
const settings: Item = ["/settings", "nav.settings", Settings];

function ShopLinks({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { pathname } = useLocation();
  const { visible } = useSidebarVisibility();
  const { t, locale } = useI18n();
  const { abilities, user } = useAuth();
  const permitted = ([to]: Item) => hasAbility(abilities, to === "/" ? "reports.read" : routeAbilities[to]);
  const railLink = ([to, key, Icon]: Item) => (
    <NavLink key={to} to={to} className="rail-task" activeClassName="rail-current">
      <Icon aria-hidden />
      {to === "/settings" ? (locale === "ar" ? "الإعدادات" : "Settings") :
       to === "/reports" ? (locale === "ar" ? "التقارير" : "Reports") : t(key)}
    </NavLink>
  );
  const [directory, setDirectory] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!directory) return;
    const observer = new ResizeObserver(() => {
      const focused = directory.querySelector<HTMLElement>(":focus");
      focused?.scrollIntoView({ block: "nearest" });
    });
    observer.observe(directory);
    return () => observer.disconnect();
  }, [directory]);
  const currentInMore = ![...shortcuts, settings].some(([to]) => to === pathname);
  return <>
    <aside aria-label={t("nav.sidebar")} className="shop-rail" data-collapsed={!visible}>
      <div className="rail-brand">
        <img src="/app-icon.svg" width="46" height="46" alt="" />
        {locale === "ar" ? "عربي" : "Arabi"}
      </div>
      <nav aria-label={t("nav.group.workspace")}>
        {shortcuts.filter(permitted).map(railLink)}
        <DialogTrigger className="rail-task" data-current={currentInMore} data-mobile-current={!counter.some(([to]) => to === pathname)}>
          <LayoutGrid aria-hidden />{t("nav.more")}
        </DialogTrigger>
        {permitted(settings) && railLink(settings)}
      </nav>
      <span className="sr-only">{user?.name}</span>
    </aside>
    <DialogContent ref={setDirectory} className="task-directory max-w-[46rem] gap-3"
      onOpenAutoFocus={event => {
        const current = (event.target as HTMLElement).querySelector<HTMLElement>('a[aria-current="page"]');
        if (current) {
          event.preventDefault();
          current.focus();
          current.scrollIntoView({ block: "nearest" });
        }
      }}>
      <div className="flex min-w-0 flex-wrap items-center gap-2 pe-9">
        <DialogTitle>{t("nav.sidebar")}</DialogTitle>
        <HeaderBranchSwitcher />
        <div className="ms-auto flex"><LangSwitch className="w-28" /><SunMoonSwitch /></div>
      </div>
      <nav className="scroll-soft grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-1.5"
        aria-label={t("nav.sidebar")}>
        {groups.map(([label, items]) => {
          const choices = items.filter(permitted);
          return choices.length > 0 && <section key={label}>
            <h3 className="mb-1.5 text-sm font-bold text-muted-foreground">{t(label)}</h3>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2">
              {choices.map(([to, key, Icon]) => <NavLink key={to} to={to} end onClick={onClose}
                className="flex min-h-12 items-center gap-2 rounded-md bg-muted p-3 font-semibold hover:bg-primary-soft hover:text-primary"
                activeClassName="bg-primary-soft text-primary">
                <Icon className="size-5 shrink-0" aria-hidden />{t(key)}
              </NavLink>)}
            </div>
          </section>;
        })}
      </nav>
      {children}
    </DialogContent>
  </>;
}

function Workspace({ children }: { children: ReactNode }) {
  useOperatorTextSize();
  const { warning, warn, onFocus } = useScannerGuard();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const { logout, abilities, user, register, selectedStore, stores } = useAuth();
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
      <span className="block">{t(warning.key)}</span>{warning.cashCorrection && t("pos.scan.correctCash")}
    </div>
  );
  return (
    <div className="shop-shell flex h-dvh w-full bg-background" onFocusCapture={onFocus}>
      <Dialog open={open} onOpenChange={setOpen}>
        <ShopLinks onClose={() => setOpen(false)}>
          <div className="flex shrink-0 flex-wrap justify-between gap-1 bg-card p-2 text-foreground">
            {sell && <Button variant="ghost" onClick={() => show("staff")}><Repeat2 />{t("staff.changeEmployee")}</Button>}
            {sell && register && <Button variant="ghost" onClick={() => show("register")}><Monitor />{t("team.changeDevice")}</Button>}
            <Button variant="ghost" onClick={signOut}><LogOut className="rtl:rotate-180" />{t("nav.logout")}</Button>
          </div>
        </ShopLinks>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <NetworkStatusBanner />
        <AccessNotice />
        <PaymentNotice />
        <div data-testid="counter-identity" className="shrink-0">
          <AppTopBar onStaff={() => show("staff")} onRegister={() => show("register")} onLogout={signOut} />
          {selectedStore && <header className="mobile-identity shrink-0 items-center gap-1.5 bg-card px-3 py-1 text-sm text-muted-foreground">
            <HeaderBranchSwitcher compact />
            {stores.length > 1 ? <span className="grid min-w-0 max-w-[42%]">
              {register && <bdi className="truncate">{register.code}</bdi>}
              <bdi className="truncate">{user?.name}</bdi>
            </span> : <>
              {register && <>· <bdi className="max-w-24 truncate">{register.code}</bdi></>}
              · <bdi className="truncate">{user?.name}</bdi>
            </>}
          </header>}
        </div>
        <main className="min-h-0 min-w-0 flex-1 overflow-auto">
          {failed ? <div role="alert" className="grid h-full place-content-center justify-items-center gap-3 p-5 text-center">
            {t("auth.unavailable")}
            <Button onClick={() => void refresh().catch(() => undefined)}>{t("common.retry")}</Button>
          </div> : <ScanFeedbackContext.Provider value={warn}>
            {/* Retire the previous till immediately, even if the destination chunk is slow. */}
            <Suspense key={pathname} fallback={<p role="status" className="p-4 text-center">{t("common.loading")}</p>}>
              {children}
            </Suspense>
          </ScanFeedbackContext.Provider>}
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
        <BranchSelection><Workspace>{children}</Workspace></BranchSelection>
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
