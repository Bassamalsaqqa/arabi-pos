import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, LayoutGrid, ListFilter } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import type { Category, Product } from "@/types";
import { catalogName, categoryColor } from "@/utils/catalog";
import { searchKey } from "@/utils/searchKey";
import { countByCategory } from "../utils/categoryCounts";

interface CategoryRailProps {
  categories: Category[];
  products: Product[];
  activeCategoryId: string | null;
  onSelect: (categoryId: string | null) => void;
}

export const CategoryRail = memo(function CategoryRail({ categories, products, activeCategoryId, onSelect }: CategoryRailProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const strip = useRef<HTMLDivElement>(null);
  const label = t("nav.categories");
  const choices = useMemo(() => {
    const counts = countByCategory(products);
    return [
      { id: null, name: t("pos.allCategories"), count: products.length, color: null },
      ...categories.filter(c => c.active && counts.has(c.id)).map(c => ({
        id: c.id, name: catalogName(c, locale), count: counts.get(c.id), color: categoryColor(c.color),
      })),
    ];
  }, [categories, products, locale, t]);
  const term = searchKey(query);
  const matches = term ? choices.filter(c => searchKey(c.name).includes(term)) : choices;
  useLayoutEffect(() => {
    strip.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeCategoryId, locale, open]);
  return (
    <div role="group" aria-label={label} className="till-categories">
      <Dialog open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
        <DialogTrigger className="grid size-12 shrink-0 place-items-center rounded-xl bg-card" aria-label={label} title={label}>
          <ListFilter aria-hidden />
        </DialogTrigger>
        <DialogContent className="grid-rows-[auto_auto_minmax(0,1fr)]">
          <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
          <div className="flex items-center gap-3">
            <Input dir="auto" value={query} onChange={event => setQuery(event.target.value)}
              aria-label={t("common.search")} placeholder={t("common.search")} />
            <span role="status">{matches.length}</span>
          </div>
          <div className="grid gap-2 overflow-y-auto p-1">
            {!matches.length && <p>{t("catalog.none")}</p>}
            {matches.map(c => <button key={c.id} type="button" aria-pressed={c.id === activeCategoryId}
              className="flex min-h-12 items-center gap-2 rounded-xl bg-muted px-3 text-start aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              onClick={() => { onSelect(c.id); setOpen(false); setQuery(""); }}>
              <bdi className="flex-1 [overflow-wrap:anywhere]">{c.name}</bdi><bdi>{c.count}</bdi>
              {c.id === activeCategoryId && <Check aria-hidden />}
            </button>)}
          </div>
        </DialogContent>
      </Dialog>
      <div ref={strip} className="till-category-strip scroll-soft flex min-w-0 gap-2 overflow-x-auto">
        {choices.map(c => <button key={c.id} type="button" aria-pressed={c.id === activeCategoryId}
          onClick={() => onSelect(c.id)}
          className="flex min-h-12 shrink-0 items-center gap-2 rounded-xl bg-card px-3 font-semibold aria-pressed:bg-primary aria-pressed:text-primary-foreground">
          {c.color ? <span className="size-2.5 rounded-full" style={{ backgroundColor: c.color }} /> : <LayoutGrid size={18} />}
          <bdi className="till-category-label">{c.name}</bdi>
          <bdi className="num text-sm">{c.count}</bdi>
        </button>)}
      </div>
    </div>
  );
});
