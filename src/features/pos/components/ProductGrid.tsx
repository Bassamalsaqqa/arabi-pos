import { useContext, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Barcode, Undo2, Plus, SlidersHorizontal, Clock3, LayoutGrid, Rows3, Search, Star, X } from "lucide-react";
import { searchKey } from "@/utils/searchKey";
import { formatQuantity } from "@/utils/numbers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ProductThumbnail } from "@/components/ProductThumbnail";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { useScanSuffix } from "../hooks/useBarcodeEntry";
import { TicketQuantities } from "../ticketQuantities";
import { CategoryRail } from "./CategoryRail";
import type { Category, Product } from "@/types";
import { scopedPreferenceKey } from "@/services/preferences";
import { catalogImage, catalogName, stockLabel } from "@/utils/catalog";

// Clearing for a scan returns a way to restore its code until the next edit.
export type ClearProductSearch = () => (code: string, unmatched?: boolean) => boolean;

interface ProductGridProps {
  catalogReady: boolean;
  products: Product[];
  categories: Category[];
  onCategory: (id: string | null) => void;
  categoryId: string | null;
  searchIndex: ReadonlyMap<string, string>;
  clearSearchRef: RefObject<ClearProductSearch>;
  unavailable?: boolean;
  onProductClick: (product: Product) => void;
  onScanCode: (code: string) => void;
  onOpenScanner?: () => void;
  onUndoScan?: () => void;
  onCreate?: (code: string) => void;
  money: (amount: number) => string;
  searchInputRef?: RefObject<HTMLInputElement>;
}

type LayoutMode = "grid" | "list";

const FAV_KEY = "pos.favorites.v1";
const RECENT_KEY = "pos.recent-products.v1";
const LAYOUT_KEY = "pos.layout.v1";
// Keep startup and new searches small. Fill the first batch before adding more on wide screens.
const INITIAL_TILES = 24;
const PAGE_SIZE = 48;

function loadFavorites(): Set<string> {
  try {
    const raw = localStorage.getItem(scopedPreferenceKey(FAV_KEY));
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(arr) ? (arr.filter((x) => typeof x === "string") as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveFavorites(favs: Set<string>) {
  try {
    localStorage.setItem(scopedPreferenceKey(FAV_KEY), JSON.stringify(Array.from(favs)));
  } catch {
    /* ignore */
  }
}

function loadRecent(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(scopedPreferenceKey(RECENT_KEY)) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string").slice(0, 24) : [];
  } catch {
    return [];
  }
}

type StockState = "out" | "low" | "in" | "unknown";
function getStockState(product: Product): { state: StockState; qty?: number } {
  if (product.soldOut) return { state: "out", qty: product.stockQty };
  // Only products that explicitly opt into trackStock have stock state.
  // Prepared/service items typically have trackStock=false and must NOT be
  // shown as out-of-stock.
  if (product.trackStock !== true) return { state: "unknown" };
  const qty = typeof product.stockQty === "number" ? product.stockQty : 0;
  const threshold = typeof product.lowStockThreshold === "number" ? product.lowStockThreshold : 5;
  if (qty <= 0) return { state: "out", qty };
  if (qty <= threshold) return { state: "low", qty };
  return { state: "in", qty };
}

function QuantityBadge({ product }: { product: Product }) {
  const quantity = useContext(TicketQuantities).get(product.id);
  const { locale } = useI18n();
  if (!quantity) return null;
  return <bdi className="till-quantity">
    <span className="sr-only">{locale === "ar" ? "في الفاتورة " : "On ticket "}</span>
    {formatQuantity(quantity / 1000, product.unit, locale)}
  </bdi>;
}

interface ProductTileProps extends Pick<ProductGridProps, "money" | "unavailable"> {
  product: Product;
  list: boolean;
  pinned: boolean;
  onChoose: (product: Product) => void;
  onTogglePin: (id: string) => void;
}

const ProductTile = memo(function ProductTile({ product, list, pinned, unavailable, money, onChoose, onTogglePin }: ProductTileProps) {
  const { t, locale } = useI18n();
  const name = catalogName(product, locale);
  const image = catalogImage(product.imageUrl);
  const stock = getStockState(product);
  const out = stock.state === "out";
  const low = stock.state === "low";
  const stockStatus = out ? t("pos.stock.out") : low ? t("pos.stock.low") + " · " + formatQuantity(stock.qty!, product.unit, locale) : list && stock.qty != null ? t("products.available") + " · " + formatQuantity(stock.qty, product.unit, locale) : "";
  const Cue = product.modifierGroupIds.length || product.unit === "kg" || product.unit === "liter" ? SlidersHorizontal : Plus;
  return (
    <div className="relative min-w-0" data-wide={product.price >= 10000 || undefined}>
      <button type="button" disabled={unavailable || out} onClick={() => onChoose(product)}
        className={cn("flex h-full w-full bg-card text-start [overflow-wrap:anywhere] enabled:hover:bg-primary/[0.05]",
          list ? "min-h-16 flex-wrap items-center gap-2 px-3 py-2 pe-14" : "min-h-28 flex-col items-stretch gap-1 rounded-2xl p-3")}
      >
        {image && <ProductThumbnail src={image} key={image}
          className={cn("rounded-lg object-contain", list ? "size-11 shrink-0" : "h-24 w-full px-4")} />}
        {/* A failed thumbnail unmounts. Leave room for the pin beside the name. */}
        <div className={cn("min-w-0 flex-1", !list && image && "first:pe-9")}>
          <div className="text-[1.0625rem] font-bold leading-snug"><bdi>{name}</bdi></div>
          {(list || image) && <bdi dir="ltr" className="block text-sm text-muted-foreground">{product.sku || product.barcode}</bdi>}
          {stockStatus && <span className={cn("block text-sm font-medium", out ? "text-destructive" : "text-foreground")}>{stockStatus}</span>}
        </div>
        {list && <QuantityBadge product={product} />}
        {!list && !image && <div className="order-first flex min-h-9 flex-wrap items-center gap-x-1 pe-9 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <QuantityBadge product={product} />
          <bdi>{product.sku || product.barcode}</bdi>
        </div>}
        <div className={cn("flex flex-wrap items-center justify-between gap-1", list && product.price < 10000 && "max-w-[42%]")}>
          <bdi dir="ltr" className="num text-lg font-bold text-[hsl(var(--arabi-green))]"><span className={list ? "whitespace-nowrap text-[min(1em,7cqi)]" : "till-price"}>{money(product.price)}</span>
          {(product.unit === "kg" || product.unit === "liter") && <small> / {t(product.unit === "kg" ? "products.unit.kg" : "products.unit.liter")}</small>}
          </bdi>
          {!list && <Cue aria-hidden className="size-7 rounded-lg bg-muted p-1" />}
        </div>
        {!list && image && <QuantityBadge product={product} />}
      </button>
      <button type="button" aria-pressed={pinned} aria-label={t(pinned ? "pos.unpin" : "pos.pin") + " " + stockLabel(name, product)}
        onClick={() => onTogglePin(product.id)}
        className={cn("absolute end-0.5 grid size-11 place-items-center rounded-lg text-muted-foreground hover:text-primary",
          list ? "top-1/2 -translate-y-1/2" : "top-0.5")}>
        <span className={cn("rounded-md p-1.5", !list && image && "bg-card/95")}>
          <Star className={cn("size-[18px]", pinned && "fill-current text-primary")} />
        </span>
      </button>
    </div>
  );
});

export const ProductGrid = memo(function ProductGrid({ catalogReady, unavailable, products: catalog, categories, onCategory, categoryId, searchIndex, clearSearchRef, onProductClick, onScanCode, onOpenScanner, onUndoScan, onCreate, money, searchInputRef }: ProductGridProps) {
  const { t, locale } = useI18n();
  // Only scans and shortcuts need to replace the query from outside the grid.
  const [{ search, limit, unmatched }, setPage] = useState({ search: "", limit: INITIAL_TILES, unmatched: "" });
  const onSearchKey = useScanSuffix(onScanCode);
  const revision = useRef(0);
  const restoredAt = useRef<number>();
  const setSearch = useCallback((value: string, unmatched = "") => {
    revision.current++;
    setPage(page => page.search === value && page.unmatched === unmatched ? page : { search: value, limit: INITIAL_TILES, unmatched });
  }, []);
  useImperativeHandle(clearSearchRef, () => () => {
    setSearch("");
    const clearedAt = revision.current;
    return (code, notFound = false) => {
      if (revision.current !== clearedAt) {
        // Keep a late miss actionable without overwriting a following scan or search.
        if (notFound) setPage(page => ({ ...page, unmatched: code }));
        return false;
      }
      setSearch(code, notFound ? code : "");
      restoredAt.current = revision.current;
      return true;
    };
  }, [setSearch]);
  function selectRestoredCode(field: HTMLInputElement) {
    if (restoredAt.current !== revision.current) return;
    restoredAt.current = undefined;
    field.select();
  }
  useLayoutEffect(() => {
    // A following unprefixed scan must replace the miss, never append to it.
    const field = searchInputRef?.current;
    if (field && document.activeElement === field) selectRestoredCode(field);
  });
  const term = searchKey(search);
  const firstPage = !!term && limit === INITIAL_TILES;
  // Only an exhaustive search can safely narrow the next query. A first page
  // with a lookahead match may omit products later in the catalog.
  const complete = useRef<{ index: typeof searchIndex; term: string; matches: Product[] }>();
  const products = useMemo(() => {
    if (!term) return categoryId ? catalog.filter(p => p.categoryId === categoryId) : catalog;
    // One extra match is enough to show More. Once paging, reuse the full result as the list grows.
    const matches: Product[] = [];
    const previous = complete.current;
    const candidates = previous?.index === searchIndex && term.startsWith(previous.term) ? previous.matches : catalog;
    for (const product of candidates) {
      if (!searchIndex.get(product.id)?.includes(term)) continue;
      matches.push(product);
      if (firstPage && matches.length > INITIAL_TILES) break;
    }
    return matches;
  }, [catalog, searchIndex, categoryId, term, firstPage]);
  useLayoutEffect(() => {
    complete.current = term && (!firstPage || products.length <= INITIAL_TILES)
      ? { index: searchIndex, term, matches: products } : undefined;
  }, [searchIndex, term, products, firstPage]);
  const [favorites, setFavorites] = useState<Set<string>>(() => loadFavorites());
  const [view, setView] = useState<"all" | "favorites" | "recent">("all");
  const [recent, setRecent] = useState(() => ({ ids: loadRecent(), key: "" }));
  const [layout, setLayout] = useState<LayoutMode>(() => {
    try {
      const raw = localStorage.getItem(scopedPreferenceKey(LAYOUT_KEY));
      return raw === "list" || raw === "masonry" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(scopedPreferenceKey(LAYOUT_KEY), layout);
    } catch {
      /* ignore */
    }
  }, [layout]);

  const togglePin = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveFavorites(next);
      return next;
    });
  }, []);

  const recentIds = view === "recent" ? recent.ids : undefined;
  const orderedProducts = useMemo(() => {
    if (search) return products;
    if (view === "favorites") return products.filter(p => favorites.has(p.id));
    if (recentIds) {
      const byId = new Map(products.map(p => [p.id, p]));
      return recentIds.flatMap(id => byId.get(id) ?? []);
    }
    if (!favorites.size) return products;
    return [...products.filter(p => favorites.has(p.id)), ...products.filter(p => !favorites.has(p.id))];
  }, [products, favorites, recentIds, view, search]);

  const pane = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setPage(page => page.limit === INITIAL_TILES ? page : { ...page, limit: INITIAL_TILES });
  }, [view, categoryId, layout]);
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
    if (pane.current?.parentElement) pane.current.parentElement.scrollTop = 0;
  }, [view, search, categoryId, layout]);
  const hasMore = limit < orderedProducts.length;
  const showMore = useCallback(() => {
    setPage(page => page.limit === limit ? { ...page, limit: limit === INITIAL_TILES ? PAGE_SIZE : limit + PAGE_SIZE } : page);
  }, [limit]);
  useEffect(() => {
    if (!next.current || !hasMore || !window.IntersectionObserver) return;
    // Disconnecting cannot cancel an intersection already queued for the previous results.
    let active = true;
    // The catalog itself scrolls on short screens. Observing against the
    // expanded results list there would eagerly load every page.
    const options = { root: pane.current?.parentElement, rootMargin: "240px", scrollMargin: "240px" };
    const observer = new IntersectionObserver(entries => {
      if (active && entries[0]?.isIntersecting) showMore();
    }, options);
    observer.observe(next.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [hasMore, showMore, view, search, categoryId, layout]);

  const chooseProduct = useCallback((product: Product) => {
    const key = scopedPreferenceKey(RECENT_KEY);
    setRecent(prev => ({
      key,
      ids: [product.id, ...prev.ids.filter(id => id !== product.id)].slice(0, 24),
    }));
    onProductClick(product);
  }, [onProductClick]);

  useEffect(() => {
    if (!recent.key) return;
    try {
      localStorage.setItem(recent.key, JSON.stringify(recent.ids));
    } catch {
      /* ignore */
    }
  }, [recent]);

  const selectCategory = useCallback((id: string | null) => {
    setSearch("");
    setView("all");
    onCategory(id);
  }, [onCategory, setSearch]);

  const list = layout === "list";
  // Recording a recent pick leaves other views unchanged. Ticket badges update via context.
  const tiles = useMemo(() => orderedProducts.slice(0, limit).map(product => (
    <ProductTile key={product.id} product={product} list={list} pinned={favorites.has(product.id)}
      unavailable={unavailable} money={money} onChoose={chooseProduct} onTogglePin={togglePin} />
  )), [orderedProducts, limit, list, favorites, unavailable, money, chooseProduct, togglePin]);

  const filters = useMemo(() => (
    <div className="till-filters flex shrink-0 items-center gap-1 rounded-xl bg-card p-0.5">
      <Button variant="ghost" className="h-11 min-w-11 shrink-0 gap-1.5 px-2 aria-pressed:bg-primary/10" aria-pressed={view === "favorites"}
        onClick={() => setView(view === "favorites" ? "all" : "favorites")} aria-label={t("pos.favoritesOnly")}>
        <Star className={view === "favorites" ? "fill-current" : ""} /><span className="hidden 2xl:inline">{t("pos.favorites")}</span>
      </Button>
      <Button variant="ghost" className="min-w-11 gap-1.5 whitespace-normal px-2 aria-pressed:bg-primary/10" aria-pressed={view === "recent"}
        onClick={() => setView(view === "recent" ? "all" : "recent")} aria-label={t("pos.recent")}>
        <Clock3 /><span className="hidden 2xl:inline">{t("pos.recent")}</span>
      </Button>
      {(["grid", "list"] as const).map(mode =>
        <Button key={mode} variant="ghost" size="icon" className="size-11 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
          aria-label={t(mode === "grid" ? "pos.layout.grid" : "pos.layout.masonry")} aria-pressed={layout === mode}
          onClick={() => setLayout(mode)}>{mode === "grid" ? <LayoutGrid /> : <Rows3 />}</Button>)}
    </div>
  ), [view, layout, t]);

  return (
    <section className="till-products">
      <div className="till-search flex items-center gap-2">
        <div className="till-search-field relative min-w-0 flex-1">
          <label className="form-control block cursor-text rounded-xl py-0 focus-within:outline focus-within:outline-2 focus-within:outline-ring focus-within:-outline-offset-1">
            <Input dir="auto" data-barcode="" ref={searchInputRef} value={search} onChange={e => setSearch(e.target.value)}
              onFocus={event => {
                if (pane.current?.parentElement) pane.current.parentElement.scrollTop = 0;
                selectRestoredCode(event.currentTarget);
              }}
              onKeyDown={onSearchKey}
              autoComplete="off" spellCheck={false} placeholder={t("pos.searchHint")} aria-label={t("pos.searchPlaceholder")}
              aria-keyshortcuts="F2" className="h-full border-0 p-0 text-base focus-visible:outline-none" />
          </label>
          {search ? <Button type="button" variant="ghost" size="icon" className="absolute start-[2px]"
            aria-label={locale === "ar" ? "مسح البحث" : "Clear search"}
            onClick={() => { setSearch(""); searchInputRef?.current?.focus(); }}><X /></Button>
            : onUndoScan ? <Button type="button" variant="ghost" size="icon" className="absolute start-[2px] text-primary"
              title={locale === "ar" ? "تراجع عن المسح" : "Undo scan"} aria-label={locale === "ar" ? "تراجع عن المسح" : "Undo scan"}
              onClick={() => { onUndoScan(); searchInputRef?.current?.focus({ preventScroll: true }); }}>
              <Undo2 aria-hidden className="rtl:-scale-x-100" /></Button>
            : <Search className="pointer-events-none absolute start-[13px] size-[22px] text-muted-foreground" />}
          <Button type="button" variant="ghost" size="icon" className="absolute end-[2px]"
            disabled={!onOpenScanner} onClick={onOpenScanner} aria-label={t("pos.scan.open")}><Barcode /></Button>
        </div>
        {filters}
      </div>
      <CategoryRail categories={categories} products={catalog} activeCategoryId={categoryId} onSelect={selectCategory} />
      <div ref={pane} className="till-results scroll-soft min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {unmatched ? <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
          <div className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]" role="status">
            <p className="font-semibold">{t("pos.scan.notFound")} · <bdi dir="ltr">{unmatched}</bdi></p>
            {!onCreate && <p>{locale === "ar" ? "اطلب مساعدة المسؤول في المحل وأرِه الرمز." : "Show this code to a manager in the shop for help."}</p>}
          </div>
          <Button type="button" variant="outline" onClick={() => { setSearch(search === unmatched ? "" : search); searchInputRef?.current?.focus(); }}>
            {locale === "ar" ? "بحث بالاسم" : "Search by name"}
          </Button>
          {onCreate && <Button type="button" disabled={unavailable} onClick={() => onCreate(unmatched)}>
            <Plus aria-hidden />{t("products.add")}
          </Button>}
        </div> : catalogReady && !orderedProducts.length && <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
          <Search className="size-6 text-muted-foreground" />
          <p>{t(search.trim() || categoryId || view !== "all" ? "catalog.none" : "pos.emptyProducts")}</p>
          {(view !== "all" || search) && <Button variant="outline" onClick={() => { setView("all"); setSearch(""); }}>{t("common.all")}</Button>}
        </div>}
        <div className={cn("grid", list ? "divide-y overflow-hidden rounded-xl bg-card" : "till-grid gap-2 pb-2")}>
          {tiles}
        </div>
        {hasMore && <Button ref={next} className="w-full" variant="outline" onClick={showMore}>{locale === "ar" ? "عرض المزيد" : "Show more"}</Button>}
      </div>
    </section>
  );
});
