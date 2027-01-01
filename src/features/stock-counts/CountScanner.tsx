import { useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { ScanBarcode } from "lucide-react";
import { toast } from "sonner";
import { CameraScan } from "@/components/CameraScan";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { scanEvent } from "@/hooks/useScannerGuard";
import { useI18n } from "@/i18n/I18nProvider";
import type { StockCountItem } from "@/types";
import { measuredUnit, metricLabel } from "@/utils/numbers";
import { resolveScan } from "@/utils/resolveScan";
import { changed, code, itemName, needsCount } from "./counts";
import type { useCountDrafts } from "./useCountDrafts";
import type { useCountProducts } from "./useCountProducts";

export function CountScanner({ scanner, focus, search, onSearch, hasResults, products, codes, edits, busy, onMatch, children }: {
  scanner: RefObject<HTMLInputElement>; search: string; onSearch: (text: string) => void;
  focus: () => void; hasResults: boolean;
  products: ReturnType<typeof useCountProducts>; codes: Map<string, StockCountItem | null>;
  edits: ReturnType<typeof useCountDrafts>; busy: boolean; onMatch: (id: string, manual: boolean) => void;
  children: ReactNode;
}) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const each = !edits.totals;
  const [camera, setCamera] = useState(0);
  const [warning, setWarning] = useState("");
  const ready = !busy && products.isSuccess;
  const { last, drafts } = edits;
  const previous = last && codes.get(last.key);
  const row = previous && previous.id === last?.id ? previous : undefined;
  const draft = row && drafts[row.id];
  const canCorrect = row?.available && draft && !draft.pending && !changed(row, draft);
  useEffect(() => { setWarning(""); }, [drafts, busy]);

  // Resume a disconnected scanner, but never take focus from someone typing a quantity.
  useEffect(() => {
    if (!ready) return;
    const resume = () => {
      if (document.activeElement === document.body) focus();
    };
    resume();
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [ready, focus]);

  function scan(raw: string, fromCamera = false) {
    const key = code(raw);
    if (!key) return "rejected" as const;
    onSearch("");
    const reject = (reason: string, outcome: "rejected" | "ambiguous" = "rejected") => {
      const message = raw + " · " + reason;
      setWarning(message);
      toast.warning(message);
      return outcome;
    };
    if (!ready || !edits.inScope()) return reject(ar ? "انتظر حتى يجهز الجرد وأعد المسح." : "Wait for the count to load and scan again.");
    const match = resolveScan(products.data, key);
    const target = codes.get(key);
    if (match === "ambiguous" || target === null) return reject(t("count.several"), "ambiguous");
    if (match && !target && !match.active) return reject(ar ? "الصنف غير نشط." : "This product is inactive.");
    if (!target) return reject(t("count.unknown"));
    if (!match || match.id !== target.productId) return reject(t("count.codeChanged"));
    if (!target.available || !match.active || !match.trackStock || (match.unit ?? "piece") !== target.unit) return reject(t("count.unavailable"));
    const existing = drafts[target.id];
    if (existing && changed(target, existing)) return reject(t("count.changed"));
    if (existing?.pending) return reject(t("catalog.noSave"));
    const moved = !existing && !needsCount(target) && target.countedVersion !== target.stockVersion;
    const measured = measuredUnit(target.unit);
    const manual = !each || measured || moved;
    if (!edits.scan(target, key, manual)) {
      return reject(ar ? "راجع الكمية قبل إضافة وحدة." : "Check the quantity before adding one.");
    }
    setWarning("");
    if (moved || measured) toast.info(t(moved ? "count.changed" : "count.weigh"));
    // Stop continuous capture before handing a measured item to its quantity field.
    if (manual && each && fromCamera) setCamera(n => n + 1);
    onMatch(target.id, manual);
    if (measured) return "measurement" as const;
    return manual ? "recognized" as const : "accepted" as const;
  }

  useLayoutEffect(() => {
    const input = scanner.current;
    const receive = (event: Event) => scan((event as CustomEvent<string>).detail);
    input?.addEventListener(scanEvent, receive);
    return () => input?.removeEventListener(scanEvent, receive);
  });

  const feedback = <>
    {warning && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]"><bdi>{warning}</bdi></p>}
    {row && draft && last && <div className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl bg-muted p-1 text-foreground [&>button]:px-1">
      <div role="status" aria-atomic="true" className="min-w-0 flex-[1_1_7rem] text-base font-semibold [overflow-wrap:anywhere]">
        <span className="sr-only">{ar ? "آخر صنف" : "Last item"} </span>
        <bdi>{itemName(row, locale)}</bdi>{" · "}
        <bdi dir="ltr" className="font-bold tabular-nums">{draft.entry?.text || draft.text || "—"} {measuredUnit(row.unit)
          ? metricLabel(row.unit, !!draft.entry?.small, locale) : t(`products.unit.${row.unit}`)}</bdi>
      </div>
      {each && !last.manual && <Button size="sm" variant="outline" className="min-w-11" dir="ltr" disabled={!ready || !canCorrect}
        onClick={() => { focus(); scan(last.key); }}>+1</Button>}
      <Button size="sm" className="min-w-11" variant="ghost" disabled={busy || !canCorrect}
        onClick={() => { edits.undo(row); setWarning(""); focus(); }}>{ar ? "تراجع" : "Undo"}</Button>
    </div>}
  </>;
  return <div className="mb-3 grid min-w-0 grid-cols-1 gap-2 rounded-2xl bg-card p-2 [overflow-wrap:anywhere] sm:p-3" data-scan-ready={ready}>
    <div className="grid min-w-0 grid-cols-1 gap-2 [@container(min-width:34rem)]:grid-cols-[minmax(0,1fr)_14rem]">
      <div role="group" aria-label={ar ? "طريقة العدّ" : "Scan mode"} className="grid grid-cols-2 gap-1 rounded-xl [@container(max-width:14rem)]:grid-cols-1 bg-muted p-1">
        {[true, false].map(value => <Button key={String(value)} variant={each === value ? "default" : "ghost"}
          size="sm" className="whitespace-normal px-1" disabled={busy} aria-pressed={each === value}
          onClick={() => { edits.chooseTotals(!value); setWarning(""); focus(); }}>
          {value ? (ar ? "مسح كل قطعة" : "Scan each") : (ar ? "إدخال المجموع" : "Enter total")}
        </Button>)}
      </div>
      {children}
    </div>
    <p id="count-scan-hint" className="text-sm text-muted-foreground">{each ? t("count.scanHint") : ar
      ? "امسح مرة وأدخل المجموع بدل الكمية السابقة. أدخل صفراً للرف الفارغ."
      : "Scan once and enter the total to replace the count. Enter zero for an empty shelf."}</p>
    {!products.isSuccess && <QueryState query={products} />}
    <div className="flex min-w-0 items-center gap-2">
      <div className="relative min-w-0 flex-1">
        <ScanBarcode aria-hidden className="pointer-events-none absolute start-3 top-3 size-5 text-muted-foreground [@container(max-width:15rem)]:hidden" />
        <Input ref={scanner} className="scroll-mt-2 ps-10 md:text-base [@container(max-width:15rem)]:ps-2" aria-describedby="count-scan-hint"
          data-barcode="" disabled={busy || products.isPending} value={search} autoComplete="off" aria-label={t("count.scan")} placeholder={t("count.scan")}
          onPointerDown={e => { e.currentTarget.inputMode = "text"; }}
          onChange={e => onSearch(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.shiftKey || !e.currentTarget.value.trim() || (e.key !== "Enter" && e.key !== "Tab")) return;
            const key = code(e.currentTarget.value);
            if (e.key === "Tab" && hasResults && !codes.has(key) && !/\d/.test(key)) return;
            e.preventDefault();
            scan(e.currentTarget.value);
          }} />
      </div>
      <CameraScan key={camera} disabled={!ready} continuous={each} onScan={raw => scan(raw, true)}>{feedback}</CameraScan>
    </div>
    {feedback}
  </div>;
}
