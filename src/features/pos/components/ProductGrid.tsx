import { useEffect, useMemo, useState, type RefObject } from "react";
import { Camera, Clock3, LayoutGrid, Rows3, ScanLine, Search, Star } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { pickDefaultImage } from "@/assets/products";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import type { Product } from "@/types";
import { BarcodeScanDialog } from "./BarcodeScanDialog";
import { scopedPreferenceKey } from "@/services/preferences";
import { catalogName } from "@/utils/catalog";

interface ProductGridProps {
  products: Product[];
  search: string;
  onSearchChange: (value: string) => void;
  onProductClick: (product: Product) => void;
  /** Called when the cashier presses Enter or submits the manual barcode dialog. */
  onScanCode?: (code: string) => void;
  money: (amount: number) => string;
  searchInputRef?: RefObject<HTMLInputElement>;
}

type LayoutMode = "grid" | "masonry";

const FAV_KEY = "pos.favorites.v1";
const RECENT_KEY = "pos.recent-products.v1";
const LAYOUT_KEY = "pos.layout.v1";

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

/**
 * Stock info is read defensively from optional fields. The Product data shape
 * is unchanged; if a backend later adds `stockQty` / `inStock` / `lowStockThreshold`,
 * this component will start showing badges automatically.
 */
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

export function ProductGrid({ products, search, onSearchChange, onProductClick, onScanCode, money, searchInputRef }: ProductGridProps) {
  const { t, locale } = useI18n();
  const [favorites, setFavorites] = useState<Set<string>>(() => loadFavorites());
  const [view, setView] = useState<"all" | "favorites" | "recent">("all");
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const [layout, setLayout] = useState<LayoutMode>(() => {
    try {
      const raw = localStorage.getItem(scopedPreferenceKey(LAYOUT_KEY));
      return raw === "masonry" ? "masonry" : "grid";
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

  const togglePin = (id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveFavorites(next);
      return next;
    });
  };

  const orderedProducts = useMemo(() => {
    const filtered = view === "favorites" ? products.filter((p) => favorites.has(p.id))
      : view === "recent" ? products.filter((p) => recent.includes(p.id)) : products;
    if (view === "recent") return [...filtered].sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
    // Pinned (favorites) first, preserving relative order otherwise.
    return [...filtered].sort((a, b) => {
      const af = favorites.has(a.id) ? 0 : 1;
      const bf = favorites.has(b.id) ? 0 : 1;
      return af - bf;
    });
  }, [products, favorites, recent, view]);

  const chooseProduct = (product: Product) => {
    const next = [product.id, ...recent.filter((id) => id !== product.id)].slice(0, 24);
    setRecent(next);
    try {
      localStorage.setItem(scopedPreferenceKey(RECENT_KEY), JSON.stringify(next));
    } catch {
      /* ignore */
    }
    onProductClick(product);
  };

  const isMasonry = layout === "masonry";
  const [scanOpen, setScanOpen] = useState(false);

  return (
    <section className="col-span-9 lg:col-span-6 flex flex-col min-h-0 gap-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <ScanLine className="absolute top-1/2 -translate-y-1/2 start-3 h-5 w-5 text-primary pointer-events-none" />
          <Input
            ref={searchInputRef}
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && onScanCode && search.trim()) {
                event.preventDefault();
                onScanCode(search.trim());
              }
            }}
            placeholder={t("pos.searchPlaceholder")}
            aria-label={t("pos.searchPlaceholder")}
            autoFocus
            className="ps-10 pe-16 h-14 bg-card text-lg font-medium border-2 rounded-xl shadow-[var(--shadow-xs)] focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30"
          />
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            aria-label={t("pos.scan.open")}
            className="absolute top-1/2 -translate-y-1/2 end-2 h-10 px-3 inline-flex items-center gap-1.5 rounded-lg bg-primary text-primary-foreground hover:brightness-110 shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Camera className="h-4 w-4" />
            <span className="hidden md:inline text-xs font-semibold uppercase tracking-wide">{t("pos.scan.open")}</span>
          </button>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={view === "favorites" ? "default" : "outline"}
            onClick={() => setView((current) => current === "favorites" ? "all" : "favorites")}
            aria-pressed={view === "favorites"}
            aria-label={t("pos.favoritesOnly")}
            className="h-14 gap-2"
          >
            <Star className={cn("h-5 w-5", view === "favorites" && "fill-current")} />
            <span className="hidden md:inline">{t("pos.favorites")}</span>
          </Button>
          <Button type="button" variant={view === "recent" ? "default" : "outline"} onClick={() => setView((current) => current === "recent" ? "all" : "recent")} aria-pressed={view === "recent"} aria-label={t("pos.recent")} className="h-14 gap-2">
            <Clock3 className="h-5 w-5" />
            <span className="hidden md:inline">{t("pos.recent")}</span>
          </Button>
          <div className="inline-flex h-14 rounded-md border bg-card overflow-hidden" role="group" aria-label="layout">
            <button
              type="button"
              onClick={() => setLayout("grid")}
              aria-pressed={layout === "grid"}
              aria-label={t("pos.layout.grid")}
              className={cn(
                "px-3 flex items-center justify-center transition-colors",
                layout === "grid" ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              <LayoutGrid className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setLayout("masonry")}
              aria-pressed={layout === "masonry"}
              aria-label={t("pos.layout.masonry")}
              className={cn(
                "px-3 flex items-center justify-center border-s transition-colors",
                layout === "masonry" ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              <Rows3 className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-soft">
        {orderedProducts.length === 0 ? (
          <div className="card-surface p-10 text-center">
            <Search className="h-8 w-8 text-muted-foreground/60 mx-auto mb-3" />
            <div className="text-sm font-medium">{t("branch.empty.title")}</div>
            <div className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">{t("branch.empty.hint")}</div>
          </div>
        ) : isMasonry ? (
          <div className="columns-2 sm:columns-3 xl:columns-4 gap-4 pb-2 [column-fill:_balance]">
            {orderedProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                pinned={favorites.has(product.id)}
                onPinToggle={togglePin}
                onClick={chooseProduct}
                money={money}
                locale={locale}
                t={t}
                masonry
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4 pb-2">
            {orderedProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                pinned={favorites.has(product.id)}
                onPinToggle={togglePin}
                onClick={chooseProduct}
                money={money}
                locale={locale}
                t={t}
              />
            ))}
          </div>
        )}
      </div>
      <BarcodeScanDialog
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onSubmit={(code) => {
          if (onScanCode) onScanCode(code);
          else onSearchChange(code);
        }}
      />
    </section>
  );
}

interface ProductCardProps {
  product: Product;
  pinned: boolean;
  masonry?: boolean;
  onPinToggle: (id: string) => void;
  onClick: (product: Product) => void;
  money: (amount: number) => string;
  locale: string;
  t: ReturnType<typeof useI18n>["t"];
}

function ProductCard({ product, pinned, masonry, onPinToggle, onClick, money, locale, t }: ProductCardProps) {
  const image = product.imageUrl || pickDefaultImage(product.id);
  const displayName = catalogName(product, locale === "ar" ? "ar" : "en");
  const stock = getStockState(product);
  const isOut = stock.state === "out";

  return (
    <div
      className={cn(
        "group interactive-card overflow-hidden",
        masonry && "mb-4 break-inside-avoid",
        isOut && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={() => {
          if (product.soldOut) {
            toast(t("products.soldOut"));
            return;
          }
          if (isOut) {
            toast(t("pos.stock.overrideTitle"), {
              description: t("pos.stock.overrideHint"),
              action: { label: t("pos.stock.override"), onClick: () => onClick(product) },
            });
            return;
          }
          onClick(product);
        }}
        aria-label={`${product.name} — ${money(product.price)}`}
        aria-disabled={isOut || product.soldOut}
        className="block w-full text-start p-3 active:scale-[0.98] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded-2xl"
      >
        <div
          className={cn(
            "rounded-xl mb-3 overflow-hidden relative ring-1 ring-black/5",
            "bg-[hsl(var(--surface-sunken))]",
            masonry ? "w-full" : "aspect-square",
          )}
        >
          <img
            src={image}
            alt={displayName}
            loading="lazy"
            className={cn(
              "w-full object-cover group-hover:scale-105 transition-transform duration-300",
              masonry ? "h-auto" : "absolute inset-0 h-full",
            )}
          />
          {/* subtle top sheen for depth */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-black/10 to-transparent" />
          {product.modifierGroupIds.length > 0 && (
            <span className="absolute top-2 end-2 status-pill status-pill-info shadow-sm">
              {locale === "ar" ? "خيارات" : "OPT"}
            </span>
          )}
          {stock.state === "out" && (
            <span className="absolute bottom-2 start-2 status-pill status-pill-danger shadow-sm">
              {t("pos.stock.out")}
            </span>
          )}
          {stock.state === "low" && (
            <span className="absolute bottom-2 start-2 status-pill status-pill-warning shadow-sm">
              {t("pos.stock.low")}
              {typeof stock.qty === "number" ? ` · ${stock.qty}` : ""}
            </span>
          )}
        </div>
        <div className="font-semibold text-sm leading-tight line-clamp-2 min-h-[2.5rem]">
          {displayName}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {product.sku || ""}
          </span>
          <span className="money-pill text-primary border border-primary/15">
            {money(product.price)}
          </span>
        </div>
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onPinToggle(product.id);
        }}
        aria-label={pinned ? t("pos.unpin") : t("pos.pin")}
        aria-pressed={pinned}
        className={cn(
          "absolute top-2 start-2 h-8 w-8 inline-flex items-center justify-center rounded-full border bg-card/95 backdrop-blur-sm shadow-sm transition-colors",
          "hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          pinned ? "text-amber-500 border-amber-400/60 bg-amber-50 dark:bg-amber-500/15 dark:border-amber-400/40 dark:text-amber-300" : "text-muted-foreground",
        )}
      >
        <Star className={cn("h-4 w-4", pinned && "fill-current")} />
      </button>
    </div>
  );
}
