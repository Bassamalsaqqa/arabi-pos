import { merchantSnapshot, useMerchantReturn } from "@/hooks/merchantReads";
import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Package, Plus, Search, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { buildCatalog } from "@/features/pos/utils/catalog";
import { useRecordParam } from "@/hooks/useRecordParam";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Product } from "@/types";
import { catalogName } from "@/utils/catalog";
import { searchKey } from "@/utils/searchKey";
import { CatalogTools } from "./components/CatalogTools";
import { ProductDialog } from "./components/ProductDialog";
import { ConfirmProductAction, ProductRow, type ProductAction } from "./components/ProductRow";
import { AdjustStockDialog, HistoryDialog } from "./components/StockDialogs";

const pageSize = 50;
const maxSelection = 500;
type Dialog = { action: "add" } | { action: ProductAction; product: Product };

export default function ProductsPage() {
  const { t, locale } = useI18n();
  const { selectedStore } = useAuth();
  const qc = useQueryClient();
  useMerchantReturn();
  const [itemId] = useRecordParam("product");
  const [params, setParams] = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const [low, setLow] = useRecordParam("lowStock");
  const limited = low === "sellable" || low === "1";
  const [search, setSearch] = useState("");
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
    const needle = searchKey(search);
    return (products.data ?? []).filter(p => (!itemId || p.id === itemId) &&
      (!category || p.categoryId === category) && (limited ? p.active : status === "all" || p.active === (status === "active")) &&
      (!limited || (p.trackStock && p.stockQty != null && p.lowStockThreshold != null && p.stockQty <= p.lowStockThreshold)) &&
      (low !== "sellable" || !p.soldOut) &&
      (!needle || lookup.search.get(p.id)?.includes(needle)));
  }, [category, itemId, limited, low, search, status, products.data, lookup]);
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
  const reset = () => { setLimit(pageSize); setSelection(new Set()); };
  const clearFilters = () => {
    reset();
    setCategory("");
    setStatus("active");
    setSearch("");
    if (itemId || limited) {
      const next = new URLSearchParams(params);
      next.delete("lowStock");
      next.delete("product");
      setParams(next, { replace: true, preventScrollReset: true });
    }
    input.current?.focus();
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
  const dialog: Dialog | undefined = chosen ?? (products.data && categories.data && adding === "1" ? { action: "add" } : undefined);
  return <PageContainer>
    <PageHeader title={t("products.title")} divider={false}
      actions={<Button size="lg" onClick={() => openDialog({ action: "add" })} disabled={!loaded}><Plus />{t("products.add")}</Button>} />
    <div className="mb-3 grid min-w-0 grid-cols-2 gap-2 rounded-2xl bg-card p-3 sm:gap-3 md:grid-cols-[minmax(15rem,2fr)_repeat(2,minmax(0,1fr))]">
      <div className="relative col-span-2 min-w-0 md:col-span-1">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-3.5 size-4 text-muted-foreground" />
        <Input ref={input} className="min-h-11 ps-9 [&:not(:placeholder-shown)]:pe-12 md:text-base" data-barcode="" autoComplete="off" aria-label={t("catalog.search")} placeholder={t("catalog.searchHint")}
          value={search} onChange={event => { reset(); setSearch(event.target.value); }} />
        {search && <Button variant="ghost" size="icon" className="absolute end-0 top-0 min-h-11 min-w-11"
          aria-label={locale === "ar" ? "مسح البحث" : "Clear search"} onClick={() => { reset(); setSearch(""); input.current?.focus(); }}><X /></Button>}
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
            <Button variant="ghost" size="sm" onClick={clearFilters}><X />{t("history.clear")}</Button>}
          {!!selected.length && <Button variant="ghost" size="sm" onClick={() => setSelection(new Set())}><X />{t("catalog.deselect")}</Button>}
        </div>
        <CatalogTools categories={categories.data!} products={filtered} selected={selected} onChanged={onChanged} />
      </div>
      {shown.length ? <ul className="min-w-0 divide-y rounded-2xl bg-card [container-type:inline-size]">
        {shown.map(p => <ProductRow key={p.id} product={p} category={byId.get(p.categoryId)} selected={selection.has(p.id)}
          onSelect={toggleOne} openDialog={openDialog} />)}
      </ul> : <EmptyState title={t(products.data!.length ? "catalog.none" : "catalog.first")} icon={<Package className="size-8" />} />}
      {filtered.length > limit && <Button className="mt-4 w-full" variant="outline" onClick={() => setLimit(limit + pageSize)}>
        {t("figures.showMore")} <bdi>{shown.length} / {filtered.length}</bdi></Button>}
    </div>}
    {dialog && (dialog.action === "add" || dialog.action === "edit" || dialog.action === "duplicate" ?
      <ProductDialog categories={categories.data ?? []} product={dialog.action === "edit" ? dialog.product : undefined}
        copyFrom={dialog.action === "duplicate" ? dialog.product : undefined} {...details} /> :
      dialog.action === "adjust" ? <AdjustStockDialog product={dialog.product} {...details} /> :
      dialog.action === "history" ? <HistoryDialog product={dialog.product} onClose={onClose} /> :
      <ConfirmProductAction action={dialog.action} product={dialog.product} {...details} />)}
  </PageContainer>;
}
