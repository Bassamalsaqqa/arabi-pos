import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, Pencil, Search, Archive, ArchiveRestore, Copy, Boxes, History } from "lucide-react";
import type { Category, ModifierGroup, Product, ProductType, ProductUnit, StockMovementReason } from "@/types";
import { toast } from "sonner";
import { pickDefaultImage } from "@/assets/products";
import { parseLocalizedNumber } from "@/utils/numbers";

const UNIT_KEYS: Record<ProductUnit, TranslationKey> = {
  piece: "products.unit.piece",
  box: "products.unit.box",
  kg: "products.unit.kg",
  liter: "products.unit.liter",
};
const TYPE_KEYS: Record<ProductType, TranslationKey> = {
  retail_item: "products.type.retail_item",
  prepared_item: "products.type.prepared_item",
  service: "products.type.service",
};
const REASON_KEYS: Record<StockMovementReason, TranslationKey> = {
  restock: "products.adjust.reason.restock",
  correction: "products.adjust.reason.correction",
  damage: "products.adjust.reason.damage",
  waste: "products.adjust.reason.waste",
  return: "products.adjust.reason.return",
  sale: "products.adjust.reason.sale",
};

function stockBadge(p: Product, t: (k: TranslationKey) => string) {
  if (!p.trackStock) {
    return <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{t("products.stock.notTracked")}</span>;
  }
  const qty = p.stockQty ?? 0;
  const threshold = p.lowStockThreshold ?? 5;
  if (qty <= 0) return <span className="text-xs px-2 py-0.5 rounded-full bg-destructive/15 text-destructive font-semibold num">{t("products.stock.out")}</span>;
  if (qty <= threshold) return <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 font-semibold num">{t("products.stock.low")} · {qty}</span>;
  return <span className="text-xs px-2 py-0.5 rounded-full bg-success/15 text-success font-semibold num">{t("products.stock.in")} · {qty}</span>;
}

export default function ProductsPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const money = useMoney();
  const { user } = useAuth();

  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: groups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">("active");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [edit, setEdit] = useState<Product | null>(null);
  const [openAdd, setOpenAdd] = useState(false);
  const [adjustFor, setAdjustFor] = useState<Product | null>(null);
  const [historyFor, setHistoryFor] = useState<Product | null>(null);

  const { data: products = [] } = useQuery({
    queryKey: ["products", { activeFilter, categoryId, lowStockOnly, search }],
    queryFn: () => api.products.list({
      active: activeFilter,
      categoryId: categoryId || undefined,
      lowStock: lowStockOnly || undefined,
      search: search.trim() || undefined,
    }),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["products"] });
    qc.invalidateQueries({ queryKey: ["stockMovements"] });
  };

  const createMut = useMutation({
    mutationFn: (d: Omit<Product, "id" | "storeId">) => api.products.create(d),
    onSuccess: () => { invalidate(); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const updateMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Product> }) => api.products.update(id, patch),
    onSuccess: () => { invalidate(); setEdit(null); toast.success(t("common.save")); },
  });
  const archiveMut = useMutation({
    mutationFn: (id: string) => api.products.archive(id),
    onSuccess: () => { invalidate(); toast.success(t("products.archive")); },
  });
  const restoreMut = useMutation({
    mutationFn: (id: string) => api.products.restore(id),
    onSuccess: () => { invalidate(); toast.success(t("products.restore")); },
  });
  const dupMut = useMutation({
    mutationFn: (id: string) => api.products.duplicate(id),
    onSuccess: () => { invalidate(); toast.success(t("products.duplicate")); },
  });
  const adjustMut = useMutation({
    mutationFn: ({ id, delta, reason, note }: { id: string; delta: number; reason: StockMovementReason; note?: string }) =>
      api.products.adjustStock(id, { delta, reason, note, userId: user?.id }),
    onSuccess: () => { invalidate(); setAdjustFor(null); toast.success(t("products.adjustStock")); },
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("products.title")}
        actions={<Button onClick={() => setOpenAdd(true)} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("products.add")}</Button>}
      />

      <div className="card-surface p-3 mb-4 flex flex-col lg:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("common.search")} className="ps-9" />
        </div>
        <Select value={categoryId || "all"} onValueChange={(v) => setCategoryId(v === "all" ? "" : v)}>
          <SelectTrigger className="lg:w-48"><SelectValue placeholder={t("common.category")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={activeFilter} onValueChange={(v) => setActiveFilter(v as typeof activeFilter)}>
          <SelectTrigger className="lg:w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">{t("products.activeOnly")}</SelectItem>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            <SelectItem value="inactive">{t("products.inactiveOnly")}</SelectItem>
          </SelectContent>
        </Select>
        <label className="inline-flex items-center gap-2 text-sm px-3 rounded-md border bg-card cursor-pointer">
          <Checkbox checked={lowStockOnly} onCheckedChange={(v) => setLowStockOnly(!!v)} />
          {t("products.lowStockOnly")}
        </label>
      </div>

      {products.length === 0 ? (
        <EmptyState title={t("common.empty")} />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="text-start p-3">{t("common.name")}</th>
                  <th className="text-start p-3 hidden md:table-cell">{t("common.category")}</th>
                  <th className="text-start p-3 hidden lg:table-cell">{t("products.sku")}</th>
                  <th className="text-start p-3 hidden lg:table-cell">{t("products.type")}</th>
                  <th className="text-end p-3">{t("common.price")}</th>
                  <th className="text-end p-3 hidden xl:table-cell">{t("common.cost")}</th>
                  <th className="text-center p-3">{t("common.status")}</th>
                  <th className="text-center p-3">{t("products.stockQty")}</th>
                  <th className="text-end p-3">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {products.map((p) => {
                  const cat = categories.find((c) => c.id === p.categoryId);
                  return (
                    <tr key={p.id} className="hover:bg-muted/30">
                      <td className="p-3 max-w-[16rem]">
                        <div className="flex items-center gap-3 min-w-0">
                          <img src={p.imageUrl || pickDefaultImage(p.id)} alt={p.name} loading="lazy" className="h-10 w-10 rounded-lg object-cover bg-muted shrink-0" />
                          <div className="min-w-0">
                            <div className="font-medium truncate">{p.name}</div>
                            {p.barcode && <div className="text-[11px] text-muted-foreground truncate" dir="ltr">{p.barcode}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="p-3 hidden md:table-cell text-muted-foreground">{cat?.name ?? "—"}</td>
                      <td className="p-3 hidden lg:table-cell num text-xs text-muted-foreground" dir="ltr">{p.sku ?? "—"}</td>
                      <td className="p-3 hidden lg:table-cell text-xs">{p.productType ? t(TYPE_KEYS[p.productType]) : "—"}</td>
                      <td className="p-3 text-end font-semibold num">{money(p.price)}</td>
                      <td className="p-3 text-end text-muted-foreground hidden xl:table-cell num">{p.cost ? money(p.cost) : "—"}</td>
                      <td className="p-3 text-center">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${p.active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
                          {p.active ? t("common.active") : t("common.inactive")}
                        </span>
                      </td>
                      <td className="p-3 text-center">{stockBadge(p, t)}</td>
                      <td className="p-3 text-end">
                        <div className="inline-flex flex-wrap items-center justify-end gap-0.5">
                          <Button size="icon" variant="ghost" onClick={() => setEdit(p)} aria-label={t("common.edit")}><Pencil className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" onClick={() => dupMut.mutate(p.id)} aria-label={t("products.duplicate")}><Copy className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" onClick={() => setAdjustFor(p)} aria-label={t("products.adjustStock")}><Boxes className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" onClick={() => setHistoryFor(p)} aria-label={t("products.history")}><History className="h-4 w-4" /></Button>
                          {p.active ? (
                            <Button size="icon" variant="ghost" className="text-destructive" onClick={() => archiveMut.mutate(p.id)} aria-label={t("products.archive")}><Archive className="h-4 w-4" /></Button>
                          ) : (
                            <Button size="icon" variant="ghost" onClick={() => restoreMut.mutate(p.id)} aria-label={t("products.restore")}><ArchiveRestore className="h-4 w-4" /></Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ProductDialog open={openAdd} onClose={() => setOpenAdd(false)}
        categories={categories} groups={groups}
        onSubmit={(d) => createMut.mutate(d)}
      />
      <ProductDialog open={!!edit} initial={edit ?? undefined} onClose={() => setEdit(null)}
        categories={categories} groups={groups}
        onSubmit={(d) => edit && updateMut.mutate({ id: edit.id, patch: d })}
      />
      <AdjustStockDialog product={adjustFor} onClose={() => setAdjustFor(null)} onSubmit={(delta, reason, note) => adjustFor && adjustMut.mutate({ id: adjustFor.id, delta, reason, note })} />
      <HistoryDialog product={historyFor} onClose={() => setHistoryFor(null)} locale={locale} />
    </PageContainer>
  );
}

type ProductDialogSubmit = Omit<Product, "id" | "storeId">;

interface ProductDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: ProductDialogSubmit) => void;
  initial?: Product;
  categories: Category[];
  groups: ModifierGroup[];
}

function ProductDialog({ open, onClose, onSubmit, initial, categories, groups }: ProductDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [price, setPrice] = useState<number>(0);
  const [cost, setCost] = useState<number>(0);
  const [imageUrl, setImageUrl] = useState<string>("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>([]);
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const [productType, setProductType] = useState<ProductType>("retail_item");
  const [unit, setUnit] = useState<ProductUnit>("piece");
  const [trackStock, setTrackStock] = useState<boolean>(false);
  const [stockQty, setStockQty] = useState<number>(0);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(5);
  const [active, setActive] = useState<boolean>(true);

  // Sync local state whenever the dialog opens or the edited product changes.
  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setPrice(initial?.price ?? 0);
    setCost(initial?.cost ?? 0);
    setImageUrl(initial?.imageUrl ?? "");
    setCategoryId(initial?.categoryId ?? categories[0]?.id ?? "");
    setModifierGroupIds(initial?.modifierGroupIds ?? []);
    setSku(initial?.sku ?? "");
    setBarcode(initial?.barcode ?? "");
    setProductType(initial?.productType ?? "retail_item");
    setUnit(initial?.unit ?? "piece");
    setTrackStock(initial?.trackStock ?? false);
    setStockQty(initial?.stockQty ?? 0);
    setLowStockThreshold(initial?.lowStockThreshold ?? 5);
    setActive(initial?.active ?? true);
  }, [open, initial, categories]);

  const previewSrc = imageUrl || pickDefaultImage(initial?.id ?? name ?? "x");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <DialogTitle>{initial ? t("common.edit") : t("products.add")}</DialogTitle>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4 max-h-[70vh] overflow-y-auto scroll-soft">
          <div className="flex items-center gap-4">
            <img src={previewSrc} alt="" className="h-20 w-20 rounded-xl object-cover bg-muted shrink-0" />
            <div className="flex-1 space-y-1.5">
              <Label>{t("common.imageUrl")}</Label>
              <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://…" dir="ltr" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t("common.name")}</Label>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("common.price")}</Label>
              <Input type="text" inputMode="decimal" value={price || ""} onChange={(e) => setPrice(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("common.cost")}</Label>
              <Input type="text" inputMode="decimal" value={cost || ""} onChange={(e) => setCost(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("products.sku")}</Label>
              <Input value={sku} onChange={(e) => setSku(e.target.value)} dir="ltr" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("products.barcode")}</Label>
              <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} dir="ltr" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("common.category")}</Label>
              <Select value={categoryId} onValueChange={setCategoryId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("products.type")}</Label>
              <Select value={productType} onValueChange={(v) => setProductType(v as ProductType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(TYPE_KEYS) as ProductType[]).map((k) => (
                    <SelectItem key={k} value={k}>{t(TYPE_KEYS[k])}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("products.unit")}</Label>
              <Select value={unit} onValueChange={(v) => setUnit(v as ProductUnit)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(UNIT_KEYS) as ProductUnit[]).map((k) => (
                    <SelectItem key={k} value={k}>{t(UNIT_KEYS[k])}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("common.status")}</Label>
              <label className="flex items-center gap-3 h-10 rounded-md border px-3">
                <Switch checked={active} onCheckedChange={setActive} />
                <span className="text-sm">{active ? t("common.active") : t("common.inactive")}</span>
              </label>
            </div>
          </div>
          <div className="rounded-lg border p-3 space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={trackStock} onCheckedChange={setTrackStock} />
              <span className="text-sm font-medium">{t("products.trackStock")}</span>
            </label>
            {trackStock && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>{t("products.stockQty")}</Label>
                  <Input type="text" inputMode="decimal" value={stockQty || ""} onChange={(e) => setStockQty(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("products.lowStockThreshold")}</Label>
                  <Input type="text" inputMode="decimal" value={lowStockThreshold || ""} onChange={(e) => setLowStockThreshold(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
                </div>
              </div>
            )}
          </div>
          {productType === "prepared_item" && (
            <div className="rounded-lg border border-dashed p-3 bg-muted/30">
              <div className="text-sm font-medium mb-1">{t("products.recipe")}</div>
              <div className="text-xs text-muted-foreground">{t("products.recipe.add")}</div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>{t("modifiers.title")}</Label>
            <div className="space-y-1 rounded-lg border p-2">
              {groups.map((g) => (
                <label key={g.id} className="flex items-center gap-3 p-2 rounded-md hover:bg-muted cursor-pointer">
                  <Checkbox checked={modifierGroupIds.includes(g.id)} onCheckedChange={(v) => {
                    setModifierGroupIds((prev) => v ? [...prev, g.id] : prev.filter((x) => x !== g.id));
                  }} />
                  <span className="text-sm">{g.name}</span>
                </label>
              ))}
              {groups.length === 0 && <div className="text-xs text-muted-foreground p-2">{t("common.empty")}</div>}
            </div>
          </div>
        </div>
        <DialogFooter className="px-6 py-4 border-t bg-muted/30">
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!name.trim() || !categoryId} className="bg-gradient-primary"
            onClick={() => onSubmit({
              name: name.trim(), price, cost, categoryId, modifierGroupIds,
              imageUrl: imageUrl.trim() || undefined,
              sku: sku.trim() || undefined,
              barcode: barcode.trim() || undefined,
              productType, unit,
              trackStock, stockQty: trackStock ? stockQty : undefined,
              lowStockThreshold: trackStock ? lowStockThreshold : undefined,
              active,
            })}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdjustStockDialog({ product, onClose, onSubmit }: { product: Product | null; onClose: () => void; onSubmit: (delta: number, reason: StockMovementReason, note?: string) => void }) {
  const { t } = useI18n();
  const [delta, setDelta] = useState(0);
  const [reason, setReason] = useState<StockMovementReason>("restock");
  const [note, setNote] = useState("");

  // Reset whenever a new product is selected (or dialog reopens).
  useEffect(() => {
    if (!product) return;
    setDelta(0);
    setReason("restock");
    setNote("");
  }, [product]);

  const current = product?.stockQty ?? 0;
  const next = current + delta;
  const invalid = next < 0;

  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("products.adjustStock")}</DialogTitle></DialogHeader>
        {product && (
          <div className="space-y-4">
            <div className="card-surface p-3 text-sm flex items-center justify-between">
              <span className="font-medium">{product.name}</span>
              <span className="text-muted-foreground"><span className="me-1">{t("products.stock.current")}:</span><span className="num font-semibold">{current}</span></span>
            </div>
            <div>
              <Label className="mb-1.5 block">{t("products.adjust.delta")}</Label>
              <Input type="text" inputMode="decimal" autoFocus value={delta || ""} onChange={(e) => setDelta(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" />
            </div>
            <div className={`rounded-md border p-3 text-sm flex items-center justify-between ${invalid ? "border-destructive/40 bg-destructive/10 text-destructive" : "bg-muted/30"}`}>
              <span>
                <span className="text-muted-foreground me-1">{t("products.stock.preview")}:</span>
                <span className="num">{current}</span>
                <span className="mx-1">{delta >= 0 ? "+" : "−"}</span>
                <span className="num">{Math.abs(delta)}</span>
                <span className="mx-1">=</span>
                <span className="num font-semibold">{next}</span>
              </span>
              {invalid && <span className="text-xs font-semibold">{t("products.stock.negativeInvalid")}</span>}
            </div>
            <div>
              <Label className="mb-1.5 block">{t("products.adjust.reason")}</Label>
              <Select value={reason} onValueChange={(v) => setReason(v as StockMovementReason)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(REASON_KEYS) as StockMovementReason[]).filter((k) => k !== "sale").map((k) => (
                    <SelectItem key={k} value={k}>{t(REASON_KEYS[k])}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="mb-1.5 block">{t("products.adjust.note")}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={delta === 0 || invalid} className="bg-gradient-primary" onClick={() => onSubmit(delta, reason, note.trim() || undefined)}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ product, onClose, locale }: { product: Product | null; onClose: () => void; locale: "ar" | "en" }) {
  const { t } = useI18n();
  const { data: list = [] } = useQuery({
    queryKey: ["stockMovements", product?.id],
    queryFn: () => (product ? api.products.movements(product.id) : Promise.resolve([])),
    enabled: !!product,
  });
  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{t("products.history")} — {product?.name}</DialogTitle></DialogHeader>
        <div className="max-h-[55vh] overflow-y-auto scroll-soft divide-y">
          {list.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">{t("common.empty")}</div> : list.map((m) => (
            <div key={m.id} className="py-2 flex items-center justify-between gap-3 text-sm">
              <div>
                <div className="font-medium">{t(REASON_KEYS[m.reason])}</div>
                <div className="text-xs text-muted-foreground">{formatDateTime(m.createdAt, locale)}{m.note ? ` · ${m.note}` : ""}</div>
              </div>
              <div className={`num font-semibold ${m.delta >= 0 ? "text-success" : "text-destructive"}`}>{m.delta > 0 ? `+${m.delta}` : m.delta}</div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
