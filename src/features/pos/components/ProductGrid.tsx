import type { RefObject } from "react";
import { ScanLine, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { pickDefaultImage } from "@/assets/products";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product } from "@/types";

interface ProductGridProps {
  products: Product[];
  search: string;
  onSearchChange: (value: string) => void;
  onProductClick: (product: Product) => void;
  money: (amount: number) => string;
  searchInputRef?: RefObject<HTMLInputElement>;
}

export function ProductGrid({ products, search, onSearchChange, onProductClick, money, searchInputRef }: ProductGridProps) {
  const { t, locale } = useI18n();

  return (
    <section className="col-span-9 lg:col-span-6 flex flex-col min-h-0 gap-3">
      <div className="relative">
        <ScanLine className="absolute top-1/2 -translate-y-1/2 start-3 h-5 w-5 text-primary/70 pointer-events-none" />
        <Input
          ref={searchInputRef}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder={t("pos.searchPlaceholder")}
          aria-label={t("pos.searchPlaceholder")}
          autoFocus
          className="ps-10 pe-24 h-12 bg-card text-base font-medium border-2 focus-visible:border-primary"
        />
        <kbd className="hidden sm:inline-flex absolute top-1/2 -translate-y-1/2 end-3 items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold rounded border bg-muted text-muted-foreground pointer-events-none">
          {t("pos.shortcut.search")}
        </kbd>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto scroll-soft">
        {products.length === 0 ? (
          <div className="card-surface p-10 text-center">
            <Search className="h-8 w-8 text-muted-foreground/60 mx-auto mb-3" />
            <div className="text-sm font-medium text-muted-foreground">{t("common.empty")}</div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pb-2">
            {products.map((product) => {
              const image = product.imageUrl || pickDefaultImage(product.id);

              return (
                <button
                  key={product.id}
                  onClick={() => onProductClick(product)}
                  aria-label={`${product.name} — ${money(product.price)}`}
                  className="group card-surface text-start p-3 hover:border-primary hover:shadow-md transition-all active:scale-[0.98] overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                >
                  <div className="aspect-square rounded-xl bg-muted mb-3 overflow-hidden relative">
                    <img
                      src={image}
                      alt={product.name}
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    {product.modifierGroupIds.length > 0 && (
                      <span className="absolute top-2 end-2 text-[10px] font-bold uppercase tracking-wide bg-accent text-accent-foreground px-1.5 py-0.5 rounded shadow">
                        {locale === "ar" ? "خيارات" : "opt"}
                      </span>
                    )}
                  </div>
                  <div className="font-semibold text-sm leading-tight line-clamp-2 min-h-[2.5rem]">{product.name}</div>
                  <div className="mt-2 text-base font-bold text-primary num">{money(product.price)}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
