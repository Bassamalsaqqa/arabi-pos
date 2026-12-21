import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, ScanBarcode } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { scanEvent } from "@/hooks/useScannerGuard";
import { normalizeSearch } from "@/features/pos/utils/catalog";
import type { Product } from "@/types";
import { catalogName, stockCodes } from "@/utils/catalog";
import { formatQuantity, toWesternDigits } from "@/utils/numbers";
import { Input } from "./ui/input";

export function StockPicker({ products, chosen, onPick }: {
  products: Product[]; chosen: string[]; onPick: (product: Product) => void;
}) {
  const { locale, t } = useI18n();
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const choices = useMemo(() => products.filter(p => p.active && p.trackStock).map(p => ({
    product: p, label: catalogName(p, locale),
    terms: normalizeSearch([p.name, p.nameAr, p.barcode, p.sku].join(" ")),
    codes: [p.barcode, p.sku].flatMap(code => code ? [toWesternDigits(code).trim().toLowerCase()] : []),
  })), [products, locale]);
  const needle = normalizeSearch(search);
  const used = new Set(chosen);
  const results = needle ? choices.filter(row => !used.has(row.product.id) && row.terms.includes(needle)).slice(0, 12) : [];
  function add(product: Product) {
    onPick(product);
    setSearch("");
    input.current?.focus({ preventScroll: true });
  }
  function scan(raw: string) {
    const code = toWesternDigits(raw).trim().toLowerCase();
    const exact = choices.filter(p => p.codes.includes(code));
    if (exact.length === 1 && !used.has(exact[0].product.id)) add(exact[0].product);
    else setSearch(raw);
  }
  useEffect(() => {
    const node = input.current;
    const receive = (event: Event) => scan((event as CustomEvent<string>).detail);
    node?.addEventListener(scanEvent, receive);
    return () => node?.removeEventListener(scanEvent, receive);
  });
  if (!choices.length) return <p className="text-muted-foreground">{t("stock.tracked")}</p>;
  return <div className="min-w-0">
    <div className="relative">
      <ScanBarcode className="absolute start-3 top-3 size-5 text-muted-foreground" />
      <Input type="search" ref={input} data-barcode="" autoComplete="off" className="ps-10" value={search}
        aria-label={t("stock.find")} placeholder={t("stock.find")} onChange={e => setSearch(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); scan(search); } }} />
    </div>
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
