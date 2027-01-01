import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ReceiptText, Wallet, PauseCircle } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { hasAbility } from "@/app/abilities";
import { useTillBranchGuard } from "@/app/useBranchSelection";
import { useStore } from "@/app/StoreProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { RecordedTenders } from "@/components/RecordedTenders";
import { QuickProduct } from "@/components/QuickProduct";
import { saleReview } from "@/utils/saleReview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHeldOrders } from "./hooks/useHeldOrders";
import { useHoldTicket } from "./hooks/useHoldTicket";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ticketScope } from "@/services/ticketStorage";
import { scanEvent, ScanFeedbackContext } from "@/hooks/useScannerGuard";
import { measuredUnit, readMoney, toWesternDigits } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";
import { catalogName, stockLabel } from "@/utils/catalog";
import { codeKey, matchesCode, resolveScan } from "@/utils/resolveScan";
import type { Order, Product } from "@/types";
import { BarcodeScanDialog } from "./components/BarcodeScanDialog";
import { ScanFeedback } from "./components/ScanFeedback";
import { TicketFeedback } from "./components/TicketFeedback";
import { CartPanel } from "./components/CartPanel";
import { TicketQuantities } from "./ticketQuantities";
import { HeldCartsDialog } from "./components/HeldCartsDialog";
import { ModifierDialog } from "./components/ModifierDialog";
import { OpenSessionDialog } from "./components/OpenSessionDialog";
import { PosTopBarActions } from "./components/PosTopBarActions";
import { ProductGrid, type ClearProductSearch } from "./components/ProductGrid";
import { ReceiptDialog } from "./components/ReceiptDialog";
import { RecoveryDialog } from "./components/RecoveryDialog";
import { usePosCart } from "./hooks/usePosCart";
import { useCashReturn } from "./hooks/useCashReturn";
import { usePosCheckout } from "./hooks/usePosCheckout";
import { usePosShortcuts } from "./hooks/usePosShortcuts";
import { useDiscountApproval } from "./hooks/useDiscountApproval";
import { invalidDiscount, MAX_TICKET_LINES } from "./utils/cart";
import { TicketChanges, type TicketChange } from "./components/TicketChanges";
import { availableQuantity, buildCatalog, currentScanItems, lineAvailable, reviewLine, reviewModifiers, ticketUnits, type BarcodeScan } from "./utils/catalog";
import "./till.css";

export default function PosPage() {
  const { user, selectedStore, register } = useAuth();
  // Choosing a register during opening remounts the keyed till before the response arrives.
  const [openedId, setOpenedId] = useState<string>();
  if (!user || !selectedStore) return null;
  const scope = ticketScope(selectedStore.id, user.id, register?.id);
  return <Till key={scope} scope={scope} userId={user.id} storeId={selectedStore.id}
    openedId={openedId} onOpened={setOpenedId} />;
}

const emptyProducts: Product[] = [];

function needsOptions(product: Product) {
  return product.modifierGroupIds.length > 0 || measuredUnit(product.unit);
}

function Till({ scope, storeId, userId, openedId, onOpened }: {
  scope: string;
  storeId: string;
  userId: string;
  openedId?: string;
  onOpened: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();
  const { user, register, restricted, selectedStore, abilities } = useAuth();
  const { store } = useStore();
  const network = useNetworkStatus();
  const qc = useQueryClient();
  const categoryQuery = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const productQuery = useQuery({ queryKey: ["products", "pos", storeId], queryFn: () => api.products.list({ active: "active", till: true }) });
  const products = productQuery.data ?? emptyProducts;
  const catalog = useMemo(() => buildCatalog(products), [products]);
  const hasModifiers = useMemo(() => products.some(p => p.modifierGroupIds.length > 0), [products]);
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const modifiers = useQuery({
    queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list(),
    enabled: !!modifierProduct?.modifierGroupIds.length || hasModifiers,
  });
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current(), staleTime: 0, retry: 1 });
  const session = shift.data;
  const registers = useQuery({ queryKey: ["registers"], queryFn: api.staffAccess.listRegisters, staleTime: 0 });
  const needsRegister = !!session && !!registers.data?.length && !registers.data.some(device => device.active && device.id === register?.id);
  const loading = !store || shift.isPending || registers.isPending || productQuery.isPending;
  const ready = !!session && registers.isSuccess && !needsRegister && !!store && !shift.isError;
  const heldCount = useQuery({ queryKey: ["held-orders", "count"], queryFn: api.heldOrders.count, staleTime: 0 });
  const [activeCategoryId, setCategory] = useState<string | null>(null);
  const clearSearch = useRef<ClearProductSearch>(null);
  const [editing, setEditing] = useState<TicketChange>();
  const [barcodeChoice, setBarcodeChoice] = useState<{ code: string; items: Product[] }>();
  const acceptBarcode = useRef<(item?: Product) => void>();
  const selectBarcode = (item?: Product) => {
    setBarcodeChoice(undefined);
    acceptBarcode.current?.(item);
    acceptBarcode.current = undefined;
  };
  const [lastReceipt, setLastReceipt] = useState<Order | null>(null);
  const [scans, setScans] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanError, setScanError] = useState<string>();
  const [createCode, setCreateCode] = useState<string>();
  const openScanner = useCallback(() => {
    setScanError(undefined);
    setScannerOpen(true);
  }, []);
  const [pane, setPane] = useState<"products" | "ticket" | "pay">("products");
  const [separatePayment, setSeparatePayment] = useState(false);
  const activePane = pane === "pay" && !separatePayment ? "ticket" : pane;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const ticketButton = useRef<HTMLButtonElement>(null);
  const payButton = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const till = canvas.current;
    const pay = payButton.current;
    if (!till || !pay) return;
    // Some soft keyboards resize only the visual viewport. Leave pinch zoom alone.
    const viewport = window.visualViewport;
    const fit = () => {
      till.style.maxHeight = viewport && viewport.scale === 1 && viewport.height < window.innerHeight
        ? `calc(100% - ${window.innerHeight - viewport.height}px)` : "";
      // The rail changes width at 864px. A portrait tablet has no rail,
      // so available width alone cannot distinguish it from a desktop.
      till.dataset.single = String(window.innerWidth < 864 || till.clientHeight < 472);
      setSeparatePayment(pay.offsetWidth > 0);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(till);
    observer.observe(pay);
    const fitKeyboard = () => {
      fit();
      const field = document.activeElement;
      if (till.style.maxHeight && field?.id === "cash-received" && till.contains(field)) {
        field.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    };
    viewport?.addEventListener("resize", fitKeyboard);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", fitKeyboard);
    };
  }, [restricted]);
  const cart = usePosCart(scope, session?.id, store?.settings?.payments);
  const quantities = useMemo(() => ticketUnits(cart.lines), [cart.lines]);
  const focusSearch = () => {
    setPane("products");
    requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
  };
  const hold = useHoldTicket(scope, cart, focusSearch);
  const limit = store?.settings?.operations.permissionMode === "cashier_self_service" ? store.settings.discounts?.cashierMaxPercent ?? 10 : 0;
  const approval = useDiscountApproval(cart, userId, session?.id, register?.id, user?.role === "cashier" ? limit : undefined, hold.draft);

  const checkout = usePosCheckout(scope, userId, session?.id, (order, clear) => {
    if (store?.settings?.receipt.enabled !== false) setLastReceipt(order);
    else {
      toast.success(t("pos.saleCompleted"));
      focusSearch();
    }
    if (clear) cart.clearCart();
    setPane("products");
  }, cart.clearCart, approval.required, cart.commandId);

  const claims = useHeldOrders(scope, cart, catalog.byId, () => {
    // Another register may have changed the product links or the rules during the hold.
    void qc.invalidateQueries({ queryKey: ["products", "pos", storeId] });
    void qc.invalidateQueries({ queryKey: ["modifierGroups"] });
    setPane("ticket");
  }, () => {
    cart.clearCart();
    checkout.dismissReview();
    focusSearch();
  });
  const openSession = useMutation({
    networkMode: "always",
    mutationFn: ({ openingFloat, note }: { openingFloat: number; note?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: userId, notes: note }),
    onSuccess: opened => {
      qc.setQueryData(["session", "current"], opened.status === "open" ? opened : null);
      void qc.invalidateQueries({ queryKey: ["session"] });
      if (opened.status === "open") onOpened(opened.id);
      else toast.success(t("session.closed"));
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: ["session"] });
      void qc.invalidateQueries({ queryKey: ["registers"] });
      toast.error(t("pos.checkRegister"));
    },
  });

  const reconcileClaim = needsRegister && claims.ended && !!cart.snapshot.heldOrderId;
  const switching = useTillBranchGuard(cart.storageFailed || checkout.corrupt || hold.corrupt
    ? t("pos.storageFailed") : scans ? t("pos.scan.lookup") : undefined);
  const busy = switching || restricted || (!ready && !reconcileClaim) || checkout.busy || !!checkout.pending || checkout.corrupt || hold.isPending || hold.unresolved || hold.corrupt || cart.stale || claims.pending || !!approval.review || !claims.exclusive;
  const discountIssue = invalidDiscount(cart.lines, cart.orderDiscount);
  const groupStatus = modifiers.fetchStatus !== "idle" || modifiers.isPending ? "loading" : modifiers.isError ? "error" : undefined;
  const waitingForOptions = !!groupStatus
    && cart.lines.some(line => catalog.byId.get(line.product.id)?.modifierGroupIds.length);
  // Missing or refreshing catalogue data cannot establish that a saved item is unavailable.
  const catalogVerified = productQuery.isSuccess && productQuery.fetchStatus === "idle" && !waitingForOptions;
  const changes = useMemo(() => !catalogVerified ? [] : cart.lines.flatMap<TicketChange>(line => {
    const product = catalog.byId.get(line.product.id);
    const staleScan = line.scannedCodes?.some(code => {
      const matches = catalog.codes.get(code);
      return matches?.length !== 1 || matches[0].id !== line.product.id;
    }) || line.chosenCodes?.some(code => !catalog.codes.get(code)?.some(candidate => candidate.id === line.product.id));
    const rescan = !!staleScan || (!!line.product.unit && line.product.unit !== product?.unit);
    const problem = rescan ? "unavailable" : reviewLine(line, product, quantities);
    if (!product) return [{ line, next: line, unavailable: true, rescan }];
    const updated = reviewModifiers(line, product, modifiers.data ?? []);
    const next = { ...line, product, modifiers: updated ?? line.modifiers };
    return problem || !updated || updated.some((m, i) => m.priceDelta !== line.modifiers[i].priceDelta)
      ? [{ line, next, rescan, unavailable: problem === "unavailable",
        optionsChanged: !updated && problem !== "unavailable",
        available: !rescan && product.active && product.trackStock ? (product.soldOut ? 0 : product.stockQty ?? undefined) : undefined }] : [];
  }), [catalogVerified, cart.lines, quantities, catalog, modifiers.data]);
  const oversized = cart.lines.length > MAX_TICKET_LINES;
  const needsCorrection = oversized || !!discountIssue || changes.length > 0 || checkout.reviewPrice;
  const customerUnverified = !!cart.customerId && (!cart.customer.isSuccess || cart.customer.fetchStatus !== "idle");
  // Even a rollback to blank cash may have a scanned amount in storage.
  const verifyCash = cart.unconfirmedCash || cart.paidCash || !!cart.priorCashText || !!cart.failedCash?.scanRollback;
  const waitingForVerification = !catalogVerified || claims.current.fetchStatus !== "idle" || (!claims.valid && !claims.ended)
    || (verifyCash && (customerUnverified || shift.fetchStatus !== "idle" || registers.fetchStatus !== "idle"));
  const reviewRequired = waitingForVerification || needsCorrection;
  const temporarilyBlocked = busy || scans > 0 || cart.otherPayment || waitingForVerification || network.status === "offline";
  const validTicket = cart.total > 0;
  const cashReturn = useCashReturn(ticketScope(storeId, userId), cart, temporarilyBlocked,
    needsCorrection || claims.ended || cart.sessionChanged || !validTicket || !!cart.accountIssue);
  const showCorrections = cashReturn.action === "normal" || cashReturn.action === "return";
  const canEditOptions = !busy && !cart.otherPayment && claims.valid && !cart.locked && !cart.paidCash && scans === 0
    && catalogVerified;
  const blocked = temporarilyBlocked || cart.storageFailed || !claims.valid || needsCorrection || cart.sessionChanged || cashReturn.blocked;
  const canComplete = cart.canComplete && !blocked;

  // The scanner can read another label while a required choice is on screen.
  const options = useRef<{ done: Promise<void>; resolve: () => void; scan?: BarcodeScan }>();
  const closeOptions = useCallback(() => {
    const pending = options.current;
    setEditing(undefined);
    setModifierProduct(null);
    requestAnimationFrame(() => {
      pending?.resolve();
      if (pending !== options.current) return;
      options.current = undefined;
      searchInputRef.current?.focus({ preventScroll: true });
    });
  }, []);
  const canAdd = (item: Product) => lineAvailable(item, quantities, measuredUnit(item.unit) ? 0.001 : 1);
  const rejectScan = (message: string) => {
    setScanError(message);
    toast.error(message);
  };
  const onProductClick = (product: Product, scan?: BarcodeScan) => {
    if (busy || modifierProduct || !session) return;
    if (cart.locked || cart.paidCash) { toast.error(t("pos.countedPayment")); return; }
    if (!canAdd(product)) { rejectScan(t("pos.stock.out")); return "excess" as const; }
    setScanError(undefined);
    if (needsOptions(product)) {
      setScannerOpen(false);
      // Reserve this turn even while the groups load. Only confirmation adds the item.
      let resolve!: () => void;
      const done = new Promise<void>(finish => { resolve = finish; });
      options.current = { done, resolve, scan };
      setModifierProduct(product);
      return done;
    }
    cart.addProduct(product, [], 1, scan?.code, scan && scan.items.length > 1);
  };
  const warn = useContext(ScanFeedbackContext);
  const scanQueue = useRef<Promise<void>>();
  const scanSession = ready && !busy && !cart.sessionChanged ? session?.id : undefined;
  const scanGeneration = useRef(0);
  // A lookup or queued scan must not outlive an interruption or a change of shift.
  useLayoutEffect(() => {
    scanGeneration.current++;
    setScannerOpen(false);
    setCreateCode(undefined);
    if (options.current) closeOptions();
  }, [scanSession, closeOptions]);
  const active = useRef(true);
  const choose = useRef(onProductClick);
  const canResumeSearch = !!scanSession && !cart.locked && !cart.paidCash && !cart.otherPayment && !cart.storageFailed && claims.valid;
  const canCreate = !restricted && selectedStore?.id === storeId && hasAbility(abilities, "catalog.write");
  const snapshot = { catalog, canAdd, canResumeSearch, addition: cart.addition, storageFailed: cart.storageFailed };
  const committed = useRef(snapshot);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; options.current?.resolve(); acceptBarcode.current?.(); };
  }, []);
  type ScanResult = "accepted" | "rejected" | "ambiguous" | "excess" | "measurement" | "recognized";
  const handleScanCode = (text: string, expected?: Product, report?: (result: ScanResult) => void) => {
    const code = toWesternDigits(text).trim();
    if (!code) return;
    // A keyboard wedge can still send F9 while the product controls are hidden.
    if (!scanSession) {
      warn("pos.scan.notReady");
      return;
    }
    const generation = scanGeneration.current;
    const stillCurrent = () => {
      if (!active.current) return false;
      if (generation === scanGeneration.current) return true;
      warn("pos.scan.notReady");
      return false;
    };
    const key = codeKey(code);
    // "Use existing product" follows a registration race. Verify the exact
    // product the operator just reviewed against the till's current lookup.
    const matches = expected ? undefined : catalog.codes.get(key);
    const restoreSearch = clearSearch.current?.();
    // Commit each plain scan before the next barcode checks combined stock.
    // With no lookup or choice pending there is no wait to lock the till for.
    const addScan = (item: Product, scan: BarcodeScan) => {
      const before = committed.current.addition;
      const result = needsOptions(item) ? choose.current(item, scan) : flushSync(() => choose.current(item, scan));
      if (result === "excess") {
        report?.("excess");
        return;
      }
      if (result) {
        report?.(measuredUnit(item.unit) ? "measurement" : "recognized");
        return result;
      }
      // Admission can still fail after lookup (another till, storage or row limit).
      const { addition, storageFailed } = committed.current;
      if (addition && addition !== before && addition.code === code && !storageFailed) report?.("accepted");
    };
    if (!scanQueue.current && !options.current && matches?.length === 1 && !needsOptions(matches[0])) {
      addScan(matches[0], { code, items: matches, source: catalog });
      return;
    }
    setScans(n => n + 1);
    const pending = (scanQueue.current ?? Promise.resolve()).then(async () => {
      if (options.current) await options.current.done;
      if (!stillCurrent()) return;
      // Keep a known barcode bound to the products that owned it when scanned.
      const source = matches ? catalog : committed.current.catalog;
      const local = expected ? undefined : source.codes.get(key);
      const items = local ?? await api.products.matches(code);
      if (!stillCurrent()) return;
      // An inconsistent reply is neither a saleable match nor a free code.
      if ((!local && items.some(p => p.storeId !== storeId || !p.active || !matchesCode(p, code)))
        || (expected && (items.length !== 1 || items[0].id !== expected.id || items[0].unit !== expected.unit))) {
        restoreSearch?.(code);
        rejectScan(t("pos.scan.changed", { code }));
        return;
      }
      if (!items.length) {
        if (restoreSearch?.(code, true)) setScannerOpen(false);
        toast.error(t("pos.scan.notFound"));
        return;
      }
      if (!local && !expected) void productQuery.refetch();
      const scan = { code, source, items };
      let selected = expected ?? (items.length === 1 ? items[0] : undefined);
      // Keep this turn until the cashier accepts a still-current price or cancels.
      while (stillCurrent()) {
        // A tile can open its options while the barcode lookup is in flight.
        if (options.current) {
          await options.current.done;
          continue;
        }
        const latest = currentScanItems(scan, committed.current.catalog);
        if (!latest) {
          rejectScan(t("pos.scan.changed", { code }));
          return;
        }
        const current = latest.find(p => p.id === selected?.id);
        if (current && current.price === selected?.price) {
          await addScan(current, scan);
          return;
        }
        // A price prompt with no available unit would block every later scan.
        if (current && !committed.current.canAdd(current)) {
          report?.("excess");
          rejectScan(t("pos.stock.out"));
          return;
        }
        report?.(current ? "recognized" : "ambiguous");
        selected = await new Promise<Product | undefined>(resolve => {
          acceptBarcode.current = resolve;
          setScannerOpen(false);
          setBarcodeChoice({ code, items: current ? [current] : latest });
        });
        if (!selected) return;
      }
    }).catch(() => {
      if (!stillCurrent()) return;
      restoreSearch?.(code);
      rejectScan(t("common.loadError"));
    })
      .finally(() => {
        if (scanQueue.current === pending) scanQueue.current = undefined;
        if (active.current) setScans(n => n - 1);
      });
    scanQueue.current = pending;
    return pending;
  };
  const scan = useRef(handleScanCode);
  const undoLastScan = !blocked && !scannerOpen && cart.addition?.code ? cart.undoScan : undefined;
  const undo = useRef(undoLastScan);
  // Keep grid callbacks stable while clicks and queued scans use the latest committed ticket and locks.
  useLayoutEffect(() => {
    committed.current = snapshot;
    choose.current = onProductClick;
    scan.current = handleScanCode;
    undo.current = undoLastScan;
  });
  const chooseProduct = useCallback((product: Product) => choose.current(product), []);
  const scanCode = useCallback((code: string) => { void scan.current(code); }, []);
  const cameraScan = useCallback((code: string) => new Promise<ScanResult>(resolve => {
    // Resolve on a prompt even though the queue waits for the cashier's decision.
    const pending = scan.current(code, undefined, resolve);
    void Promise.resolve(pending).then(() => resolve("rejected"), () => resolve("rejected"));
  }), []);
  const undoScan = useCallback(() => {
    undo.current?.();
    setScanError(undefined);
  }, []);
  const lastCode = scannerOpen && cart.addition?.code;
  const repeat = lastCode && resolveScan(catalog.codes.get(codeKey(lastCode)) ?? [], lastCode);
  useLayoutEffect(() => {
    const receive = (event: Event) => scanCode((event as CustomEvent<string>).detail);
    window.addEventListener(scanEvent, receive);
    return () => window.removeEventListener(scanEvent, receive);
  }, [scanCode]);
  const requestComplete = () => {
    if (!canComplete || !cashReturn.canProceed()) return;
    const token = approval.takeToken();
    if (approval.required && !token) approval.request("checkout");
    else checkout.submit(cart.snapshot, token);
  };
  const openHeld = () => {
    if (cart.lines.length) { toast.error(t("pos.existingDraft")); return; }
    if (!busy) claims.setOpen(true);
  };
  const openPayment = () => {
    setPane("pay");
    payButton.current?.focus({ preventScroll: true });
  };
  const focusSearchFromShortcut = () => {
    const input = searchInputRef.current;
    if (!ready || !input || input.disabled || input.readOnly) return;
    // F2 must move the next keystroke out of cash. Only compact tills hide search.
    if (activePane !== "products" && ticketButton.current?.offsetWidth) {
      flushSync(() => setPane("products"));
    }
    // The workspace focus handler also selects Products on a two-pane till.
    input.focus({ preventScroll: true });
  };
  usePosShortcuts({
    focusSearch: focusSearchFromShortcut, openHeldOrders: openHeld, clearSearch: () => clearSearch.current?.(),
    openPaymentFromSearch: separatePayment && activePane === "products" ? openPayment : undefined,
    completeSale: () => {
      if (payButton.current?.offsetWidth && activePane !== "pay") openPayment();
      else if (ticketButton.current?.offsetWidth && activePane === "products") setPane("ticket");
      else requestComplete();
    },
  });

  if (restricted) {
    const hasTender = cart.paidCash || cart.locked;
    const parts = cart.paidCash ? [...cart.payments, { method: "cash" as const, amount: cart.cashReceived }] : cart.payments;
    const review = saleReview(parts, {
      pendingRemoval: cart.pendingRemoval,
      uncertainCash: cart.unconfirmedCash || !!cart.priorCashText || !!cart.failedCash || cashReturn.blocked
        || (!!cart.cashText && readMoney(cart.cashText) === null),
      uncertainCard: !!cart.snapshot.terminal?.terminalConfirmed,
    });
    return <section className="mx-auto flex max-w-xl flex-col gap-5 p-5 pt-8 sm:pt-16">
      <PauseCircle className="size-9 text-muted-foreground" aria-hidden />
      <h1 className="text-2xl font-bold">{t("access.paused")}</h1>
      <p className="leading-relaxed">{t("access.stopped")}</p>
      {hasTender && !checkout.pending && <div role="status" className="space-y-2 border-s-2 border-primary ps-4">
        <strong>{t("pos.reviewTicket")} · <bdi>{money(cart.total)}</bdi></strong>
        <RecordedTenders parts={parts} review={review} />
        <p>{t("access.contact")}</p>
        {cart.canComplete && !cashReturn.blocked && !needsRegister && <Button variant="outline" disabled={checkout.busy || !claims.valid || cart.otherPayment}
          onClick={() => { if (cashReturn.canProceed()) checkout.submit(cart.snapshot); }}>{t(review.account ? "pos.reviewTicket" : "access.reviewTender")}</Button>}
      </div>}
      {!hasTender && !!cart.lines.length && <p className="text-muted-foreground">{t("access.unpaid")}</p>}
      <div className="grid gap-2">
        <Button asChild size="lg" className="h-auto min-h-12 whitespace-normal"><Link to="/cash-sessions"><Wallet />{t("access.records")}</Link></Button>
        <Button asChild variant="outline" size="lg"><Link to="/orders" data-testid="paused-receipts"><ReceiptText />{t("nav.receipts")}</Link></Button>
        {cart.snapshot.heldOrderId && !hasTender && <Button variant="outline" disabled={claims.pending || (!claims.valid && !claims.ended)}
          className="h-auto min-h-11 whitespace-normal" onClick={claims.clear}>{t("access.release")}</Button>}
        {!!heldCount.data && <Button variant="outline" onClick={() => claims.setOpen(true)}>{t("pos.heldCarts")} · {heldCount.data}</Button>}
        {hold.unresolved && <Button variant="outline" disabled={hold.isPending} onClick={() => hold.submit()}>{t("pos.pendingHold")} · {t("common.retry")}</Button>}
      </div>
      {claims.open && <HeldCartsDialog claims={claims} />}
      <RecoveryDialog checkout={checkout} />
      {lastReceipt && store && <ReceiptDialog key={lastReceipt.id} order={lastReceipt} autoPrint={false} onClose={() => setLastReceipt(null)} />}
    </section>;
  }

  return (
    <div ref={canvas} className="pos-canvas" data-scan-ready={!!scanSession}>
      <PosTopBarActions open={!!session} />
      <RecoveryDialog checkout={checkout} />
      <div className="till-switch" data-wide={cart.total >= 10000 || undefined} data-pane={activePane} role="group" aria-label={locale === "ar" ? "شاشة البيع" : "Sale view"}>
        <button type="button" aria-pressed={activePane === "products"} onClick={focusSearch}>
          {t("nav.products")}
        </button>
        <button type="button" ref={ticketButton} aria-pressed={activePane === "ticket"} onClick={() => setPane("ticket")} data-testid="show-ticket">
          {locale === "ar" ? "الفاتورة" : "Ticket"} ({cart.lines.length}) {activePane !== "pay" && <bdi dir="ltr">{money(cart.total)}</bdi>}
        </button>
        <button type="button" ref={payButton} className="till-pay" data-testid="show-pay"
          aria-pressed={activePane === "pay"} onClick={openPayment}>{locale === "ar" ? "الدفع" : "Pay"}</button>
      </div>
      <TicketFeedback cart={cart} />
      {scans > 0 && <div className="sr-only" role="status">{t("pos.scan.lookup")}</div>}
      {shift.isError || registers.isError || productQuery.isError || categoryQuery.isError || modifiers.isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-2">
          {t("common.loadError")}
          <Button variant="outline" onClick={() => {
            for (const query of [shift, registers, productQuery, categoryQuery, modifiers]) if (query.isError) void query.refetch();
          }}>{t("common.retry")}</Button>
        </div>
      ) : loading && <p className="p-2 text-center" role="status">{t("common.loading")}</p>}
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
      {cart.otherPayment && !cart.stale && !needsRegister && <p role="status" className="p-2 text-center text-sm">{t(cart.reviewOpen ? "pos.reviewOpen" : "pos.finishOtherTab")}</p>}
      {(cart.stale || cashReturn.claimChanged) && <div role="alert" className="flex items-center justify-center gap-3 p-2">
        {t("pos.otherTab")} <Button onClick={() => window.location.reload()}>{t("pos.reload")}</Button>
      </div>}
      {(cart.storageFailed || hold.corrupt || cashReturn.failed) && <p role="alert">
        {t("pos.storageFailed")} {cart.storageFailed && <span>{t("pos.storageHelp")}</span>}
      </p>}
      {cart.snapshot.heldOrderId && !claims.valid && !claims.current.isFetching && !checkout.busy &&
        <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-2">
          {t(claims.ended ? "pos.claim.ended" : !claims.exclusive ? "pos.claim.otherTab" : "pos.claim.retry")}
          {!claims.ended && claims.exclusive && <Button onClick={() => void claims.current.refetch()}>{t("common.retry")}</Button>}
        </div>}
      {cart.sessionChanged && <div role="alert" className="flex flex-wrap items-center justify-center gap-3 p-2">
        {t("pos.sessionChanged")}
        <Button variant="outline" disabled={cart.locked || cart.paidCash} onClick={cart.acceptSession}>{t("pos.resumeShift")}</Button>
      </div>}
      {discountIssue && showCorrections && <p role="alert" className="break-words border-b bg-muted px-3 py-2 text-sm font-semibold">
        {discountIssue.line ? stockLabel(catalogName(discountIssue.line.product, locale), discountIssue.line.product) : t("pos.cart")}
        {" · "}{t("pos.discount")} <bdi>{discountIssue.discount.type === "percentage"
          ? discountIssue.discount.value + "%" : money(discountIssue.discount.value)}</bdi>
        {" · "}{t(cart.paidCash ? "pos.returnBeforeEdit" : cart.locked ? "pos.checkBeforeEdit" : "pos.correctDiscount")}
      </p>}
      {((productQuery.isRefetching && cart.lines.length > 0) || (waitingForOptions && modifiers.isFetching)) &&
        <p role="status" className="p-2 text-center text-sm">{t("common.loading")}</p>}
      {/* A rival till can replenish stock before our refresh. Keep the rejected
          attempt visible until this ticket changes, without forcing a cash return. */}
      {checkout.stockRejected && !busy && !reviewRequired && showCorrections &&
        <p role="alert" className="border-b bg-muted px-3 py-2 text-sm font-semibold">
          {locale === "ar" ? "تغيّر المخزون ولم يُسجّل البيع. راجع الفاتورة قبل المحاولة مجددًا." : "Stock changed. The sale was not recorded. Check the ticket before trying again."}
        </p>}
      {showCorrections && catalogVerified && (changes.length > 0 || checkout.reviewPrice) &&
        <TicketChanges cart={cart} changes={changes} onChoose={!canEditOptions ? undefined : change => {
          setEditing(change);
          setModifierProduct(change.next.product);
        }} onAccept={() => {
          cart.acceptPrices(cart.lines.map(l => changes.find(c => c.line.key === l.key)?.next ?? l));
          checkout.dismissReview();
        }} />}
      <div className="till-workspace" data-loading={loading} data-pane={activePane} data-separate={separatePayment}
        onFocusCapture={event => {
          // Remember which part of a combined ticket to keep when the keyboard opens.
          if (!event.currentTarget.contains(event.target)) return;
          if (event.target.closest(".till-payment")) setPane("pay");
          else if (event.target.closest(".till-ticket")) setPane("ticket");
          else setPane("products");
        }}>
        <div className="sr-only" role="status" aria-live="polite">
          {session && session.id === openedId && t("session.opened")}
        </div>
        <div className={ready ? "contents" : "hidden"}>
          <TicketQuantities.Provider value={quantities}>
            <ProductGrid catalogReady={productQuery.isSuccess} unavailable={busy || reconcileClaim} products={products}
              categories={categoryQuery.data ?? []} categoryId={activeCategoryId} onCategory={setCategory}
              searchIndex={catalog.search} clearSearchRef={clearSearch} onProductClick={chooseProduct}
              onUndoScan={undoLastScan && undoScan}
              onScanCode={scanCode} onOpenScanner={canResumeSearch ? openScanner : undefined}
              onCreate={canCreate && canResumeSearch ? setCreateCode : undefined}
              searchInputRef={searchInputRef} money={money} />
          </TicketQuantities.Provider>
        </div>
        <CartPanel compactPayment={activePane === "pay"} storeReady={!!store} cart={{ ...cart, canComplete }} cashReturn={cashReturn} productsById={catalog.byId}
          reviewRequired={reviewRequired} acceptTender={!blocked && validTicket} busy={busy || scans > 0} heldCount={heldCount.data} onResume={openHeld} onComplete={requestComplete} cardApproval={approval.cardApproval}
          onHold={() => {
            if (blocked || !cart.lines.length || cart.locked || cart.paidCash || !cart.enabled.length) return;
            if (approval.required) approval.request("hold");
            else hold.submit(undefined);
          }}
          onClear={claims.clear} claimEnded={claims.ended} />
      </div>
      {scannerOpen && canResumeSearch && <BarcodeScanDialog pending={scans > 0} onClose={() => setScannerOpen(false)} onSubmit={cameraScan}>
        <ScanFeedback cart={cart} pending={scans > 0} error={scanError}
          onUndo={cart.undoScan && (() => { cart.undoScan?.(); setScanError(undefined); })}
          onRepeat={lastCode && repeat && repeat !== "ambiguous" && repeat.id === cart.addition?.product.id
            && !needsOptions(repeat) && canAdd(repeat) && !reviewRequired ? () => scanCode(lastCode) : undefined} />
      </BarcodeScanDialog>}
      {createCode && canCreate && <QuickProduct code={createCode}
        onClose={() => setCreateCode(undefined)}
        onCreated={product => {
          setCreateCode(undefined);
          if (!active.current || product.storeId !== storeId) return;
          // New products start at zero. Only an explicitly chosen, already
          // stocked product can go through the scan queue.
          void productQuery.refetch({ cancelRefetch: false });
          if (product.trackStock && !product.stockQty) {
            clearSearch.current?.();
            focusSearch();
            toast.info(locale === "ar" ? "تم الحفظ. سجّل استلام المخزون قبل البيع." : "Saved. Receive stock before selling this item.");
          } else if (committed.current.canResumeSearch) scan.current(createCode, product);
          else warn("pos.scan.notReady");
        }} />}
      {barcodeChoice && <Dialog open onOpenChange={open => { if (!open) selectBarcode(); }}>
        <DialogContent data-modifier-options="" onCloseAutoFocus={event => {
          event.preventDefault();
          // A later scan may already have opened its own dialog or moved focus.
          if (document.activeElement !== document.body || !committed.current.canResumeSearch
            || acceptBarcode.current || options.current || document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]')) return;
          searchInputRef.current?.focus({ preventScroll: true });
        }}>
          <DialogHeader>
            <DialogTitle>{t(barcodeChoice.items.length === 1 ? "pos.scan.priceChanged" : "pos.scan.multiple")}</DialogTitle>
            <DialogDescription><bdi>{barcodeChoice.code}</bdi></DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {barcodeChoice.items.map(item => <Button key={item.id} variant="outline" className="h-auto justify-between whitespace-normal py-3 text-start"
              disabled={!canAdd(item)} onClick={() => selectBarcode(item)}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{catalogName(item, locale)}
                <small className="block text-muted-foreground"><bdi>{[item.sku, item.barcode].filter(Boolean).join(" · ")}</bdi></small>
              </span>
              <bdi>{money(item.price)}</bdi>
            </Button>)}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => selectBarcode()}>{t("common.cancel")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>}
      {modifierProduct && <ModifierDialog editing={editing?.line} product={modifierProduct} groups={modifiers.data ?? []} onClose={closeOptions}
        groupStatus={modifierProduct.modifierGroupIds.length ? groupStatus : undefined}
        onRetry={() => void modifiers.refetch({ cancelRefetch: false })}
        disabled={editing
          ? !canEditOptions || !changes.some(c => c.line === editing.line && c.optionsChanged && c.next.product === modifierProduct)
          : !scanSession || cart.locked || cart.paidCash || !claims.valid}
        available={!editing ? availableQuantity(modifierProduct, cart.lines) : undefined}
        onConfirm={(choices, quantity) => {
          if (editing) {
            // A new row key keeps later scans from merging into a line with different choices.
            const corrected = { ...editing.next, key: createClientId(), modifiers: choices };
            cart.acceptPrices(cart.lines.map(line => line === editing.line ? corrected : line));
          } else {
            const scan = options.current?.scan;
            const current = scan ? currentScanItems(scan, catalog)?.find(p => p.id === modifierProduct.id)
              : catalog.byId.get(modifierProduct.id) ?? modifierProduct;
            if (!current && scan) toast.error(t("pos.scan.changed", { code: scan.code }));
            else if (!lineAvailable(current, quantities, quantity)) toast.error(t("pos.stock.out"));
            else if (scan && current && current.price !== modifierProduct.price) {
              setModifierProduct(current);
              toast.error(t("pos.scan.priceChanged"));
              return;
            } else cart.addProduct(modifierProduct, choices, quantity, scan?.code, scan && scan.items.length > 1);
          }
          closeOptions();
        }} />}
      {claims.open && <HeldCartsDialog claims={claims} />}
      {approval.review && <ManagerApprovalDialog action="pos.discount" summary={approval.review.summary} operation={approval.review.operation}
        onClose={approval.close} onApproved={grant => {
          approval.close();
          if (reviewRequired || cashReturn.blocked || !cashReturn.canProceed()) return;
          if (approval.review?.kind === "terminal") approval.approveCard(grant);
          else if (approval.review?.kind === "hold") hold.submit(grant.token);
          else if (cart.canComplete && claims.valid && !cart.storageFailed) checkout.submit(cart.snapshot, grant.token);
        }} />}
      {!switching && !lastReceipt && needsRegister && !reconcileClaim && !checkout.pending && !hold.unresolved && <OpenSessionDialog open onClose={() => navigate("/cash-sessions")}
        assign={!register && cart.lines.length ? cart.snapshot : undefined} />}
      {!switching && !lastReceipt && shift.isSuccess && !session && !checkout.pending && !hold.unresolved && !shift.isFetching && <OpenSessionDialog open onClose={() => navigate("/cash-sessions")}
        submitting={openSession.isPending} onSubmit={(openingFloat, note) => openSession.mutate({ openingFloat, note })} />}
      {lastReceipt && store && <ReceiptDialog key={lastReceipt.id} order={lastReceipt} autoPrint={store?.settings?.receipt.autoPrint ?? false}
        onClose={() => { setLastReceipt(null); focusSearch(); }} />}
    </div>
  );
}
