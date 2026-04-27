import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Search, Trash2, Plus, Minus, X, CreditCard, Coins, UserCheck, ArrowLeft, Wallet, Maximize2, Minimize2 } from "lucide-react";
import { toast } from "sonner";
import type { ModifierGroup, Product, OrderItemModifier, PaymentMethod } from "@/types";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Link } from "react-router-dom";
import { useFullscreen } from "@/hooks/useFullscreen";
import { pickDefaultImage } from "@/assets/products";

interface CartLine {
  key: string;
  product: Product;
  quantity: number;
  modifiers: OrderItemModifier[];
}

function lineUnitPrice(line: CartLine) {
  return line.product.price + line.modifiers.reduce((s, m) => s + m.priceDelta, 0);
}
function lineTotal(line: CartLine) {
  return lineUnitPrice(line) * line.quantity;
}

export default function PosPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { isFullscreen, toggle: toggleFs } = useFullscreen();

  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: products = [] } = useQuery({ queryKey: ["products"], queryFn: () => api.products.list() });
  const { data: modifierGroups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const { data: customers = [] } = useQuery({ queryKey: ["customers"], queryFn: () => api.customerDebts.listCustomers() });
  const { data: report } = useQuery({ queryKey: ["report", "today"], queryFn: () => api.reports.daily() });
  const { data: stats } = useQuery({
    queryKey: ["session", "stats", session?.id],
    queryFn: () => (session ? api.cashSessions.stats(session.id) : Promise.resolve(null)),
    enabled: !!session,
  });

  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [customerId, setCustomerId] = useState<string | undefined>();
  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);

  const filteredProducts = useMemo(() => {
    let arr = products;
    if (activeCategoryId) arr = arr.filter((p) => p.categoryId === activeCategoryId);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      arr = arr.filter((p) => p.name.toLowerCase().includes(q));
    }
    return arr;
  }, [products, activeCategoryId, search]);

  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0);
  const total = Math.max(0, subtotal - (discount || 0));

  const addProduct = (product: Product, modifiers: OrderItemModifier[] = []) => {
    setCart((prev) => {
      const key = `${product.id}::${modifiers.map((m) => m.optionId).sort().join(",")}`;
      const existing = prev.find((l) => l.key === key);
      if (existing) {
        return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { key, product, quantity: 1, modifiers }];
    });
  };

  const onProductClick = (p: Product) => {
    if (p.modifierGroupIds.length > 0) {
      setModifierProduct(p);
    } else {
      addProduct(p);
    }
  };

  const updateQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => (l.key === key ? { ...l, quantity: Math.max(0, l.quantity + delta) } : l))
        .filter((l) => l.quantity > 0),
    );
  };
  const removeLine = (key: string) => setCart((prev) => prev.filter((l) => l.key !== key));
  const clearCart = () => { setCart([]); setDiscount(0); setCustomerId(undefined); };

  const completeMut = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("no user");
      return api.orders.create({
        cashierId: user.id,
        items: cart.map((l) => ({
          productId: l.product.id,
          name: l.product.name,
          unitPrice: l.product.price,
          quantity: l.quantity,
          modifiers: l.modifiers,
        })),
        discount: discount || 0,
        payments: [{ method: paymentMethod, amount: total, customerId: paymentMethod === "debt" ? customerId : undefined }],
        customerId: paymentMethod === "debt" ? customerId : undefined,
      });
    },
    onSuccess: () => {
      toast.success(t("pos.saleCompleted"));
      clearCart();
      qc.invalidateQueries();
    },
    onError: (e: any) => toast.error(String(e?.message ?? e)),
  });

  const canComplete =
    cart.length > 0 &&
    !!session &&
    (paymentMethod !== "debt" || !!customerId);

  if (!session) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="card-elevated max-w-md w-full p-8 text-center">
          <div className="h-14 w-14 rounded-2xl bg-accent-soft text-accent mx-auto flex items-center justify-center mb-4">
            <Wallet className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold mb-1">{t("pos.sessionRequired")}</h2>
          <p className="text-sm text-muted-foreground mb-5">{t("dashboard.startSession")}</p>
          <div className="flex gap-2 justify-center">
            <Button asChild variant="outline"><Link to="/">{t("nav.dashboard")}</Link></Button>
            <Button asChild className="bg-gradient-primary"><Link to="/cash-sessions">{t("pos.openSessionNow")}</Link></Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-muted/30">
      {/* Top status bar */}
      <header className="h-14 px-4 flex items-center justify-between bg-card border-b shrink-0 gap-3">
        <Button variant="ghost" size="sm" asChild className="gap-2">
          <Link to="/"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t("nav.dashboard")}</Link>
        </Button>
        <div className="flex items-center gap-3 sm:gap-5 text-sm">
          <div className="hidden sm:flex items-center gap-2">
            <span className="text-muted-foreground">{t("pos.todayShort")}:</span>
            <span className="font-semibold num">{money(report?.totalSales ?? 0)}</span>
          </div>
          <div className="hidden md:flex items-center gap-2">
            <span className="text-muted-foreground">{t("pos.session")}:</span>
            <span className="font-semibold num">{money(stats?.totalSales ?? 0)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-success animate-pulse" />
            <span className="hidden sm:inline text-xs text-muted-foreground">{t("dashboard.openSession")}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={toggleFs}
            className="gap-1.5"
            title={isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            <span className="hidden lg:inline">{isFullscreen ? t("pos.exitFullscreen") : t("pos.fullscreen")}</span>
          </Button>
        </div>
      </header>

      {/* Main 3-column grid */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-3 p-3">
        {/* Categories */}
        <aside className="col-span-3 lg:col-span-2 card-surface p-2 overflow-y-auto scroll-soft">
          <button
            onClick={() => setActiveCategoryId(null)}
            className={`w-full text-start px-3 py-3 rounded-xl mb-1 font-medium transition-colors ${
              activeCategoryId === null ? "bg-primary text-primary-foreground shadow-md" : "hover:bg-muted"
            }`}
          >
            {t("pos.allCategories")}
            <div className="text-xs opacity-70 mt-0.5">{products.length}</div>
          </button>
          {categories.map((c) => {
            const count = products.filter((p) => p.categoryId === c.id).length;
            const active = activeCategoryId === c.id;
            return (
              <button
                key={c.id}
                onClick={() => setActiveCategoryId(c.id)}
                className={`w-full text-start px-3 py-3 rounded-xl mb-1 font-medium transition-colors ${
                  active ? "bg-primary text-primary-foreground shadow-md" : "hover:bg-muted"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: c.color ? `hsl(${c.color})` : "hsl(var(--primary))" }}
                  />
                  <span className="truncate">{c.name}</span>
                </div>
                <div className="text-xs opacity-70 mt-0.5 num">{count}</div>
              </button>
            );
          })}
        </aside>

        {/* Products */}
        <section className="col-span-9 lg:col-span-6 flex flex-col min-h-0 gap-3">
          <div className="relative">
            <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("common.search")}
              className="ps-9 h-12 bg-card"
            />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-soft">
            {filteredProducts.length === 0 ? (
              <div className="card-surface p-10 text-center text-sm text-muted-foreground">{t("common.empty")}</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pb-2">
                {filteredProducts.map((p) => {
                  const img = p.imageUrl || pickDefaultImage(p.id);
                  return (
                    <button
                      key={p.id}
                      onClick={() => onProductClick(p)}
                      className="group card-surface text-start p-3 hover:border-primary hover:shadow-md transition-all active:scale-[0.98] overflow-hidden"
                    >
                      <div className="aspect-square rounded-xl bg-muted mb-3 overflow-hidden relative">
                        <img
                          src={img}
                          alt={p.name}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        {p.modifierGroupIds.length > 0 && (
                          <span className="absolute top-2 end-2 text-[10px] font-bold uppercase tracking-wide bg-accent text-accent-foreground px-1.5 py-0.5 rounded shadow">
                            {locale === "ar" ? "خيارات" : "opt"}
                          </span>
                        )}
                      </div>
                      <div className="font-semibold text-sm leading-tight line-clamp-2 min-h-[2.5rem]">{p.name}</div>
                      <div className="mt-2 text-base font-bold text-primary num">{money(p.price)}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Cart */}
        <aside className="col-span-12 lg:col-span-4 card-elevated flex flex-col min-h-0">
          <div className="p-4 border-b flex items-center justify-between">
            <div className="font-bold text-lg">{t("pos.cart")}</div>
            <Button variant="ghost" size="sm" onClick={clearCart} disabled={cart.length === 0} className="text-destructive hover:text-destructive gap-1">
              <Trash2 className="h-4 w-4" /> {t("pos.clearCart")}
            </Button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-soft p-3">
            {cart.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center text-sm text-muted-foreground p-6">
                {t("pos.emptyCart")}
              </div>
            ) : (
              <ul className="space-y-2">
                {cart.map((l) => (
                  <li key={l.key} className="rounded-xl border bg-card p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-sm truncate">{l.product.name}</div>
                        {l.modifiers.length > 0 && (
                          <div className="text-xs text-muted-foreground mt-0.5 truncate">
                            {l.modifiers.map((m) => m.name).join(" • ")}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground mt-1 num">
                          {money(lineUnitPrice(l))} × {l.quantity}
                        </div>
                      </div>
                      <button onClick={() => removeLine(l.key)} className="p-1 rounded hover:bg-muted text-muted-foreground"><X className="h-4 w-4" /></button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => updateQty(l.key, -1)}><Minus className="h-3.5 w-3.5" /></Button>
                        <div className="w-8 text-center font-semibold num">{l.quantity}</div>
                        <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => updateQty(l.key, 1)}><Plus className="h-3.5 w-3.5" /></Button>
                      </div>
                      <div className="font-bold num">{money(lineTotal(l))}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2 items-center">
              <Label htmlFor="discount" className="text-sm">{t("pos.discount")}</Label>
              <Input
                id="discount" type="number" min={0} value={discount || ""}
                onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                placeholder="0" className="h-10 text-end num"
              />
            </div>

            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">{t("common.subtotal")}</span><span className="num">{money(subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">{t("common.discount")}</span><span className="num">- {money(discount || 0)}</span></div>
              <div className="flex justify-between text-lg font-bold pt-2 border-t"><span>{t("common.total")}</span><span className="text-primary num">{money(total)}</span></div>
            </div>

            <div>
              <div className="text-xs font-semibold text-muted-foreground mb-1.5">{t("pos.payment")}</div>
              <div className="grid grid-cols-3 gap-2">
                <PayBtn active={paymentMethod === "cash"} onClick={() => setPaymentMethod("cash")} icon={<Coins className="h-4 w-4" />} label={t("pos.cash")} />
                <PayBtn active={paymentMethod === "card"} onClick={() => setPaymentMethod("card")} icon={<CreditCard className="h-4 w-4" />} label={t("pos.card")} />
                <PayBtn active={paymentMethod === "debt"} onClick={() => setPaymentMethod("debt")} icon={<UserCheck className="h-4 w-4" />} label={t("pos.debt")} />
              </div>
              {paymentMethod === "debt" && (
                <div className="mt-2">
                  <Select value={customerId} onValueChange={setCustomerId}>
                    <SelectTrigger className="h-10"><SelectValue placeholder={t("pos.selectCustomer")} /></SelectTrigger>
                    <SelectContent>
                      {customers.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <Button
              size="lg"
              className="w-full h-14 text-base font-bold bg-gradient-primary shadow-glow"
              disabled={!canComplete || completeMut.isPending}
              onClick={() => completeMut.mutate()}
            >
              {t("pos.complete")} • <span className="num ms-1">{money(total)}</span>
            </Button>
          </div>
        </aside>
      </div>

      <ModifierDialog
        product={modifierProduct}
        groups={modifierGroups}
        onClose={() => setModifierProduct(null)}
        onConfirm={(mods) => {
          if (modifierProduct) addProduct(modifierProduct, mods);
          setModifierProduct(null);
        }}
      />
    </div>
  );
}

function PayBtn({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-12 rounded-xl border text-xs font-semibold flex flex-col items-center justify-center gap-1 transition-all ${
        active ? "border-primary bg-primary-soft text-primary shadow-sm" : "bg-card hover:border-primary/50"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function ModifierDialog({
  product, groups, onClose, onConfirm,
}: {
  product: Product | null;
  groups: ModifierGroup[];
  onClose: () => void;
  onConfirm: (mods: OrderItemModifier[]) => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const productGroups = useMemo(
    () => (product ? groups.filter((g) => product.modifierGroupIds.includes(g.id)) : []),
    [product, groups],
  );
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  // Reset on product change
  useMemo(() => {
    setSelected(Object.fromEntries(productGroups.map((g) => [g.id, []])));
  }, [product?.id]);

  const toggle = (g: ModifierGroup, optionId: string) => {
    setSelected((prev) => {
      const cur = prev[g.id] ?? [];
      if (g.selectionType === "single") return { ...prev, [g.id]: [optionId] };
      if (cur.includes(optionId)) return { ...prev, [g.id]: cur.filter((x) => x !== optionId) };
      const max = g.maxSelect ?? 99;
      if (cur.length >= max) return prev;
      return { ...prev, [g.id]: [...cur, optionId] };
    });
  };

  const valid = productGroups.every((g) => {
    const cur = selected[g.id] ?? [];
    if (g.required && cur.length < (g.minSelect ?? 1)) return false;
    return true;
  });

  const handleConfirm = () => {
    const mods: OrderItemModifier[] = [];
    for (const g of productGroups) {
      for (const optId of selected[g.id] ?? []) {
        const opt = g.options.find((o) => o.id === optId);
        if (opt) mods.push({ groupId: g.id, optionId: opt.id, name: opt.name, priceDelta: opt.priceDelta });
      }
    }
    onConfirm(mods);
  };

  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{product?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-5 max-h-[60vh] overflow-y-auto scroll-soft">
          {productGroups.map((g) => (
            <div key={g.id}>
              <div className="flex items-center justify-between mb-2">
                <div className="font-semibold">{g.name}</div>
                <div className="text-xs text-muted-foreground">
                  {g.required ? t("common.required") : t("common.optional")} • {g.selectionType === "single" ? t("modifiers.single") : t("modifiers.multiple")}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {g.options.map((o) => {
                  const isSel = (selected[g.id] ?? []).includes(o.id);
                  return (
                    <button
                      key={o.id}
                      onClick={() => toggle(g, o.id)}
                      className={`p-3 rounded-xl border text-start transition-all ${
                        isSel ? "border-primary bg-primary-soft" : "hover:border-primary/40"
                      }`}
                    >
                      <div className="font-medium text-sm">{o.name}</div>
                      {o.priceDelta !== 0 && (
                        <div className="text-xs text-muted-foreground num mt-0.5">+ {money(o.priceDelta)}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button onClick={handleConfirm} disabled={!valid} className="bg-gradient-primary">{t("pos.addToCart")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
