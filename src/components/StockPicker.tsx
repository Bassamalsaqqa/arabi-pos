import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus, ScanBarcode } from "lucide-react";
import { CameraScan } from "@/components/CameraScan";
import { useI18n } from "@/i18n/I18nProvider";
import { scanEvent } from "@/hooks/useScannerGuard";
import { resolveScan } from "@/utils/resolveScan";
import { searchKey } from "@/utils/searchKey";
import type { Product } from "@/types";
import { catalogName, stockCodes } from "@/utils/catalog";
import { formatQuantity, toWesternDigits } from "@/utils/numbers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function StockPicker({ products, chosen, onPick, onRepeat, onRegister, disabled, limit }: {
  products: Product[]; chosen: string[]; onPick: (product: Product) => void;
  onRepeat?: (product: Product) => void; onRegister?: (code: string) => void; disabled?: boolean; limit?: number;
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const [search, setSearch] = useState("");
  const [problem, setProblem] = useState<{ code: string; message: string; unknown?: boolean }>();
  const input = useRef<HTMLInputElement>(null);
  const choices = useMemo(() => products.filter(p => p.active && p.trackStock).map(p => ({
    product: p, label: catalogName(p, locale),
    terms: searchKey([p.name, p.nameAr, p.barcode, p.sku].join(" ")),
  })), [products, locale]);
  const needle = searchKey(search);
  const used = new Set(chosen);
  const results = needle ? choices.filter(row => !used.has(row.product.id) && row.terms.includes(needle)).slice(0, 12) : [];
  function add(product: Product) {
    setProblem(undefined);
    setSearch("");
    if (used.has(product.id)) {
      if (onRepeat) onRepeat(product);
      else setProblem({ code: catalogName(product, locale), message: ar ? "الصنف مضاف بالفعل." : "Already added." });
      return;
    }
    if (limit && used.size >= limit) {
      setProblem({ code: catalogName(product, locale), message: ar ? `الحد الأقصى ${limit} صنفاً.` : `Limit of ${limit} products reached.` });
      return;
    }
    // A second hardware scan can arrive before the parent commits the new line.
    used.add(product.id);
    onPick(product);
    input.current?.focus({ preventScroll: true });
  }
  function scan(raw: string) {
    const code = toWesternDigits(raw).trim();
    if (!code || disabled || !input.current || input.current.matches(":disabled")) return;
    const match = resolveScan(products, code);
    if (match && match !== "ambiguous" && match.active && match.trackStock) return add(match);
    setSearch("");
    setProblem({ code, unknown: !match, message: match === "ambiguous" ? t("count.several")
      : !match ? t("pos.scan.notFound")
      : !match.active ? (ar ? "الصنف غير نشط." : "This product is inactive.")
      : (ar ? "تتبّع المخزون غير مفعّل لهذا الصنف." : "Stock tracking is off for this product.") });
  }
  useLayoutEffect(() => {
    const node = input.current;
    const receive = (event: Event) => scan((event as CustomEvent<string>).detail);
    node?.addEventListener(scanEvent, receive);
    return () => node?.removeEventListener(scanEvent, receive);
  });
  if (!choices.length && !onRegister && !onRepeat) return <p className="text-muted-foreground">{t("stock.tracked")}</p>;
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-1 basis-36">
        <ScanBarcode aria-hidden className="pointer-events-none absolute start-3 top-3 size-5 text-muted-foreground" />
        <Input type="search" ref={input} data-barcode="" autoComplete="off" className="ps-10" value={search} disabled={disabled}
          aria-label={t("stock.find")} placeholder={t("stock.find")} onChange={e => { setSearch(e.target.value); setProblem(undefined); }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.shiftKey || !e.currentTarget.value.trim()) return;
            if (e.key === "Enter" || (e.key === "Tab" && (!results.length || resolveScan(products, e.currentTarget.value)))) {
              e.preventDefault();
              scan(e.currentTarget.value);
            }
          }} />
      </div>
      <CameraScan onScan={scan} disabled={disabled} />
    </div>
    {problem && <div className="mt-2 flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
      <p role="alert" className="text-sm font-medium text-destructive"><bdi>{problem.code}</bdi> · {problem.message}</p>
      {problem.unknown && onRegister && <Button type="button" variant="secondary" onClick={() => {
        onRegister(problem.code);
        setProblem(undefined);
      }}><Plus />{t("products.add")}</Button>}
    </div>}
    {needle && <div className="mt-1 max-h-60 divide-y overflow-y-auto rounded-lg border bg-card">
      {results.length ? results.map(({ product, label }) => <button key={product.id} type="button"
        className="flex min-h-12 w-full items-center gap-2 p-2 text-start hover:bg-muted focus-visible:bg-muted" onClick={() => add(product)}>
        <Plus className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><bdi className="font-medium">{label}</bdi>
          <bdi className="block text-sm text-muted-foreground">{stockCodes(product)}</bdi></span>
        <bdi className="text-sm">{formatQuantity(product.stockQty ?? 0, product.unit, locale)}</bdi>
      </button>) : <p role="status" className="p-3 text-muted-foreground">{t("catalog.none")}</p>}
    </div>}
  </div>;
}
