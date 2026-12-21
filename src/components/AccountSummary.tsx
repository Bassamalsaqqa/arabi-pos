import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SummaryValue {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  onSelect?: () => void;
}

export function AccountSummary({ items, className }: { items: SummaryValue[]; className?: string }) {
  return (
    <div className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-px overflow-hidden rounded-2xl border bg-border", className)}>
      {items.map(item => {
        const contents = <>
          <span className="flex items-center justify-between gap-2 text-sm font-medium text-muted-foreground">
            {item.label}{item.onSelect && <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />}
          </span>
          <span className="block w-full text-start text-[1.4rem] font-bold leading-snug [overflow-wrap:anywhere] sm:text-2xl">
            <bdi className="num">{item.value}</bdi>
          </span>
          {item.detail && <span className="text-sm text-muted-foreground">{item.detail}</span>}
        </>;
        return item.onSelect ? (
          <button key={item.label} onClick={item.onSelect}
            className="flex min-w-0 flex-col gap-1.5 bg-card p-4 text-start hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>span]:w-full">
            {contents}
          </button>
        ) : <div key={item.label} className="min-w-0 space-y-1.5 bg-card p-3 sm:p-4">{contents}</div>;
      })}
    </div>
  );
}
