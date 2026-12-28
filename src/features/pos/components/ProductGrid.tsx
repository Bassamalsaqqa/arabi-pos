import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { Barcode, Clock3, LayoutGrid, Rows3, Search, Star, X } from "lucide-react";
import { searchKey } from "@/utils/searchKey";
import { formatQuantity } from "@/utils/numbers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ProductThumbnail } from "@/components/ProductThumbnail";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import type { Product } from "@/types";
import { BarcodeScanDialog } from "./BarcodeScanDialog";
import { scopedPreferenceKey } from "@/services/preferences";
import { catalogImage, catalogName, stockLabel } from "@/utils/catalog";

// Clearing for a scan returns a way to restore its code until the next edit.
export type ClearProductSearch = () => (unmatchedCode: string) => void;

interface ProductGridProps {
  catalogReady: boolean;
  products: Product[];
  categoryId?: string | null;
  searchIndex: ReadonlyMap<string, string>;
  clearSearchRef: RefObject<ClearProductSearch>;
  unavailable?: boolean;
  onProductClick: (product: Product) => void;
  /** Called when the cashier presses Enter or submits the manual barcode dialog. */
  onScanCode?: (code: string) => void;
  money: (amount: number) => string;
  searchInputRef?: RefObject<HTMLInputElement>;
}

type LayoutMode = "grid" | "list";

const FAV_KEY = "pos.favorites.v1";
const RECENT_KEY = "pos.recent-products.v1";
const LAYOUT_KEY = "pos.layout.v1";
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
  const stockStatus = out ? t("pos.stock.out") : low ? t("pos.stock.low") + " · " + formatQuantity(stock.qty!, product.unit, locale) : "";
  return (
    <div className="relative min-w-0">
      <button type="button" disabled={unavailable || out} onClick={() => onChoose(product)}
        className={cn("flex h-full w-full bg-card text-start [overflow-wrap:anywhere] enabled:hover:bg-primary/[0.05]",
          list ? "min-h-16 items-center gap-2 px-3 py-2 pe-14" : "min-h-28 flex-col items-stretch gap-1 rounded-xl border px-3 py-2 enabled:hover:border-primary")}
      >
        {image && <ProductThumbnail src={image} key={image}
          className={cn("rounded-lg object-cover", list ? "size-11 shrink-0" : "h-24 w-full")} />}
        {/* A failed thumbnail unmounts. Leave room for the pin beside the name. */}
        <div className={cn("min-w-0 flex-1", !list && image && "first:pe-9")}>
          <div className="font-semibold leading-snug"><bdi>{name}</bdi></div>
          {(list || image) && <bdi className="block text-sm text-muted-foreground">{product.sku || product.barcode}</bdi>}
          {stockStatus && <span className={cn("block text-sm font-medium", out ? "text-destructive" : "text-foreground")}>{stockStatus}</span>}
        </div>
        {!list && !image && <div className="order-first flex min-h-9 flex-wrap items-center gap-x-1 pe-9 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <bdi>{product.sku || product.barcode}</bdi>
          {!!product.modifierGroupIds.length && <span>{locale === "ar" ? "خيارات" : "Options"}</span>}
        </div>}
        <bdi className={cn("num font-bold text-primary", list ? "max-w-[45%] text-lg" : "text-xl")}>{money(product.price)}
          {(product.unit === "kg" || product.unit === "liter") && <small> / {t(product.unit === "kg" ? "products.unit.kg" : "products.unit.liter")}</small>}
        </bdi>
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

export const ProductGrid = memo(function ProductGrid({ catalogReady, unavailable, products: catalog, categoryId, searchIndex, clearSearchRef, onProductClick, onScanCode, money, searchInputRef }: ProductGridProps) {
  const { t, locale } = useI18n();
  // Only scans and shortcuts need to replace the query from outside the grid.
  const [{ search, limit }, setPage] = useState({ search: "", limit: PAGE_SIZE });
  const revision = useRef(0);
  const setSearch = useCallback((value: string) => {
    revision.current++;
    setPage(page => page.search === value ? page : { search: value, limit: PAGE_SIZE });
  }, []);
  useImperativeHandle(clearSearchRef, () => () => {
    setSearch("");
    const clearedAt = revision.current;
    return code => {
      if (revision.current === clearedAt) setSearch(code);
    };
  }, [setSearch]);
  const term = searchKey(search);
  const firstPage = !!term && limit === PAGE_SIZE;
  const products = useMemo(() => {
    if (!term) return categoryId ? catalog.filter(p => p.categoryId === categoryId) : catalog;
    // One extra match is enough to show More. Once paging, reuse the full result as the list grows.
    const matches: Product[] = [];
    for (const product of catalog) {
      if (!searchIndex.get(product.id)?.includes(term)) continue;
      matches.push(product);
      if (firstPage && matches.length > PAGE_SIZE) break;
    }
    return matches;
  }, [catalog, searchIndex, categoryId, term, firstPage]);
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

  const orderedProducts = useMemo(() => {
    if (search) return products;
    if (view === "favorites") return products.filter(p => favorites.has(p.id));
    if (view === "recent") {
      const byId = new Map(products.map(p => [p.id, p]));
      return recent.ids.flatMap(id => byId.get(id) ?? []);
    }
    if (!favorites.size) return products;
    return [...products.filter(p => favorites.has(p.id)), ...products.filter(p => !favorites.has(p.id))];
  }, [products, favorites, recent, view, search]);

  const pane = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setPage(page => page.limit === PAGE_SIZE ? page : { ...page, limit: PAGE_SIZE });
  }, [view, categoryId, layout]);
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [view, search, categoryId, layout]);
  const hasMore = limit < orderedProducts.length;
  const showMore = useCallback(() => {
    setPage(page => page.limit === limit ? { ...page, limit: limit + PAGE_SIZE } : page);
  }, [limit]);
  useEffect(() => {
    if (!next.current || !hasMore || !window.IntersectionObserver) return;
    // Disconnecting cannot cancel an intersection already queued for the previous results.
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (active && entries[0]?.isIntersecting) showMore();
    }, { root: pane.current, rootMargin: "240px" });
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

  const list = layout === "list";
  const [scanOpen, setScanOpen] = useState(false);

  const filters = useMemo(() => (
    <div className="till-filters flex min-w-0 flex-auto items-center gap-1 sm:flex-none">
      <Button variant="ghost" className="h-11 min-w-11 shrink-0 gap-1.5 px-2 aria-pressed:bg-primary/10" aria-pressed={view === "favorites"}
        onClick={() => setView(view === "favorites" ? "all" : "favorites")} aria-label={t("pos.favoritesOnly")}>
        <Star className={view === "favorites" ? "fill-current" : ""} /><span className="sm:hidden 2xl:inline">{t("pos.favorites")}</span>
      </Button>
      <Button variant="ghost" className="min-w-11 gap-1.5 whitespace-normal px-2 aria-pressed:bg-primary/10" aria-pressed={view === "recent"}
        onClick={() => setView(view === "recent" ? "all" : "recent")} aria-label={t("pos.recent")}>
        <Clock3 /><span className="sm:hidden 2xl:inline">{t("pos.recent")}</span>
      </Button>
      <Button variant="outline" size="icon" className="ms-auto size-11 shrink-0" aria-label={list ? t("pos.layout.grid") : t("pos.layout.masonry")}
        onClick={() => setLayout(list ? "grid" : "list")}>{list ? <LayoutGrid /> : <Rows3 />}</Button>
    </div>
  ), [view, list, t]);

  return (
    <section className="till-products flex flex-col min-w-0 min-h-0 gap-2">
      <div className="till-search flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-60">
          <label className="form-control block h-12 cursor-text rounded-xl px-12 py-0 focus-within:outline focus-within:outline-2 focus-within:outline-ring focus-within:-outline-offset-1">
            <Input data-barcode="" ref={searchInputRef} value={search} onChange={e => setSearch(e.target.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.repeat || event.nativeEvent.isComposing || !onScanCode) return;
                const code = event.currentTarget.value.trim();
                event.preventDefault();
                if (code) onScanCode(code);
              }}
              autoComplete="off" spellCheck={false} placeholder={t("pos.searchHint")} aria-label={t("pos.searchPlaceholder")}
              aria-keyshortcuts="F2" className="h-full border-0 px-0 text-base focus-visible:outline-none" />
          </label>
          {search ? <Button type="button" variant="ghost" size="icon" className="absolute start-0.5 top-0.5 size-11"
            aria-label={locale === "ar" ? "مسح البحث" : "Clear search"}
            onClick={() => { setSearch(""); searchInputRef?.current?.focus(); }}><X /></Button>
            : <Search className="pointer-events-none absolute start-3.5 top-3.5 size-5 text-muted-foreground" />}
          <Button type="button" variant="ghost" size="icon" className="absolute end-0.5 top-0.5 size-11"
            onClick={() => setScanOpen(true)} aria-label={t("pos.scan.open")}><Barcode /></Button>
        </div>
        {filters}
      </div>
      <div ref={pane} className="scroll-soft min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {catalogReady && !orderedProducts.length && <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-8 text-center">
          <Search className="size-6 text-muted-foreground" />
          <p>{t(search.trim() || categoryId || view !== "all" ? "catalog.none" : "pos.emptyProducts")}</p>
          {(view !== "all" || search) && <Button variant="outline" onClick={() => { setView("all"); setSearch(""); }}>{t("common.all")}</Button>}
        </div>}
        <div className={cn("grid", list ? "divide-y overflow-hidden rounded-xl bg-card" : "till-grid gap-2 pb-2")}>
          {orderedProducts.slice(0, limit).map(product => (
            <ProductTile key={product.id} product={product} list={list} pinned={favorites.has(product.id)}
              unavailable={unavailable} money={money} onChoose={chooseProduct} onTogglePin={togglePin} />
          ))}
        </div>
        {hasMore && <Button ref={next} className="w-full" variant="outline" onClick={showMore}>{locale === "ar" ? "عرض المزيد" : "Show more"}</Button>}
      </div>
      {scanOpen && <BarcodeScanDialog open onClose={() => setScanOpen(false)}
        onSubmit={code => onScanCode ? onScanCode(code) : setSearch(code)} />}
    </section>
  );
});
