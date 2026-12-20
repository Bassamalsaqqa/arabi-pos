import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useRecordParam } from "@/hooks/useRecordParam";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, EmptyState, FilterBar } from "@/components/PageHeader";
import { StatusPill } from "@/components/StatusPill";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Pencil, Search, Archive, ArchiveRestore, Copy, Boxes, History } from "lucide-react";
import type { Category, ModifierGroup, Product, ProductType, ProductUnit, StockMovementReason } from "@/types";
import { toast } from "sonner";
import { pickDefaultImage } from "@/assets/products";
import { AmountInput } from "@/components/AmountInput";
import { parseLocalizedNumber, readMoney, readQuantity } from "@/utils/numbers";
import { CatalogTools } from "./components/CatalogTools";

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
  purchase_receipt: "products.adjust.reason.restock",
  supplier_return: "products.adjust.reason.return",
  transfer_out: "products.adjust.reason.correction",
  transfer_in: "products.adjust.reason.restock",
};

function StockBadge({ p, t }: { p: Product; t: (k: TranslationKey) => string }) {
  if (!p.trackStock) {
    return <StatusPill tone="neutral">{t("products.stock.notTracked")}</StatusPill>;
  }
  const qty = p.stockQty ?? 0;
  const threshold = p.lowStockThreshold ?? 5;
  if (qty <= 0) return <StatusPill tone="danger">{t("products.stock.out")}</StatusPill>;
  if (qty <= threshold) return <StatusPill tone="warning">{t("products.stock.low")} · <span className="num">{qty}</span></StatusPill>;
  return <StatusPill tone="success">{t("products.stock.in")} · <span className="num">{qty}</span></StatusPill>;
}

export default function ProductsPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const money = useMoney();
  const { user } = useAuth();

  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: groups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });

  const [itemId, focusItem] = useRecordParam("product");
  const [lowStock, showLowStock] = useRecordParam("lowStock");
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">(itemId ? "all" : "active");
  const lowStockOnly = lowStock === "1";
  const [edit, setEdit] = useState<Product | null>(null);
  const [openAdd, setOpenAdd] = useState(false);
  const [adjustFor, setAdjustFor] = useState<Product | null>(null);
  const [historyFor, setHistoryFor] = useState<Product | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const { data: matches = [] } = useQuery({
    queryKey: ["products", { activeFilter, categoryId, lowStockOnly, search }],
    queryFn: () => api.products.list({
      active: activeFilter,
      categoryId: categoryId || undefined,
      lowStock: lowStockOnly || undefined,
      search: search.trim() || undefined,
    }),
  });

  const products = itemId ? matches.filter(p => p.id === itemId) : matches;
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["products"] });
    qc.invalidateQueries({ queryKey: ["stockMovements"] });
  };
  const selected = products.filter((product) => selectedIds.has(product.id));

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
        eyebrow={t("nav.group.catalog")}
        title={t("products.title")}
        actions={<AnimatedButton variant="sweep" onClick={() => setOpenAdd(true)}>{t("products.add")}</AnimatedButton>}
      />

      {itemId && <Button variant="outline" onClick={() => focusItem()}>{t("history.clear")}</Button>}
      <FilterBar label={t("common.search")}>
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
        <label className="inline-flex items-center gap-2 text-sm h-10 px-3 rounded-md border bg-card cursor-pointer">
          <Checkbox checked={lowStockOnly} onCheckedChange={(v) => showLowStock(v ? "1" : undefined)} />
          {t("products.lowStockOnly")}
        </label>
      </FilterBar>
      <CatalogTools products={products} categories={categories} selected={selected} onChanged={() => {
        setSelectedIds(new Set());
        invalidate();
      }} />

      {products.length === 0 ? (
        <EmptyState
          title={t("branch.empty.title")}
          hint={t("branch.empty.hint")}
          icon={<Boxes className="h-5 w-5" />}
          action={<AnimatedButton variant="sweep" onClick={() => setOpenAdd(true)}>{t("products.add")}</AnimatedButton>}
        />
      ) : (
        <div className="surface-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="w-10"><Checkbox checked={products.length > 0 && selected.length === products.length} onCheckedChange={(checked) => setSelectedIds(checked ? new Set(products.map((product) => product.id)) : new Set())} aria-label={t("products.selectAll")} /></th>
                  <th>{t("common.name")}</th>
                  <th className="hidden md:table-cell">{t("common.category")}</th>
                  <th className="hidden lg:table-cell">{t("products.sku")}</th>
                  <th className="hidden lg:table-cell">{t("products.type")}</th>
                  <th className="!text-end">{t("common.price")}</th>
                  <th className="!text-end hidden xl:table-cell">{t("common.cost")}</th>
                  <th className="!text-center">{t("common.status")}</th>
                  <th className="!text-center">{t("products.stockQty")}</th>
                  <th className="!text-end">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => {
                  const cat = categories.find((c) => c.id === p.categoryId);
                  return (
                    <tr key={p.id}>
                      <td><Checkbox checked={selectedIds.has(p.id)} onCheckedChange={(checked) => setSelectedIds((current) => {
                        const next = new Set(current);
                        if (checked) next.add(p.id); else next.delete(p.id);
                        return next;
                      })} aria-label={p.name} /></td>
                      <td className="max-w-[16rem]">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-10 w-10 rounded-lg surface-soft overflow-hidden shrink-0">
                            <img src={p.imageUrl || pickDefaultImage(p.id)} alt={p.name} loading="lazy" className="h-full w-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium truncate">{p.name}</div>
                            {p.barcode && <div className="text-[11px] text-muted-foreground truncate num" dir="ltr">{p.barcode}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="hidden md:table-cell text-muted-foreground">{cat?.name ?? "—"}</td>
                      <td className="hidden lg:table-cell num text-xs text-muted-foreground" dir="ltr">{p.sku ?? "—"}</td>
                      <td className="hidden lg:table-cell text-xs">{p.productType ? t(TYPE_KEYS[p.productType]) : "—"}</td>
                      <td className="text-end"><Money value={p.price} className="font-semibold" /></td>
                      <td className="text-end text-muted-foreground hidden xl:table-cell">{p.cost != null ? <Money value={p.cost} /> : "—"}</td>
                      <td className="text-center">
                        <StatusPill tone={!p.active ? "neutral" : p.soldOut ? "danger" : "success"}>
                          {!p.active ? t("common.inactive") : p.soldOut ? t("products.soldOut") : t("common.active")}
                        </StatusPill>
                      </td>
                      <td className="text-center"><StockBadge p={p} t={t} /></td>
                      <td className="text-end">
                        <div className="inline-flex flex-wrap items-center justify-end gap-0.5">
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg hover:bg-muted" onClick={() => setEdit(p)} aria-label={t("common.edit")}><Pencil className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg hover:bg-muted" onClick={() => dupMut.mutate(p.id)} aria-label={t("products.duplicate")}><Copy className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg hover:bg-muted" onClick={() => setAdjustFor(p)} aria-label={t("products.adjustStock")}><Boxes className="h-4 w-4" /></Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg hover:bg-muted" onClick={() => setHistoryFor(p)} aria-label={t("products.history")}><History className="h-4 w-4" /></Button>
                          {p.active ? (
                            <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => archiveMut.mutate(p.id)} aria-label={t("products.archive")}><Archive className="h-4 w-4" /></Button>
                          ) : (
                            <Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg hover:bg-muted" onClick={() => restoreMut.mutate(p.id)} aria-label={t("products.restore")}><ArchiveRestore className="h-4 w-4" /></Button>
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
  const { t, locale } = useI18n();
  const [name, setName] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [priceDraft, setPrice] = useState("");
  const price = readMoney(priceDraft);
  const [costDraft, setCost] = useState("");
  const cost = readMoney(costDraft) ?? undefined;
  const [imageUrl, setImageUrl] = useState<string>("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>([]);
  const [sku, setSku] = useState("");
  const [barcode, setBarcode] = useState("");
  const [productType, setProductType] = useState<ProductType>("retail_item");
  const [unit, setUnit] = useState<ProductUnit>("piece");
  const [trackStock, setTrackStock] = useState<boolean>(false);
  const [stockQtyDraft, setStockQty] = useState("0");
  const stockQty = readQuantity(stockQtyDraft);
  const [lowStockThresholdDraft, setLowStockThreshold] = useState("5");
  const lowStockThreshold = readQuantity(lowStockThresholdDraft);
  const [active, setActive] = useState<boolean>(true);
  const [soldOut, setSoldOut] = useState<boolean>(false);
  const [menuVisible, setMenuVisible] = useState<boolean>(true);
  const [menuSortOrder, setMenuSortOrder] = useState<number>(0);

  // Sync local state whenever the dialog opens or the edited product changes.
  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setNameAr(initial?.nameAr ?? "");
    setDescription(initial?.description ?? "");
    setDescriptionAr(initial?.descriptionAr ?? "");
    setPrice(String(initial?.price ?? ""));
    setCost(String(initial?.cost ?? ""));
    setImageUrl(initial?.imageUrl ?? "");
    setCategoryId(initial?.categoryId ?? categories[0]?.id ?? "");
    setModifierGroupIds(initial?.modifierGroupIds ?? []);
    setSku(initial?.sku ?? "");
    setBarcode(initial?.barcode ?? "");
    setProductType(initial?.productType ?? "retail_item");
    setUnit(initial?.unit ?? "piece");
    setTrackStock(initial?.trackStock ?? false);
    setStockQty(String(initial?.stockQty ?? "0"));
    setLowStockThreshold(String(initial?.lowStockThreshold ?? "5"));
    setActive(initial?.active ?? true);
    setSoldOut(initial?.soldOut ?? false);
    setMenuVisible(initial?.menuVisible ?? true);
    setMenuSortOrder(initial?.menuSortOrder ?? 0);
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>{locale === "ar" ? "الاسم بالإنجليزية" : "English name"}</Label><Input autoFocus dir="ltr" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>{locale === "ar" ? "الاسم بالعربية" : "Arabic name"}</Label><Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>{locale === "ar" ? "الوصف بالإنجليزية" : "English description"}</Label><Input dir="ltr" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>{locale === "ar" ? "الوصف بالعربية" : "Arabic description"}</Label><Input dir="rtl" value={descriptionAr} onChange={(e) => setDescriptionAr(e.target.value)} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("common.price")}</Label>
              <AmountInput aria-label={t("common.price")} value={priceDraft} onValueChange={setPrice} className="text-end num" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("common.cost")}</Label>
              <AmountInput aria-label={t("common.cost")} value={costDraft} onValueChange={setCost} className="text-end num" />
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
              <Switch checked={menuVisible} onCheckedChange={setMenuVisible} />
              <span className="text-sm font-medium">{locale === "ar" ? "إظهار في القائمة الإلكترونية" : "Show on online menu"}</span>
            </label>
            <div className="space-y-1.5"><Label>{locale === "ar" ? "ترتيب القائمة" : "Menu order"}</Label><Input type="text" inputMode="numeric" value={menuSortOrder} onChange={(e) => setMenuSortOrder(Math.max(0, Math.trunc(parseLocalizedNumber(e.target.value) || 0)))} className="num" /></div>
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={soldOut} onCheckedChange={setSoldOut} />
              <span className="text-sm font-medium">{soldOut ? t("products.soldOut") : t("products.available")}</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <Switch checked={trackStock} onCheckedChange={setTrackStock} />
              <span className="text-sm font-medium">{t("products.trackStock")}</span>
            </label>
            {trackStock && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>{t("products.stockQty")}</Label>
                  <AmountInput quantity aria-label={t("products.stockQty")} value={stockQtyDraft} onValueChange={setStockQty} className="text-end num" />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("products.lowStockThreshold")}</Label>
                  <AmountInput quantity aria-label={t("products.lowStockThreshold")} value={lowStockThresholdDraft} onValueChange={setLowStockThreshold} className="text-end num" />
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
          <AnimatedButton variant="sweep" disabled={!name.trim() || !categoryId || price === null || (costDraft !== "" && cost === undefined) || (trackStock && (stockQty === null || lowStockThreshold === null))}
            onClick={() => onSubmit({
              name: name.trim(), nameAr: nameAr.trim() || undefined, description: description.trim() || undefined, descriptionAr: descriptionAr.trim() || undefined, price: price!, cost, categoryId, modifierGroupIds,
              imageUrl: imageUrl.trim() || undefined,
              sku: sku.trim() || undefined,
              barcode: barcode.trim() || undefined,
              productType, unit,
              trackStock, stockQty: trackStock ? stockQty! : undefined,
              lowStockThreshold: trackStock ? lowStockThreshold! : undefined,
              active, soldOut, menuVisible, menuSortOrder,
            })}>
            {t("common.save")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AdjustStockDialog({ product, onClose, onSubmit }: { product: Product | null; onClose: () => void; onSubmit: (delta: number, reason: StockMovementReason, note?: string) => void }) {
  const { t } = useI18n();
  const [deltaDraft, setDelta] = useState("");
  const delta = readQuantity(deltaDraft, true) ?? 0;
  const [reason, setReason] = useState<StockMovementReason>("restock");
  const [note, setNote] = useState("");

  // Reset whenever a new product is selected (or dialog reopens).
  useEffect(() => {
    if (!product) return;
    setDelta("");
    setReason("restock");
    setNote("");
  }, [product]);

  const current = product?.stockQty ?? 0;
  const next = Math.round((current + delta) * 1000) / 1000;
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
              <AmountInput quantity autoFocus signed aria-label={t("products.adjust.delta")} value={deltaDraft} onValueChange={setDelta} className="text-end num h-12 text-lg" />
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
          <AnimatedButton variant="sweep" disabled={delta === 0 || invalid} onClick={() => onSubmit(delta, reason, note.trim() || undefined)}>
            {t("common.save")}
          </AnimatedButton>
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
