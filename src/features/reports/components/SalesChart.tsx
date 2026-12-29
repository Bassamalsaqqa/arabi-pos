import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { BarChart3, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { arabiColors, badgeToneStyle, formatAxisAmount } from "./reportTokens";

export interface ChartDatum {
  key: string;
  label: string;
  fullLabel?: string;
  value: number;
  detail?: string;
  to?: string;
}

interface SalesChartProps {
  title: string;
  subtitle?: string;
  data: ChartDatum[];
  emptyMessage: string;
  orientation?: "vertical" | "horizontal";
  actionLabel?: string;
}

/**
 * Accessible interactive plot with zero baseline, direct labels, negative-value
 * separation, keyboard navigation, a live selected readout bar beneath the
 * plot, and an inline semantic data table alternative. Uses real provided
 * series only and never synthesizes missing buckets.
 */
export function SalesChart({
  title,
  subtitle,
  data,
  emptyMessage,
  orientation = "vertical",
  actionLabel,
}: SalesChartProps) {
  const { locale, dir } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const [view, setView] = useState<"chart" | "table">("chart");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const verticalRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const horizontalRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const maxAbs = useMemo(
    () => data.reduce((max, item) => Math.max(max, Math.abs(item.value)), 0),
    [data],
  );
  const hasNegative = useMemo(() => data.some((item) => item.value < 0), [data]);

  const activeIndex = useMemo(() => {
    if (!data.length) return -1;
    if (selectedKey) {
      const found = data.findIndex((item) => item.key === selectedKey);
      if (found >= 0) return found;
    }
    return data.length - 1;
  }, [data, selectedKey]);

  const active = activeIndex >= 0 ? data[activeIndex] : null;
  const resolvedView = view;
  const effectiveActionLabel = actionLabel ?? (ar ? "عرض الفواتير" : "View receipts");

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    refs: React.MutableRefObject<Array<HTMLButtonElement | null>>,
  ) => {
    const forwardKey = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
    const backKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    let next = index;
    if (event.key === forwardKey || event.key === "ArrowDown") {
      next = Math.min(data.length - 1, index + 1);
    } else if (event.key === backKey || event.key === "ArrowUp") {
      next = Math.max(0, index - 1);
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = data.length - 1;
    } else {
      return;
    }
    if (next !== index) {
      event.preventDefault();
      setSelectedKey(data[next].key);
      refs.current[next]?.focus();
    }
  };

  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold leading-snug">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {data.length > 0 && (
          <div
            role="group"
            aria-label={ar ? "طريقة عرض البيانات" : "Display mode"}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-muted p-1"
          >
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={resolvedView === "chart"}
              onClick={() => setView("chart")}
              className={cn(
                "min-h-11 rounded-lg px-3 text-sm font-semibold",
                resolvedView === "chart"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <BarChart3 aria-hidden />
              {ar ? "رسم" : "Chart"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={resolvedView === "table"}
              onClick={() => setView("table")}
              className={cn(
                "min-h-11 rounded-lg px-3 text-sm font-semibold",
                resolvedView === "table"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Table2 aria-hidden />
              {ar ? "الجدول" : "Table"}
            </Button>
          </div>
        )}
      </div>

      {!data.length ? (
        <p className="rounded-xl bg-muted/50 px-4 py-8 text-center text-sm text-muted-foreground">
          {emptyMessage}
        </p>
      ) : resolvedView === "table" ? (
        <div className="overflow-x-auto rounded-xl border border-border/70">
          <table className="data-table min-w-full">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col">{ar ? "الفترة / البند" : "Period / Item"}</th>
                <th scope="col">{ar ? "التفاصيل" : "Details"}</th>
                <th scope="col" className="text-end">{ar ? "المبلغ" : "Amount"}</th>
                {data.some((d) => d.to) && (
                  <th scope="col" className="text-end">{ar ? "إجراء" : "Action"}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {data.map((item) => {
                const negative = item.value < 0;
                return (
                  <tr key={item.key}>
                    <th scope="row" className="font-semibold text-foreground">
                      <bdi>{item.fullLabel ?? item.label}</bdi>
                    </th>
                    <td className="text-sm text-muted-foreground">
                      {item.detail ? <bdi>{item.detail}</bdi> : "—"}
                    </td>
                    <td
                      className={cn(
                        "text-end font-bold",
                        negative && "text-destructive",
                      )}
                    >
                      <bdi dir="ltr" className="money num">
                        {money(item.value)}
                      </bdi>
                      {negative && (
                        <span className="ms-1.5 text-xs font-semibold">
                          ({ar ? "سالب" : "Negative"})
                        </span>
                      )}
                    </td>
                    {data.some((d) => d.to) && (
                      <td className="text-end">
                        {item.to ? (
                          <Button variant="link" size="sm" className="min-h-11 px-1" asChild>
                            <Link to={item.to}>{effectiveActionLabel}</Link>
                          </Button>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="min-w-0 space-y-3 [container-type:inline-size]">
          {hasNegative && (
            <p
              className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium"
              style={badgeToneStyle.rose}
            >
              {ar
                ? "بعض الفترات صافيها سالب (مرتجعات أو إلغاءات أعلى من المبيعات)."
                : "Some periods are net negative (returns or voids exceed sales)."}
            </p>
          )}

          {orientation === "horizontal" ? (
            <HorizontalBars
              label={title}
              data={data}
              maxAbs={maxAbs}
              activeIndex={activeIndex}
              buttonRefs={horizontalRefs}
              onSelect={setSelectedKey}
              onKeyDown={(e, idx) => handleKeyDown(e, idx, horizontalRefs)}
              money={money}
              ar={ar}
            />
          ) : (
            <>
              {/* Vertical plot on wide containers (≥ 30rem) */}
              <div className="hidden [@container(min-width:30rem)]:block">
                <div
                  role="group"
                  aria-label={title}
                  className="flex min-h-[15.5rem] items-end gap-2 overflow-x-auto pb-1 pt-2 sm:gap-3"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(to top, transparent 0, transparent calc(25% - 1px), hsl(var(--border)) 25%)",
                    backgroundSize: "100% 82%",
                    backgroundRepeat: "no-repeat",
                  }}
                >
                  {data.map((item, index) => {
                    const selected = index === activeIndex;
                    const negative = item.value < 0;
                    const ratio = maxAbs > 0 ? Math.max(4, (Math.abs(item.value) / maxAbs) * 100) : 4;
                    const barHeightRem = (ratio / 100) * 10.5;
                    const barColor = negative
                      ? arabiColors.red
                      : selected
                        ? arabiColors.chart2
                        : arabiColors.chart1;

                    return (
                      <button
                        key={item.key}
                        ref={(el) => {
                          verticalRefs.current[index] = el;
                        }}
                        type="button"
                        aria-pressed={selected}
                        aria-label={`${item.fullLabel ?? item.label}: ${money(item.value)}${negative ? ` (${ar ? "سالب" : "Negative"})` : ""}${item.detail ? ` · ${item.detail}` : ""}`}
                        onClick={() => setSelectedKey(item.key)}
                        onKeyDown={(e) => handleKeyDown(e, index, verticalRefs)}
                        className={cn(
                          "group flex min-h-11 min-w-[3.25rem] flex-1 flex-col items-center justify-end gap-1.5 rounded-xl px-1 py-1 text-center transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-1",
                          selected && "bg-muted/50",
                        )}
                      >
                        <bdi
                          dir="ltr"
                          className={cn(
                            "num text-xs font-semibold leading-none sm:text-[0.8125rem]",
                            negative
                              ? "text-destructive"
                              : selected
                                ? "text-foreground"
                                : "text-muted-foreground",
                          )}
                        >
                          {formatAxisAmount(item.value)}
                        </bdi>
                        <span
                          aria-hidden
                          className="block w-full max-w-14 rounded-b-[4px] rounded-t-[10px] transition-all duration-150 group-hover:opacity-90"
                          style={{
                            height: `${Math.max(0.5, barHeightRem)}rem`,
                            backgroundColor: barColor,
                          }}
                        />
                        <bdi
                          className={cn(
                            "max-w-full truncate text-xs font-semibold leading-tight sm:text-sm",
                            selected ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {item.label}
                        </bdi>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Horizontal labeled rows on narrow containers (< 30rem) */}
              <div className="block [@container(min-width:30rem)]:hidden">
                <HorizontalBars
                  label={title}
                  data={data}
                  maxAbs={maxAbs}
                  activeIndex={activeIndex}
                  buttonRefs={horizontalRefs}
                  onSelect={setSelectedKey}
                  onKeyDown={(e, idx) => handleKeyDown(e, idx, horizontalRefs)}
                  money={money}
                  ar={ar}
                />
              </div>
            </>
          )}

          {/* Selected series readout beneath the plot per DESIGN.md */}
          {active && (
            <div
              role="status"
              aria-live="polite"
              className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl px-4 py-3"
              style={active.value < 0 ? badgeToneStyle.rose : badgeToneStyle.mint}
            >
              <div className="min-w-0">
                <span className="font-bold">
                  <bdi>{active.fullLabel ?? active.label}</bdi>
                </span>
                {active.detail && (
                  <span className="ms-2 text-sm opacity-90">
                    · <bdi>{active.detail}</bdi>
                  </span>
                )}
                {active.value < 0 && (
                  <span className="ms-2 text-sm font-semibold">
                    · {ar ? "صافي سالب" : "Net negative"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <bdi dir="ltr" className="money num text-base font-bold sm:text-lg">
                  {money(active.value)}
                </bdi>
                {active.to && (
                  <Link
                    to={active.to}
                    className="inline-flex min-h-11 items-center rounded-lg bg-card px-3 text-sm font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {effectiveActionLabel}
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function HorizontalBars({
  label,
  data,
  maxAbs,
  activeIndex,
  buttonRefs,
  onSelect,
  onKeyDown,
  money,
  ar,
}: {
  label: string;
  data: ChartDatum[];
  maxAbs: number;
  activeIndex: number;
  buttonRefs: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  onSelect: (key: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => void;
  money: (amount: number) => string;
  ar: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-label={label}>
      {data.map((item, index) => {
        const selected = index === activeIndex;
        const negative = item.value < 0;
        const widthPct = maxAbs > 0 ? Math.max(2, (Math.abs(item.value) / maxAbs) * 100) : 2;
        const barColor = negative
          ? arabiColors.red
          : selected
            ? arabiColors.chart2
            : arabiColors.chart1;

        return (
          <button
            key={item.key}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            aria-pressed={selected}
            aria-label={`${item.fullLabel ?? item.label}: ${money(item.value)}${negative ? ` (${ar ? "سالب" : "Negative"})` : ""}${item.detail ? ` · ${item.detail}` : ""}`}
            onClick={() => onSelect(item.key)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cn(
              "grid min-h-11 grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-1",
              selected ? "bg-muted" : "hover:bg-muted/50",
            )}
          >
            <bdi
              className={cn(
                "max-w-36 truncate text-sm font-semibold",
                selected ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {item.label}
            </bdi>
            <span
              aria-hidden
              className="h-3 w-full overflow-hidden rounded-full bg-muted/80"
            >
              <span
                className="block h-full rounded-full transition-all duration-150"
                style={{
                  width: `${widthPct}%`,
                  backgroundColor: barColor,
                }}
              />
            </span>
            <bdi
              dir="ltr"
              className={cn(
                "money num text-sm font-bold",
                negative && "text-destructive",
              )}
            >
              {money(item.value)}
            </bdi>
          </button>
        );
      })}
    </div>
  );
}
