import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHoldTicket } from "./hooks/useHoldTicket";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ticketScope } from "@/services/ticketStorage";
import { scanEvent } from "@/hooks/useScannerGuard";
import { toWesternDigits } from "@/utils/numbers";
import { catalogName } from "@/utils/catalog";
import type { Order, Product } from "@/types";
import { CartPanel } from "./components/CartPanel";
import { CategoryRail } from "./components/CategoryRail";
import { HeldCartsDialog } from "./components/HeldCartsDialog";
import { ModifierDialog } from "./components/ModifierDialog";
import { OpenSessionDialog } from "./components/OpenSessionDialog";
import { PosTopBarActions } from "./components/PosTopBarActions";
import { ProductGrid } from "./components/ProductGrid";
import { ReceiptDialog } from "./components/ReceiptDialog";
import { RecoveryDialog } from "./components/RecoveryDialog";
import { usePosCart } from "./hooks/usePosCart";
import { usePosCheckout } from "./hooks/usePosCheckout";
import { usePosShortcuts } from "./hooks/usePosShortcuts";
import { cartDiscount, cents, lineUnitPrice } from "./utils/cart";
import { buildCatalog, lineAvailable, normalizeSearch, reviewLine } from "./utils/catalog";
import "./till.css";

export default function PosPage() {
  const { user, selectedStore, register } = useAuth();
  if (!user || !selectedStore) return null;
  const scope = ticketScope(selectedStore.id, user.id, register?.id);
  return <Till key={scope} scope={scope} userId={user.id} storeId={selectedStore.id} />;
}

const emptyProducts: Product[] = [];

function Till({ scope, storeId, userId }: { scope: string; storeId: string; userId: string }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();
  const { user, register } = useAuth();
  const { store } = useStore();
  const network = useNetworkStatus();
  const qc = useQueryClient();
  const categoryQuery = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const productQuery = useQuery({ queryKey: ["products", "pos", storeId], queryFn: () => api.products.list({ active: "active", till: true }) });
  const products = productQuery.data ?? emptyProducts;
  const catalog = useMemo(() => buildCatalog(products), [products]);
  const modifiers = useQuery({
    queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list(),
    enabled: products.some(p => p.modifierGroupIds.length > 0),
  });
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current(), staleTime: 0, retry: 1 });
  const session = shift.data;
  const registers = useQuery({ queryKey: ["registers"], queryFn: api.staffAccess.listRegisters, staleTime: 0 });
  const needsRegister = !!session && !!registers.data?.length && !registers.data.some(device => device.active && device.id === register?.id);
  const ready = !!session && registers.isSuccess && !needsRegister && !!store && !shift.isError;
  const heldCount = useQuery({ queryKey: ["held-orders", "count"], queryFn: api.heldOrders.count, staleTime: 0 });
  const [activeCategoryId, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const [heldOpen, setHeldOpen] = useState(false);
  const held = useQuery({ queryKey: ["held-orders", "list"], queryFn: api.heldOrders.list, enabled: heldOpen, staleTime: 0 });
  const [lastReceipt, setLastReceipt] = useState<Order | null>(null);
  const [approval, setApproval] = useState<"checkout" | "hold" | null>(null);
  const [scans, setScans] = useState(0);
  const [ticketOpen, setTicketOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const ticketButton = useRef<HTMLButtonElement>(null);
  const cart = usePosCart(scope, session?.id, store?.settings?.payments);
  const focusSearch = () => {
    setTicketOpen(false);
    requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
  };
  const checkout = usePosCheckout(scope, userId, session?.id, (order, clear) => {
    if (store?.settings?.receipt.enabled !== false) setLastReceipt(order);
    else {
      toast.success(t("pos.saleCompleted"));
      focusSearch();
    }
    if (clear) cart.clearCart();
    setTicketOpen(false);
  });

  const hold = useHoldTicket(scope, cart, focusSearch);

  const resume = useMutation({
    networkMode: "always",
    mutationFn: (id: string) => api.heldOrders.getById(id),
    onSuccess: order => {
      if (cart.lines.length) { toast.error(t("pos.existingDraft")); return; }
      const lines = order.items.map(item => {
        const product = catalog.byId.get(item.productId);
        return {
          key: item.id, quantity: item.quantity, discount: item.discount, modifiers: item.modifiers,
          product: {
            id: item.productId, storeId, categoryId: "", active: false, modifierGroupIds: [],
            ...product, name: item.name, nameAr: item.nameAr, price: item.unitPrice, unit: item.unit,
          },
        };
      });
      cart.restoreSnapshot({
        lines, heldOrderId: order.id, heldLabel: order.ticketLabel, note: order.note, customerId: order.customerId,
        orderDiscount: order.orderDiscount, paymentMethod: order.paymentMethod, cashReceived: 0, changeDue: 0, payments: [],
      });
      setTicketOpen(true);
      setHeldOpen(false);
      toast.success(t("pos.cartResumed"));
    },
    onError: () => { void held.refetch(); toast.error(t("pos.held.unavailable")); },
  });
  const cancel = useMutation({
    networkMode: "always",
    mutationFn: api.heldOrders.cancel,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["held-orders"] }),
    onError: () => toast.error(t("common.error")),
  });
  const openSession = useMutation({
    networkMode: "always",
    mutationFn: ({ openingFloat, note }: { openingFloat: number; note?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: userId, notes: note }),
    onSuccess: opened => {
      qc.setQueryData(["session", "current"], opened.status === "open" ? opened : null);
      void qc.invalidateQueries({ queryKey: ["session"] });
      toast.success(t(opened.status === "open" ? "session.opened" : "session.closed"));
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: ["session"] });
      void qc.invalidateQueries({ queryKey: ["registers"] });
      toast.error(t("pos.checkRegister"));
    },
  });

  const filteredProducts = useMemo(() => {
    const term = normalizeSearch(search);
    if (term) return products.filter(p => catalog.search.get(p.id)?.includes(term));
    return activeCategoryId ? products.filter(p => p.categoryId === activeCategoryId) : products;
  }, [products, catalog, activeCategoryId, search]);
  const busy = !ready || checkout.busy || !!checkout.pending || checkout.corrupt || hold.isPending || hold.unresolved || hold.corrupt || cart.stale || resume.isPending || !!approval;
  const changes = cart.lines.flatMap(line => {
    const product = catalog.byId.get(line.product.id);
    const problem = reviewLine(line, product, cart.lines);
    if (!product) return [{ line, next: line, unavailable: true }];
    let missing = false;
    const updated = line.modifiers.map(mod => {
      const option = modifiers.data?.find(g => g.id === mod.groupId)?.options.find(o => o.id === mod.optionId);
      if (!option) { missing = true; return mod; }
      return { ...mod, priceDelta: option.priceDelta, name: option.name, nameAr: option.nameAr };
    });
    const next = { ...line, product, modifiers: updated };
    return problem || missing || updated.some((m, i) => m.priceDelta !== line.modifiers[i].priceDelta)
      ? [{ line, next, unavailable: missing || problem === "unavailable" }] : [];
  });
  const blocked = busy || scans > 0 || !productQuery.isSuccess || checkout.reviewPrice || changes.length > 0
    || cart.sessionChanged || cart.storageFailed || network.status === "offline"
    || cart.lines.some(line => line.product.modifierGroupIds.length) && !modifiers.isSuccess;
  const canComplete = cart.canComplete && !blocked;

  // The scanner can read another label while a required choice is on screen.
  const options = useRef<{ done: Promise<void>; resolve: () => void }>();
  const closeOptions = () => {
    setModifierProduct(null);
    requestAnimationFrame(() => {
      options.current?.resolve();
      options.current = undefined;
      searchInputRef.current?.focus({ preventScroll: true });
    });
  };
  const onProductClick = (product: Product) => {
    if (busy || modifierProduct || !session) return;
    if (cart.locked || cart.paidCash) { toast.error(t("pos.countedPayment")); return; }
    if (!lineAvailable(product, cart.lines, 1)) { toast.error(t("pos.stock.out")); return; }
    if (product.modifierGroupIds.length) {
      if (!modifiers.data) { void modifiers.refetch(); toast.error(t("common.loading")); return; }
      let resolve!: () => void;
      const done = new Promise<void>(finish => { resolve = finish; });
      options.current = { done, resolve };
      setModifierProduct(product);
      return done;
    }
    cart.addProduct(product);
  };
  const scanQueue = useRef(Promise.resolve());
  const active = useRef(true);
  const choose = useRef(onProductClick);
  choose.current = onProductClick;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; options.current?.resolve(); };
  }, []);
  const handleScanCode = (text: string) => {
    const code = toWesternDigits(text).trim();
    if (!code || !session || busy) return;
    setScans(n => n + 1);
    const match = catalog.codes.get(code.toLowerCase());
    setSearch("");
    scanQueue.current = scanQueue.current.then(async () => {
      if (options.current) await options.current.done;
      if (!active.current) return;
      const item = match === undefined ? await api.products.findByCode(code) : match;
      if (!active.current) return;
      if (item && item.storeId === storeId) {
        if (!catalog.byId.has(item.id)) void productQuery.refetch();
        if (options.current) await options.current.done;
        if (active.current) await choose.current(item);
      } else {
        setSearch(code);
        if (match === null) toast.warning(t("pos.scan.multiple"));
        else toast.error(t("pos.scan.notFound"));
      }
    }).catch(() => { if (active.current) toast.error(t("common.loadError")); })
      .finally(() => { if (active.current) setScans(n => n - 1); });
  };
  const scan = useRef(handleScanCode);
  scan.current = handleScanCode;
  useEffect(() => {
    const receive = (event: Event) => scan.current((event as CustomEvent<string>).detail);
    window.addEventListener(scanEvent, receive);
    return () => window.removeEventListener(scanEvent, receive);
  }, []);
  const discount = cartDiscount(cart.lines, cart.orderDiscount);
  const limit = store?.settings?.operations.permissionMode === "cashier_self_service" ? store.settings.discounts?.cashierMaxPercent ?? 10 : 0;
  const needsApproval = user?.role === "cashier" && cents(discount) * 100 > cents(cart.subtotal) * limit;
  const requestComplete = () => {
    if (!canComplete) return;
    if (needsApproval) setApproval("checkout");
    else checkout.submit(cart.snapshot);
  };
  const openHeld = () => {
    if (cart.lines.length) { toast.error(t("pos.existingDraft")); return; }
    if (!busy) setHeldOpen(true);
  };
  usePosShortcuts({
    focusSearch, openHeldOrders: openHeld, clearSearch: () => setSearch(""),
    completeSale: () => {
      if (ticketButton.current?.offsetWidth && !ticketOpen) setTicketOpen(true);
      else requestComplete();
    },
  });

  return (
    <div className="pos-canvas">
      <PosTopBarActions open={!!session} />
      <RecoveryDialog checkout={checkout} />
      {scans > 0 && <div className="sr-only" role="status">{t("pos.scan.lookup")}</div>}
      {shift.isError || registers.isError || productQuery.isError || categoryQuery.isError || modifiers.isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-2">
          {t("common.loadError")}
          <Button variant="outline" onClick={() => {
            for (const query of [shift, registers, productQuery, categoryQuery, modifiers]) if (query.isError) void query.refetch();
          }}>{t("common.retry")}</Button>
        </div>
      ) : (!store || shift.isPending || registers.isPending || productQuery.isPending) && <p className="p-2 text-center" role="status">{t("common.loading")}</p>}
      {hold.unresolved && <Dialog open>
        <DialogContent className="[&>[data-popup-close]]:hidden">
          <DialogHeader>
            <DialogTitle>{t("pos.pendingHold")}</DialogTitle>
            <DialogDescription>{t("pos.pendingHoldHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button disabled={hold.isPending} onClick={async () => { await network.retry(); hold.submit(); }}>{t("common.retry")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {cart.stale && <div role="alert" className="flex items-center justify-center gap-3 p-2">
        {t("pos.otherTab")} <Button onClick={() => window.location.reload()}>{t("pos.reload")}</Button>
      </div>}
      {(cart.storageFailed || hold.corrupt) && <p role="alert">{t("pos.storageFailed")}</p>}
      {cart.sessionChanged && <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-2">
        {t("pos.sessionChanged")}
        <Button variant="outline" disabled={cart.locked || cart.paidCash} onClick={cart.acceptSession}>{t("pos.resumeShift")}</Button>
      </div>}
      {productQuery.isSuccess && (changes.length > 0 || checkout.reviewPrice) && <div role="alert" className="max-h-32 overflow-y-auto bg-muted p-2 text-sm">
        <strong>{t("pos.changedPrice")}</strong>
        {changes.map(({ line, next, unavailable }) => <div key={line.key}>
          {catalogName(line.product, locale)} · {unavailable ? t("pos.held.unavailable") : <>{money(lineUnitPrice(line))} ← {money(lineUnitPrice(next))}</>}
        </div>)}
        <Button variant="outline" disabled={cart.locked || cart.paidCash || changes.some(c => c.unavailable)} onClick={() => {
          cart.acceptPrices(cart.lines.map(l => changes.find(c => c.line.key === l.key)?.next ?? l));
          checkout.dismissReview();
        }}>{t("pos.usePrices")}</Button>
      </div>}
      <div className="till-switch" role="group" aria-label={locale === "ar" ? "شاشة البيع" : "Sale view"}>
        <button type="button" aria-pressed={!ticketOpen} onClick={focusSearch}>{t("nav.products")}</button>
        <button type="button" ref={ticketButton} aria-pressed={ticketOpen} onClick={() => setTicketOpen(true)} data-testid="show-ticket">
          {locale === "ar" ? "الفاتورة" : "Ticket"} ({cart.lines.length}) · <bdi>{money(cart.total)}</bdi>
        </button>
      </div>
      <div className="till-workspace" data-pane={ticketOpen ? "ticket" : "products"}>
        <CategoryRail categories={categoryQuery.data ?? []} products={products} activeCategoryId={activeCategoryId} onSelect={setCategory} />
        <ProductGrid categoryId={activeCategoryId} products={filteredProducts} search={search} onSearchChange={setSearch} onProductClick={onProductClick}
          onScanCode={handleScanCode} searchInputRef={searchInputRef} money={money} />
        <CartPanel cart={{ ...cart, canComplete }} acceptTender={!blocked && cart.total > 0 && cart.lines.length <= 200} busy={busy || scans > 0} heldCount={heldCount.data} onResume={openHeld} onComplete={requestComplete}
          onHold={() => {
            if (blocked || !cart.lines.length || cart.locked || cart.paidCash || !cart.enabled.length) return;
            if (needsApproval) setApproval("hold");
            else hold.submit(undefined);
          }}
          onClear={() => { cart.clearCart(); checkout.dismissReview(); focusSearch(); toast.success(t("pos.cartVoided")); }} />
      </div>
      {modifierProduct && <ModifierDialog product={modifierProduct} groups={modifiers.data ?? []} onClose={closeOptions}
        onConfirm={choices => { cart.addProduct(modifierProduct, choices); closeOptions(); }} />}
      {heldOpen && !held.isSuccess && <Dialog open onOpenChange={setHeldOpen}>
        <DialogContent>
          <DialogTitle>{t("pos.heldCarts")}</DialogTitle>
          {held.isError ? <Button onClick={() => void held.refetch()}>{t("common.retry")}</Button> : <p role="status">{t("common.loading")}</p>}
        </DialogContent>
      </Dialog>}
      {heldOpen && held.isSuccess && <HeldCartsDialog open heldCarts={held.data ?? []} onClose={() => setHeldOpen(false)}
        onResume={id => { if (!resume.isPending) resume.mutate(id); }} onCancel={id => { if (!cancel.isPending) cancel.mutate(id); }} />}
      {approval && <ManagerApprovalDialog action="pos.discount" summary={[t("pos.discount"), money(discount)].join(" · ")} onClose={() => setApproval(null)}
        onApproved={grant => {
          setApproval(null);
          if (approval === "hold") hold.submit(grant.token);
          else if (cart.canComplete) checkout.submit(cart.snapshot, grant.token);
        }} />}
      {needsRegister && !checkout.pending && !hold.unresolved && <OpenSessionDialog open onClose={() => navigate("/cash-sessions")} />}
      {shift.isSuccess && !session && !checkout.pending && !hold.unresolved && !shift.isFetching && <OpenSessionDialog open onClose={() => navigate("/cash-sessions")}
        submitting={openSession.isPending} onSubmit={(openingFloat, note) => openSession.mutate({ openingFloat, note })} />}
      {lastReceipt && store && <ReceiptDialog key={lastReceipt.id} order={lastReceipt} autoPrint={store?.settings?.receipt.autoPrint ?? false}
        onClose={() => { setLastReceipt(null); focusSearch(); }} />}
    </div>
  );
}
