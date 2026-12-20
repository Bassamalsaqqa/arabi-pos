import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { useFullscreen } from "@/hooks/useFullscreen";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { HeldOrder, Order, Product } from "@/types";
import { CartPanel } from "./components/CartPanel";
import { CategoryRail } from "./components/CategoryRail";
import { HeldCartsDialog } from "./components/HeldCartsDialog";
import { ModifierDialog } from "./components/ModifierDialog";
import { OpenSessionDialog } from "./components/OpenSessionDialog";
import { PosTopBarActions } from "./components/PosTopBarActions";
import { ProductGrid } from "./components/ProductGrid";
import { ReceiptDialog } from "./components/ReceiptDialog";
import { usePosCart } from "./hooks/usePosCart";
import { usePosCheckout } from "./hooks/usePosCheckout";
import { usePosShortcuts } from "./hooks/usePosShortcuts";
import { cartDiscount } from "./utils/cart";

export default function PosPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { store } = useStore();
  const qc = useQueryClient();
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen();

  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: products = [] } = useQuery({ queryKey: ["products", "pos"], queryFn: () => api.products.list({ active: "active" }) });
  const { data: modifierGroups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const { data: session, isLoading: sessionLoading } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: heldOrders = [] } = useQuery({ queryKey: ["held-orders"], queryFn: () => api.heldOrders.list() });
  const { data: report } = useQuery({ queryKey: ["report", "today"], queryFn: () => api.reports.daily() });
  const { data: stats } = useQuery({
    queryKey: ["session", "stats", session?.id],
    queryFn: () => (session ? api.cashSessions.stats(session.id) : Promise.resolve(null)),
    enabled: !!session,
  });

  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const [heldCartsOpen, setHeldCartsOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<Order | null>(null);
  const [approvalPurpose, setApprovalPurpose] = useState<"checkout" | "hold" | null>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const cart = usePosCart(!!session);
  const { data: customers = [] } = useQuery({
    queryKey: ["customers"],
    queryFn: () => api.customerDebts.listCustomers(),
    enabled: cart.paymentMethod === "debt" || cart.paymentMethod === "store_credit" || !!cart.customerId,
  });

  const completeMutation = usePosCheckout(user, session?.id, (order) => {
    toast.success(t("pos.saleCompleted"));
    setLastReceipt(store?.settings?.receipt.enabled ? order : null);
    cart.clearCart();
    setTicketOpen(false);
  });

  const holdMutation = useMutation({
    mutationFn: (approvalToken?: string) => api.heldOrders.create({
      approvalToken,
      items: cart.lines.map((line) => ({
        productId: line.product.id,
        quantity: line.quantity,
        modifiers: line.modifiers.map((modifier) => ({
          groupId: modifier.groupId,
          optionId: modifier.optionId,
        })),
        discount: line.discount,
      })),
      orderDiscount: cart.orderDiscount,
      paymentMethod: cart.paymentMethod,
      customerId: cart.customerId,
    }),
    onSuccess: () => {
      cart.clearCart();
      setTicketOpen(false);
      qc.invalidateQueries({ queryKey: ["held-orders"] });
      toast.success(t("pos.cartHeld"));
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const snapshotFromHeldOrder = (heldOrder: HeldOrder) => ({
    lines: heldOrder.items.map((item) => {
      const product = products.find((candidate) => candidate.id === item.productId);
      if (!product) throw new Error(t("pos.held.unavailable"));
      return {
        key: `${item.productId}_${item.id}`,
        product,
        quantity: item.quantity,
        modifiers: item.modifiers,
        discount: item.discount,
      };
    }),
    orderDiscount: heldOrder.orderDiscount,
    paymentMethod: heldOrder.paymentMethod,
    cashReceived: 0,
    changeDue: 0,
    customerId: heldOrder.customerId,
    payments: [],
  });

  const resumeHeldMutation = useMutation({
    mutationFn: async (heldOrder: HeldOrder) => {
      const snapshot = snapshotFromHeldOrder(heldOrder);
      await api.heldOrders.consume(heldOrder.id);
      return snapshot;
    },
    onSuccess: (snapshot) => {
      cart.restoreSnapshot(snapshot);
      setTicketOpen(true);
      qc.invalidateQueries({ queryKey: ["held-orders"] });
      setHeldCartsOpen(false);
      toast.success(t("pos.cartResumed"));
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const cancelHeldMutation = useMutation({
    mutationFn: (id: string) => api.heldOrders.cancel(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["held-orders"] }),
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
  });

  const openSessionMut = useMutation({
    mutationFn: ({ openingFloat, note }: { openingFloat: number; note?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: user?.id ?? "u_2", notes: note }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast.success(t("session.opened"));
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : String(e)),
  });

  const filteredProducts = useMemo(() => {
    let nextProducts = products;
    if (activeCategoryId) nextProducts = nextProducts.filter((product) => product.categoryId === activeCategoryId);
    if (search.trim()) {
      const query = search.trim().toLowerCase();
      nextProducts = nextProducts.filter((product) =>
        product.name.toLowerCase().includes(query) ||
        product.nameAr?.toLowerCase().includes(query) ||
        product.sku?.toLowerCase().includes(query) ||
        product.barcode?.toLowerCase().includes(query),
      );
    }
    return nextProducts;
  }, [products, activeCategoryId, search]);

  const onProductClick = (product: Product) => {
    if (product.modifierGroupIds.length > 0) {
      setModifierProduct(product);
      return;
    }
    cart.addProduct(product);
  };

  const handleScanCode = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const match = await api.products.findByCode(trimmed);
    if (!match) {
      toast.error(t("pos.scan.notFound"));
      return;
    }
    onProductClick(match);
    setSearch("");
  };

  const noSession = !sessionLoading && !session;
  const discountNeedsApproval = () => {
    const amount = cartDiscount(cart.lines, cart.orderDiscount);
    if (amount <= 0 || user?.role !== "cashier") return false;
    const limit = store?.settings?.discounts?.cashierMaxPercent ?? 10;
    return amount * 100 > cart.subtotal * limit;
  };
  const requestComplete = () => {
    if (!cart.canComplete || completeMutation.isPending) return;
    if (cart.paymentMethod === "store_credit" && cart.remainingDue > 0) {
      const customer = customers.find(c => c.id === cart.customerId);
      const applied = cart.payments.filter(p => p.method === "store_credit").reduce((sum, p) => sum + Math.round(p.amount * 100), 0);
      if (!customer || Math.round((customer.storeCreditBalance ?? 0) * 100) < applied + Math.round(cart.remainingDue * 100)) return;
    }
    if (discountNeedsApproval()) {
      setApprovalPurpose("checkout");
      return;
    }
    completeMutation.mutate({ cart: cart.snapshot }, {
      onError: (error: unknown) => toast.error(String(error instanceof Error ? error.message : error)),
    });
  };
  const ticketButton = useRef<HTMLButtonElement>(null);
  usePosShortcuts({
    focusSearch: () => {
      setTicketOpen(false);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    },
    openHeldOrders: () => setHeldCartsOpen(true),
    completeSale: () => {
      if (ticketButton.current?.offsetWidth && !ticketOpen) {
        setTicketOpen(true);
        return;
      }
      requestComplete();
    },
    clearSearch: () => setSearch(""),
  });

  return (
    <div className="h-full min-h-0 overflow-hidden flex flex-col pos-canvas">
      <PosTopBarActions
        todaySales={report ? money(report.totalSales) : "—"}
        sessionSales={stats ? money(stats.totalSales) : "—"}
        sessionStatus={session ? `${t("dashboard.openSession")} · ${formatDateTime(session.openedAt, locale)}` : t("dashboard.noSession")}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />

      <div className="till-switch" role="group" aria-label={locale === "ar" ? "شاشة البيع" : "Sale view"}>
        <button type="button" aria-pressed={!ticketOpen} onClick={() => setTicketOpen(false)}>
          {locale === "ar" ? "المنتجات" : "Products"}
        </button>
        <button type="button" ref={ticketButton} aria-pressed={ticketOpen} onClick={() => setTicketOpen(true)} data-testid="show-ticket">
          {locale === "ar" ? "الفاتورة" : "Ticket"} · <bdi>{money(cart.total)}</bdi>
        </button>
      </div>
      <div className="till-workspace" data-pane={ticketOpen ? "ticket" : "products"}>
        <CategoryRail
          categories={categories}
          products={products}
          activeCategoryId={activeCategoryId}
          onSelect={setActiveCategoryId}
        />
        <ProductGrid
          products={filteredProducts}
          search={search}
          onSearchChange={setSearch}
          onProductClick={onProductClick}
          onScanCode={handleScanCode}
          searchInputRef={searchInputRef}
          money={money}
        />
        <CartPanel
          cart={cart.lines}
          customers={customers}
          orderDiscount={cart.orderDiscount}
          subtotal={cart.subtotal}
          total={cart.total}
          cashText={cart.cashText}
          cashReceived={cart.cashReceived}
          changeDue={cart.changeDue}
          paymentMethod={cart.paymentMethod}
          customerId={cart.customerId}
          payments={cart.payments}
          paidSoFar={cart.paidSoFar}
          remainingDue={cart.remainingDue}
          canComplete={cart.canComplete}
          isCompleting={completeMutation.isPending}
          heldCount={heldOrders.length}
          money={money}
          onHold={() => {
            if (cart.lines.length === 0 || holdMutation.isPending) return;
            const managerApproval = discountNeedsApproval();
            if (managerApproval) setApprovalPurpose("hold");
            else holdMutation.mutate(undefined);
          }}
          onOpenHeldCarts={() => setHeldCartsOpen(true)}
          onVoid={() => {
            cart.voidCart();
            setTicketOpen(false);
            toast.success(t("pos.cartVoided"));
          }}
          onUpdateQuantity={cart.updateQuantity}
          onRemoveLine={cart.removeLine}
          onOrderDiscountChange={cart.applyOrderDiscount}
          onLineDiscountChange={cart.applyLineDiscount}
          onCashReceivedChange={cart.setCashReceived}
          onPaymentMethodChange={cart.setPaymentMethod}
          onCustomerChange={cart.setCustomerId}
          onAddSplitPayment={cart.addSplitPayment}
          onRemoveSplitPayment={cart.removeSplitPayment}
          onComplete={requestComplete}
        />
      </div>

      <ModifierDialog
        product={modifierProduct}
        groups={modifierGroups}
        onClose={() => setModifierProduct(null)}
        onConfirm={(modifiers) => {
          if (modifierProduct) cart.addProduct(modifierProduct, modifiers);
          setModifierProduct(null);
        }}
      />

      <HeldCartsDialog
        open={heldCartsOpen}
        heldCarts={heldOrders}
        onClose={() => setHeldCartsOpen(false)}
        onResume={(id) => {
          const order = heldOrders.find((candidate) => candidate.id === id);
          if (order && !resumeHeldMutation.isPending) resumeHeldMutation.mutate(order);
        }}
        onCancel={(id) => {
          if (!cancelHeldMutation.isPending) cancelHeldMutation.mutate(id);
        }}
      />

      <ManagerApprovalDialog
        action="pos.discount"
        open={approvalPurpose !== null}
        onClose={() => setApprovalPurpose(null)}
        onApproved={(grant) => {
          const purpose = approvalPurpose;
          setApprovalPurpose(null);
          if (purpose === "hold") {
            holdMutation.mutate(grant.token);
          } else {
            completeMutation.mutate({ cart: cart.snapshot, approvalToken: grant.token }, {
              onError: (error: unknown) => toast.error(String(error instanceof Error ? error.message : error)),
            });
          }
        }}
      />

      <OpenSessionDialog key={String(noSession)}
        open={noSession}
        onClose={() => navigate("/")}
        submitting={openSessionMut.isPending}
        onSubmit={(openingFloat, note) => openSessionMut.mutate({ openingFloat, note })}
      />

      <ReceiptDialog
        order={lastReceipt}
        open={!!lastReceipt}
        autoPrint={store?.settings?.receipt.autoPrint ?? false}
        onClose={() => setLastReceipt(null)}
      />
    </div>
  );
}
