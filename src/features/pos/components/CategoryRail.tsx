import { memo, useMemo } from "react";
import { countByCategory } from "../utils/categoryCounts";
import type { Category, Product } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { LayoutGrid } from "lucide-react";
import { catalogName } from "@/utils/catalog";

interface CategoryRailProps {
  categories: Category[];
  products: Product[];
  activeCategoryId: string | null;
  onSelect: (categoryId: string | null) => void;
}

export const CategoryRail = memo(function CategoryRail({ categories, products, activeCategoryId, onSelect }: CategoryRailProps) {
  const { t, locale } = useI18n();
  const counts = useMemo(() => countByCategory(products), [products]);

  return (
    <div role="group" aria-label={t("nav.categories")} className="till-categories surface-panel scroll-soft">
      <RailButton
        active={activeCategoryId === null}
        onClick={() => onSelect(null)}
        label={t("pos.allCategories")}
        count={products.length}
        leading={<LayoutGrid className="h-4 w-4" />}
      />
      {categories.filter(category => category.active && counts.has(category.id)).map((category) => {
        const count = counts.get(category.id) ?? 0;
        const active = activeCategoryId === category.id;
        return (
          <RailButton
            key={category.id}
            active={active}
            onClick={() => onSelect(category.id)}
            label={catalogName(category, locale)}
            count={count}
            leading={
              <span
                className="h-2.5 w-2.5 rounded-full ring-2 ring-white/40"
                style={{ backgroundColor: category.color?.startsWith("#") ? category.color : "hsl(var(--primary))" }}
              />
            }
          />
        );
      })}
    </div>
  );
});

interface RailButtonProps {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  leading: React.ReactNode;
}

function RailButton({ active, onClick, label, count, leading }: RailButtonProps) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "relative shrink-0 text-start px-3 py-2 rounded-xl min-h-11 font-medium",
        "flex items-center justify-between gap-2",
        active
          ? "bg-primary text-primary-foreground"
          : "hover:bg-[hsl(var(--surface-soft))] text-foreground",
      )}
    >
      <span className="flex items-center gap-2 min-w-0">
        {leading}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn(
          "shrink-0 inline-flex items-center justify-center min-w-[1.5rem] h-5 px-1.5 rounded-full text-[11px] font-semibold num",
          active
            ? "border border-current/40 text-primary-foreground"
            : "bg-[hsl(var(--surface-sunken))] text-muted-foreground",
        )}
      >
        {count}
      </span>
    </button>
  );
}
