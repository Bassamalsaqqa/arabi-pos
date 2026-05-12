import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useFullscreen } from "@/hooks/useFullscreen";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Order, Product } from "@/types";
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

export default function PosPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const navigate = useNavigate();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen();

  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: products = [] } = useQuery({ queryKey: ["products", "pos"], queryFn: () => api.products.list({ active: "active" }) });
  const { data: modifierGroups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const { data: session, isLoading: sessionLoading } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: customers = [] } = useQuery({ queryKey: ["customers"], queryFn: () => api.customerDebts.listCustomers() });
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
  const cart = usePosCart(!!session);

  const completeMutation = usePosCheckout(user, session?.id, (order) => {
    toast.success(t("pos.saleCompleted"));
    setLastReceipt(order);
    cart.clearCart();
  });

  const openSessionMut = useMutation({
    mutationFn: ({ openingFloat, note }: { openingFloat: number; note?: string }) =>
      api.cashSessions.open({ openingFloat, openedByUserId: user?.id ?? "u_2", notes: note }),
    onSuccess: () => {
      qc.invalidateQueries();
      toast.success(t("session.opened"));
    },
  });

  const filteredProducts = useMemo(() => {
    let nextProducts = products;
    if (activeCategoryId) nextProducts = nextProducts.filter((product) => product.categoryId === activeCategoryId);
    if (search.trim()) {
      const query = search.trim().toLowerCase();
      nextProducts = nextProducts.filter((product) =>
        product.name.toLowerCase().includes(query) ||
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

  return (
    <div className="h-full min-h-0 overflow-hidden flex flex-col pos-canvas">
      <PosTopBarActions
        todaySales={money(report?.totalSales ?? 0)}
        sessionSales={money(stats?.totalSales ?? 0)}
        sessionStatus={session ? `${t("dashboard.openSession")} · ${formatDateTime(session.openedAt, locale)}` : t("dashboard.noSession")}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />

      <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-12 gap-3 p-3">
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
          money={money}
        />
        <CartPanel
          cart={cart.lines}
          customers={customers}
          discount={cart.discount}
          subtotal={cart.subtotal}
          total={cart.total}
          cashReceived={cart.cashReceived}
          changeDue={cart.changeDue}
          paymentMethod={cart.paymentMethod}
          customerId={cart.customerId}
          payments={cart.payments}
          paidSoFar={cart.paidSoFar}
          remainingDue={cart.remainingDue}
          canComplete={cart.canComplete}
          isCompleting={completeMutation.isPending}
          heldCount={cart.heldCarts.length}
          money={money}
          onClear={cart.clearCart}
          onHold={() => {
            if (cart.holdCart()) toast.success(t("pos.cartHeld"));
          }}
          onOpenHeldCarts={() => setHeldCartsOpen(true)}
          onVoid={() => {
            cart.voidCart();
            toast.success(t("pos.cartVoided"));
          }}
          onUpdateQuantity={cart.updateQuantity}
          onRemoveLine={cart.removeLine}
          onDiscountChange={cart.setDiscount}
          onCashReceivedChange={cart.setCashReceived}
          onPaymentMethodChange={cart.setPaymentMethod}
          onCustomerChange={cart.setCustomerId}
          onAddSplitPayment={cart.addSplitPayment}
          onRemoveSplitPayment={cart.removeSplitPayment}
          onComplete={() => completeMutation.mutate(cart.snapshot, {
            onError: (error: unknown) => toast.error(String(error instanceof Error ? error.message : error)),
          })}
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
        heldCarts={cart.heldCarts}
        onClose={() => setHeldCartsOpen(false)}
        onResume={(id) => {
          if (cart.resumeHeldCart(id)) {
            setHeldCartsOpen(false);
            toast.success(t("pos.cartResumed"));
          }
        }}
        onCancel={(id) => cart.cancelHeldCart(id)}
      />

      <OpenSessionDialog
        open={noSession}
        onClose={() => navigate("/")}
        submitting={openSessionMut.isPending}
        onSubmit={(openingFloat, note) => openSessionMut.mutate({ openingFloat, note })}
      />

      <ReceiptDialog
        order={lastReceipt}
        open={!!lastReceipt}
        autoPrint={false}
        onClose={() => setLastReceipt(null)}
      />
    </div>
  );
}
