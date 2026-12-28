import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { countByCategory } from "../utils/categoryCounts";
import type { Category, Product } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight, LayoutGrid } from "lucide-react";
import { catalogName, categoryColor } from "@/utils/catalog";

interface CategoryRailProps {
  categories: Category[];
  products: Product[];
  activeCategoryId: string | null;
  onSelect: (categoryId: string | null) => void;
}

export const CategoryRail = memo(function CategoryRail({ categories, products, activeCategoryId, onSelect }: CategoryRailProps) {
  const { t, locale, dir } = useI18n();
  const counts = useMemo(() => countByCategory(products), [products]);

  const panel = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: false, after: false });
  useLayoutEffect(() => {
    const frame = panel.current!;
    const view = strip.current!;
    const row = view.firstElementChild!;
    const update = () => {
      const style = getComputedStyle(frame);
      // Compare with the full panel, even while the arrows occupy part of it.
      const width = frame.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      const overflow = width > 0 && style.flexDirection === "row" && row.scrollWidth > width + 1;
      const offset = Math.abs(view.scrollLeft);
      const before = overflow && offset > 1;
      const after = overflow && offset + view.clientWidth < view.scrollWidth - 1;
      setEdges(prev => prev.before === before && prev.after === after ? prev : { before, after });
    };
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    observer.observe(row);
    observer.observe(view);
    view.addEventListener("scroll", update);
    update();
    return () => {
      view.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [dir]);

  const hasArrows = edges.before || edges.after;
  const initializedDirection = useRef<typeof dir | null>(null);
  useLayoutEffect(() => {
    // In RTL, WebKit can snap to the second item as the arrows mount.
    // Keep the cashier's position when returning from the ticket or Pay.
    if (!hasArrows || initializedDirection.current === dir) return;
    initializedDirection.current = dir;
    strip.current!.scrollLeft = 0;
  }, [dir, hasArrows]);

  function arrow(forward: boolean) {
    if (!hasArrows) return null;
    const label = forward ? (locale === "ar" ? "الأقسام التالية" : "Next categories")
      : (locale === "ar" ? "الأقسام السابقة" : "Previous categories");
    const Icon = forward ? ChevronRight : ChevronLeft;
    const enabled = forward ? edges.after : edges.before;
    return <button type="button" aria-label={label} title={label} aria-disabled={!enabled}
      className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted hover:text-primary aria-disabled:bg-transparent aria-disabled:text-muted-foreground aria-disabled:opacity-50"
      onClick={() => {
        if (!enabled) return;
        const view = strip.current!;
        const bounds = view.getBoundingClientRect();
        const buttons = Array.from(view.querySelectorAll("button"));
        if (!forward) buttons.reverse();
        const right = forward === (dir === "ltr");
        // A page-width jump can skip a partially visible category entirely.
        const target = buttons.find(button => {
          const box = button.getBoundingClientRect();
          return right ? box.right > bounds.right + 1 : box.left < bounds.left - 1;
        });
        if (target && target.offsetWidth <= view.clientWidth) {
          target.scrollIntoView({ block: "nearest", inline: "start" });
        } else {
          // A custom name can be wider than the visible strip.
          view.scrollBy({ left: (view.clientWidth - 16) * (right ? 1 : -1) });
        }
      }}>
      <Icon aria-hidden className="size-5 rtl:rotate-180" />
    </button>;
  }

  return (
    <div ref={panel} role="group" aria-label={t("nav.categories")} className="till-categories rounded-xl bg-card">
      {arrow(false)}
      <div ref={strip} className="till-category-strip scroll-soft flex min-h-0 min-w-0 flex-1 snap-x snap-mandatory overflow-auto [flex-direction:inherit]">
        <div className="flex min-w-full shrink-0 gap-1 [flex-direction:inherit]">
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
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: categoryColor(category.color) }}
                  />
                }
              />
            );
          })}
        </div>
      </div>
      {arrow(true)}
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
      onClick={event => {
        event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
        onClick();
      }}
      aria-pressed={active}
      className={cn(
        "relative shrink-0 snap-start text-start px-3 py-2 rounded-xl min-h-11 font-medium",
        "flex items-center justify-between gap-2",
        active
          ? "bg-primary text-primary-foreground"
          : "hover:bg-[hsl(var(--surface-soft))] text-foreground",
      )}
    >
      <span className="flex items-center gap-2 min-w-0">
        {leading}
        <span className="till-category-label truncate">{label}</span>
      </span>
      <bdi className={cn("num text-sm", !active && "text-muted-foreground")}>{count}</bdi>
    </button>
  );
}
