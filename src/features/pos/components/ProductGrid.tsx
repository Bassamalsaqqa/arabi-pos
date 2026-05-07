import { useEffect, useMemo, useState, type RefObject } from "react";
import { Camera, LayoutGrid, Rows3, ScanLine, Search, Star } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { pickDefaultImage } from "@/assets/products";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import type { Product } from "@/types";
import { BarcodeScanDialog } from "./BarcodeScanDialog";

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
const LAYOUT_KEY = "pos.layout.v1";

function loadFavorites(): Set<string> {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    return new Set(Array.isArray(arr) ? (arr.filter((x) => typeof x === "string") as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveFavorites(favs: Set<string>) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favs)));
  } catch {
    /* ignore */
  }
}

/**
 * Stock info is read defensively from optional fields. The Product data shape
 * is unchanged; if a backend later adds `stockQty` / `inStock` / `lowStockThreshold`,
 * this component will start showing badges automatically.
 */
type StockState = "out" | "low" | "in" | "unknown";
function getStockState(product: Product): { state: StockState; qty?: number } {
  const p = product as Product & {
    stockQty?: number;
    inStock?: boolean;
    lowStockThreshold?: number;
  };
  if (typeof p.stockQty === "number") {
    const threshold = typeof p.lowStockThreshold === "number" ? p.lowStockThreshold : 5;
    if (p.stockQty <= 0) return { state: "out", qty: p.stockQty };
    if (p.stockQty <= threshold) return { state: "low", qty: p.stockQty };
    return { state: "in", qty: p.stockQty };
  }
  if (typeof p.inStock === "boolean") return { state: p.inStock ? "in" : "out" };
  return { state: "unknown" };
}

export function ProductGrid({ products, search, onSearchChange, onProductClick, onScanCode, money, searchInputRef }: ProductGridProps) {
  const { t, locale } = useI18n();
  const [favorites, setFavorites] = useState<Set<string>>(() => loadFavorites());
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [layout, setLayout] = useState<LayoutMode>(() => {
    try {
      const raw = localStorage.getItem(LAYOUT_KEY);
      return raw === "masonry" ? "masonry" : "grid";
    } catch {
      return "grid";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, layout);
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
    const filtered = favoritesOnly ? products.filter((p) => favorites.has(p.id)) : products;
    // Pinned (favorites) first, preserving relative order otherwise.
    return [...filtered].sort((a, b) => {
      const af = favorites.has(a.id) ? 0 : 1;
      const bf = favorites.has(b.id) ? 0 : 1;
      return af - bf;
    });
  }, [products, favorites, favoritesOnly]);

  const isMasonry = layout === "masonry";
  const [scanOpen, setScanOpen] = useState(false);

  return (
    <section className="col-span-9 lg:col-span-6 flex flex-col min-h-0 gap-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <ScanLine className="absolute top-1/2 -translate-y-1/2 start-3 h-5 w-5 text-primary/70 pointer-events-none" />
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
            className="ps-10 pe-14 h-14 bg-card text-lg font-medium border-2 focus-visible:border-primary"
          />
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            aria-label={t("pos.scan.open")}
            className="absolute top-1/2 -translate-y-1/2 end-2 h-10 w-10 inline-flex items-center justify-center rounded-md border bg-card hover:bg-primary-soft hover:border-primary text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Camera className="h-5 w-5" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant={favoritesOnly ? "default" : "outline"}
            onClick={() => setFavoritesOnly((v) => !v)}
            aria-pressed={favoritesOnly}
            aria-label={t("pos.favoritesOnly")}
            className="h-14 gap-2"
          >
            <Star className={cn("h-5 w-5", favoritesOnly && "fill-current")} />
            <span className="hidden md:inline">{t("pos.favorites")}</span>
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
            <div className="text-sm font-medium text-muted-foreground">{t("common.empty")}</div>
          </div>
        ) : isMasonry ? (
          <div className="columns-2 sm:columns-3 xl:columns-4 gap-4 pb-2 [column-fill:_balance]">
            {orderedProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                pinned={favorites.has(product.id)}
                onPinToggle={togglePin}
                onClick={onProductClick}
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
                onClick={onProductClick}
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
  t: (key: string) => string;
}

function ProductCard({ product, pinned, masonry, onPinToggle, onClick, money, locale, t }: ProductCardProps) {
  const image = product.imageUrl || pickDefaultImage(product.id);
  const stock = getStockState(product);
  const isOut = stock.state === "out";

  return (
    <div
      className={cn(
        "relative group card-surface overflow-hidden transition-all hover:border-primary hover:shadow-lg",
        masonry && "mb-4 break-inside-avoid",
        isOut && "opacity-60",
      )}
    >
      <button
        type="button"
        onClick={() => {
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
        aria-disabled={isOut}
        className="block w-full text-start p-4 active:scale-[0.98] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      >
        <div
          className={cn(
            "rounded-xl bg-muted mb-3 overflow-hidden relative",
            masonry ? "w-full" : "aspect-square",
          )}
        >
          <img
            src={image}
            alt={product.name}
            loading="lazy"
            className={cn(
              "w-full object-cover group-hover:scale-105 transition-transform duration-300",
              masonry ? "h-auto" : "absolute inset-0 h-full",
            )}
          />
          {product.modifierGroupIds.length > 0 && (
            <span className="absolute top-2 end-2 text-[11px] font-bold uppercase tracking-wide bg-accent text-accent-foreground px-2 py-0.5 rounded shadow">
              {locale === "ar" ? "خيارات" : "opt"}
            </span>
          )}
          {stock.state === "out" && (
            <span className="absolute bottom-2 start-2 text-[11px] font-bold uppercase tracking-wide bg-destructive text-destructive-foreground px-2 py-0.5 rounded shadow">
              {t("pos.stock.out")}
            </span>
          )}
          {stock.state === "low" && (
            <span className="absolute bottom-2 start-2 text-[11px] font-bold uppercase tracking-wide bg-amber-500 text-white px-2 py-0.5 rounded shadow num">
              {t("pos.stock.low")}
              {typeof stock.qty === "number" ? ` · ${stock.qty}` : ""}
            </span>
          )}
        </div>
        <div className="font-semibold text-base leading-tight line-clamp-2 min-h-[2.75rem]">
          {product.name}
        </div>
        <div className="mt-2 text-xl font-bold text-primary num">{money(product.price)}</div>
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
          "absolute top-2 start-2 h-8 w-8 inline-flex items-center justify-center rounded-full border bg-card/90 backdrop-blur-sm shadow-sm transition-colors",
          "hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          pinned ? "text-amber-500 border-amber-300" : "text-muted-foreground",
        )}
      >
        <Star className={cn("h-4 w-4", pinned && "fill-current")} />
      </button>
    </div>
  );
}
