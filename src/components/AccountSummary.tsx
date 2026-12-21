import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SummaryValue {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  emphasis?: boolean;
  onSelect?: () => void;
}

export function AccountSummary({ items, className }: { items: SummaryValue[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-px overflow-hidden rounded-2xl border bg-border [container-type:inline-size]", className)}>
      {items.map(item => {
        const layout = cn(
          "flex min-w-0 grow basis-full flex-wrap items-baseline sm:basis-56 gap-x-3 gap-y-0.5 px-3 py-2.5 text-start [overflow-wrap:anywhere] sm:flex-col sm:flex-nowrap sm:items-stretch sm:gap-1.5 sm:p-4",
          // Keep four totals in pairs when only three 14rem columns would fit.
          items.length === 4 && "[@container(min-width:42rem)_and_(max-width:57rem)]:basis-[45%]",
          item.emphasis ? "bg-primary-soft text-primary" : "bg-card",
        );
        const contents = <>
          <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground max-sm:flex-[1_1_7rem] sm:justify-between">
            {item.label}{item.onSelect && <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />}
          </span>
          <span className="max-w-full text-xl font-bold leading-snug max-sm:ms-auto max-sm:w-max max-[360px]:text-lg sm:text-2xl">
            <bdi className="num">{item.value}</bdi>
          </span>
          {item.detail && <span className="text-sm text-muted-foreground max-sm:basis-full">{item.detail}</span>}
        </>;
        return item.onSelect ? (
          <button key={item.label} type="button" onClick={item.onSelect}
            className={cn(layout, "min-h-11 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}>
            {contents}
          </button>
        ) : <div key={item.label} className={layout}>{contents}</div>;
      })}
    </div>
  );
}
