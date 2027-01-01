import { merchantSnapshot, useMerchantReturn } from "@/hooks/merchantReads";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Package, Plus, Search, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { CameraScan } from "@/components/CameraScan";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QuickProduct } from "@/components/QuickProduct";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { buildCatalog } from "@/features/pos/utils/catalog";
import { useRecordParam } from "@/hooks/useRecordParam";
import { scanEvent } from "@/hooks/useScannerGuard";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Product } from "@/types";
import { catalogName } from "@/utils/catalog";
import { toWesternDigits } from "@/utils/numbers";
import { resolveScan } from "@/utils/resolveScan";
import { searchKey } from "@/utils/searchKey";
import { CatalogTools } from "./components/CatalogTools";
import { ProductDialog } from "./components/ProductDialog";
import { ConfirmProductAction, ProductRow, type ProductAction } from "./components/ProductRow";
import { AdjustStockDialog, HistoryDialog } from "./components/StockDialogs";

const pageSize = 50;
const maxSelection = 500;
type Dialog = { action: "add" } | { action: "quick"; code: string } | { action: ProductAction; product: Product };

export default function ProductsPage() {
  const { t, locale } = useI18n();
  const { selectedStore, abilities = [], restricted } = useAuth();
  const canCreate = !restricted && hasAbility(abilities, "catalog.write");
  const canAdjust = canCreate && hasAbility(abilities, "inventory.adjust");
  const qc = useQueryClient();
  useMerchantReturn();
  const [itemId] = useRecordParam("product");
  const [params, setParams] = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const [low, setLow] = useRecordParam("lowStock");
  const limited = low === "sellable" || low === "1";
  const [search, setSearch] = useState("");
  const [scanned, setScanned] = useState(false);
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState(itemId ? "all" : "active");
  const [adding, setAdding] = useRecordParam("new");
  const [chosen, setDialog] = useState<Dialog>();
  const [limit, setLimit] = useState(pageSize);
  const [selection, setSelection] = useState(new Set<string>());
  const products = useQuery({
    queryKey: ["products", "catalog", selectedStore?.id], queryFn: ({ signal }) => api.products.list({ active: "all" }, signal), staleTime: 0,
  });
  const categories = useQuery({ queryKey: ["categories"], queryFn: api.categories.list });
  const byId = useMemo(() => new Map(categories.data?.map(c => [c.id, c])), [categories.data]);
  const lookup = useMemo(() => buildCatalog(products.data ?? []), [products.data]);
  const filtered = useMemo(() => {
    if (scanned) {
      const candidates = lookup.codes.get(search.toLowerCase()) ?? [];
      const match = resolveScan(candidates, search);
      if (match === "ambiguous") return candidates;
      return match ? [match] : [];
    }
    const needle = searchKey(search);
    return (products.data ?? []).filter(p => (!itemId || p.id === itemId) &&
      (!category || p.categoryId === category) && (limited ? p.active : status === "all" || p.active === (status === "active")) &&
      (!limited || (p.trackStock && p.stockQty != null && p.lowStockThreshold != null && p.stockQty <= p.lowStockThreshold)) &&
      (low !== "sellable" || !p.soldOut) &&
      (!needle || lookup.search.get(p.id)?.includes(needle)));
  }, [category, itemId, limited, low, search, scanned, status, products.data, lookup]);
  const shown = filtered.slice(0, limit);
  const selected = filtered.filter(p => p.active && selection.has(p.id));
  const visible = shown.filter(p => p.active);
  const all = !!visible.length && visible.every(p => selection.has(p.id));
  const full = selection.size >= maxSelection;
  const toggleOne = useCallback((id: string, add: boolean) => {
    if (add && full) return toast.warning(t("catalog.max"));
    setSelection(current => {
      if (add && current.size >= maxSelection) return current;
      const next = new Set(current);
      if (add) next.add(id);
      else next.delete(id);
      return next;
    });
  }, [full, t]);
  const togglePage = () => {
    const next = new Set(selection);
    for (const p of visible) {
      if (all) next.delete(p.id);
      else next.add(p.id);
    }
    if (next.size > maxSelection) return toast.warning(t("catalog.max"));
    setSelection(next);
  };
  const reset = () => { setLimit(pageSize); setSelection(new Set()); setScanned(false); };
  const clearFilters = (code = "") => {
    reset();
    setCategory("");
    setStatus(code ? "all" : "active");
    setSearch(code);
    setScanned(!!code);
    if (itemId || limited) {
      const next = new URLSearchParams(params);
      next.delete("lowStock");
      next.delete("product");
      setParams(next, { replace: true, preventScrollReset: true });
    }
    if (!code) input.current?.focus();
  };
  const openDialog = useCallback((next: Dialog) => {
    toast.dismiss("catalog-saved");
    setDialog(next);
  }, []);
  const onClose = () => {
    if (adding) setAdding();
    setDialog(undefined);
  };
  const onChanged = () => {
    void qc.cancelQueries({ predicate: merchantSnapshot });
    for (const key of ["products", "categories", "stockMovements", "reports", "report"]) void qc.invalidateQueries({ queryKey: [key] });
    setSelection(new Set());
    onClose();
  };
  const details = { onChanged, onClose };
  const loaded = products.isSuccess && products.fetchStatus === "idle" && !!categories.data;
  const scan = (raw: string, adjust = false) => {
    const code = toWesternDigits(raw.trim());
    if (!code) return;
    clearFilters(code);
    if (document.activeElement === input.current) input.current?.select();
    if (!adjust || !canAdjust || !loaded) return;
    const match = resolveScan(lookup.codes.get(code.toLowerCase()) ?? [], code);
    // A scan only selects the item. The operator must still review the change and save.
    if (match && match !== "ambiguous" && match.active && match.trackStock) openDialog({ action: "adjust", product: match });
  };
  useEffect(() => {
    const node = input.current;
    const receive = (event: Event) => scan((event as CustomEvent<string>).detail);
    node?.addEventListener(scanEvent, receive);
    return () => node?.removeEventListener(scanEvent, receive);
  });
  const dialog: Dialog | undefined = chosen ?? (canCreate && products.data && categories.data && adding === "1" ? { action: "add" } : undefined);
  const cameraAction = (id: string, label: string, adjust = false) => <div role="group" aria-labelledby={id}>
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
      <CameraScan disabled={!loaded} onScan={code => scan(code, adjust)} />
      <span id={id}>{label}</span>
    </label>
  </div>;
  return <PageContainer>
    <PageHeader title={t("products.title")} divider={false}
      actions={<>
        {cameraAction("catalog-lookup", locale === "ar" ? "السعر والمخزون" : "Price and stock")}
        {canAdjust && cameraAction("catalog-adjust", locale === "ar" ? "مسح لتعديل المخزون" : "Scan to adjust stock", true)}
        {canCreate && <Button size="lg" onClick={() => openDialog({ action: "add" })} disabled={!loaded}><Plus />{t("products.add")}</Button>}
      </>} />
    <div className="mb-3 grid min-w-0 grid-cols-2 gap-2 rounded-2xl bg-card p-3 sm:gap-3 md:grid-cols-[minmax(15rem,2fr)_repeat(2,minmax(0,1fr))]">
      <div className="relative col-span-2 min-w-0 md:col-span-1">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-3.5 size-4 text-muted-foreground" />
        <Input ref={input} className="min-h-11 ps-9 [&:not(:placeholder-shown)]:pe-12 md:text-base" data-barcode="" autoComplete="off" aria-label={t("catalog.search")} placeholder={t("catalog.searchHint")}
          value={search} onChange={event => { reset(); setSearch(event.target.value); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.shiftKey || (event.key !== "Enter" && event.key !== "Tab")) return;
            const code = toWesternDigits(search.trim());
            // Keep ordinary name searches and keyboard navigation intact.
            const needle = searchKey(code);
            if (lookup.codes.has(code.toLowerCase()) || /^\d+$/.test(code)
              || !filtered.some(p => searchKey([p.name, p.nameAr].join(" ")).includes(needle))) scan(code);
          }} />
        {search && <Button variant="ghost" size="icon" className="absolute end-0 top-0 min-h-11 min-w-11"
          aria-label={locale === "ar" ? "مسح البحث" : "Clear search"} onClick={() => {
            if (scanned) return clearFilters();
            reset(); setSearch(""); input.current?.focus();
          }}><X /></Button>}
      </div>
      <NativeSelect className="min-h-11" value={category} aria-label={t("common.category")} onChange={event => { reset(); setCategory(event.target.value); }}>
        <option value="">{t("pos.allCategories")}</option>
        {categories.data?.map(c => <option value={c.id} key={c.id}>{catalogName(c, locale)}</option>)}
      </NativeSelect>
      <NativeSelect className="min-h-11" value={low === "1" ? "low" : low === "sellable" ? low : status} aria-label={t("common.status")} onChange={event => {
        reset();
        const value = event.target.value;
        setLow(value === "low" ? "1" : value === "sellable" ? value : undefined);
        setStatus(value === "low" || value === "sellable" ? "active" : value);
      }}>
        <option value="active">{t("products.activeOnly")}</option>
        <option value="low">{t("products.lowStockOnly")}</option>
        <option value="sellable">{t("products.lowAvailable")}</option>
        <option value="inactive">{t("products.inactiveOnly")}</option>
        <option value="all">{t("common.all")}</option>
      </NativeSelect>
    </div>
    {(!products.isSuccess || products.fetchStatus !== "idle") && <QueryState query={products} />}
    {categories.isError && <QueryState query={categories} />}
    {/* Keep open import and bulk dialogs mounted while the catalog refreshes. */}
    {products.data && categories.data && <div hidden={!loaded}>
      <div className="my-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          {!!visible.length && <label className="grid size-11 cursor-pointer place-items-center">
            <input className="size-5 accent-primary" type="checkbox" aria-label={t("catalog.selectPage")} checked={all}
              ref={element => { if (element) element.indeterminate = !all && visible.some(p => selection.has(p.id)); }}
              onChange={togglePage} />
          </label>}
          <span aria-live="polite" className="tabular-nums">{selected.length ? t("products.selected") : t("products.title")} · {selected.length || filtered.length}</span>
          {(itemId || limited || category || status !== "active" || (search && !shown.length)) &&
            <Button variant="ghost" size="sm" onClick={() => clearFilters()}><X />{t("history.clear")}</Button>}
          {!!selected.length && <Button variant="ghost" size="sm" onClick={() => setSelection(new Set())}><X />{t("catalog.deselect")}</Button>}
        </div>
        <CatalogTools categories={categories.data!} products={filtered} selected={selected} onChanged={onChanged} />
      </div>
      {scanned && filtered.length > 1 && <p role="alert" className="mb-2 font-medium">{t("pos.scan.multiple")}</p>}
      {shown.length ? <ul className="min-w-0 divide-y rounded-2xl bg-card [container-type:inline-size]">
        {shown.map(p => <ProductRow key={p.id} product={p} category={byId.get(p.categoryId)} selected={selection.has(p.id)}
          canAdjust={canAdjust && (!scanned || filtered.length === 1)} onSelect={toggleOne} openDialog={openDialog} />)}
      </ul> : <EmptyState title={t(scanned ? "pos.scan.notFound" : products.data!.length ? "catalog.none" : "catalog.first")}
        icon={<Package className="size-8" />} action={scanned && canCreate &&
          <Button onClick={() => openDialog({ action: "quick", code: search })}>
            <Plus />{locale === "ar" ? "تسجيل هذا الرمز" : "Register this code"}
          </Button>} />}
      {filtered.length > limit && <Button className="mt-4 w-full" variant="outline" onClick={() => setLimit(limit + pageSize)}>
        {t("figures.showMore")} <bdi>{shown.length} / {filtered.length}</bdi></Button>}
    </div>}
    {dialog && (dialog.action === "quick" ? <QuickProduct code={dialog.code} onClose={onClose} onCreated={onClose} /> :
      dialog.action === "add" || dialog.action === "edit" || dialog.action === "duplicate" ?
      <ProductDialog products={products.data} canAdjust={canAdjust} categories={categories.data ?? []} product={dialog.action === "edit" ? dialog.product : undefined}
        copyFrom={dialog.action === "duplicate" ? dialog.product : undefined} {...details} /> :
      dialog.action === "adjust" ? <AdjustStockDialog product={dialog.product} expectedScanCode={scanned ? search : undefined} {...details} /> :
      dialog.action === "history" ? <HistoryDialog product={dialog.product} onClose={onClose} /> :
      <ConfirmProductAction action={dialog.action} product={dialog.product} {...details} />)}
  </PageContainer>;
}
