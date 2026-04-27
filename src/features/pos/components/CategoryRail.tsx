import type { Category, Product } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";

interface CategoryRailProps {
  categories: Category[];
  products: Product[];
  activeCategoryId: string | null;
  onSelect: (categoryId: string | null) => void;
}

export function CategoryRail({ categories, products, activeCategoryId, onSelect }: CategoryRailProps) {
  const { t } = useI18n();

  return (
    <aside className="col-span-3 lg:col-span-2 card-surface p-2 overflow-y-auto scroll-soft">
      <button
        onClick={() => onSelect(null)}
        className={`w-full text-start px-3 py-3 rounded-xl mb-1 font-medium transition-colors ${
          activeCategoryId === null ? "bg-primary text-primary-foreground shadow-md" : "hover:bg-muted"
        }`}
      >
        {t("pos.allCategories")}
        <div className="text-xs opacity-70 mt-0.5">{products.length}</div>
      </button>
      {categories.map((category) => {
        const count = products.filter((product) => product.categoryId === category.id).length;
        const active = activeCategoryId === category.id;

        return (
          <button
            key={category.id}
            onClick={() => onSelect(category.id)}
            className={`w-full text-start px-3 py-3 rounded-xl mb-1 font-medium transition-colors ${
              active ? "bg-primary text-primary-foreground shadow-md" : "hover:bg-muted"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: category.color ? `hsl(${category.color})` : "hsl(var(--primary))" }}
              />
              <span className="truncate">{category.name}</span>
            </div>
            <div className="text-xs opacity-70 mt-0.5 num">{count}</div>
          </button>
        );
      })}
    </aside>
  );
}
