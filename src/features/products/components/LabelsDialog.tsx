import { useLayoutEffect, useRef } from "react";
import JsBarcode from "jsbarcode";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { Product } from "@/types";
import { catalogName } from "@/utils/catalog";

function modules(code: string) {
  // Leave quiet zones on both sides. Long symbols get the full width of the page.
  if (!/^[ -~]+$/.test(code)) return Infinity;
  return 11 * (/^\d+$/.test(code) ? Math.ceil(code.length / 2) + 1 : code.length) + 55;
}

export default function LabelsDialog({ products, onClose }: { products: Product[]; onClose: () => void }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const printable = products.flatMap(product => {
    const code = product.barcode || product.sku;
    return code && modules(code) <= 590 ? [{ product, code }] : [];
  });
  const skipped = products.length - printable.length;
  return <Dialog open onOpenChange={next => { if (!next) onClose(); }}>
    <DialogContent className="max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-3xl">
      <DialogHeader><DialogTitle>{t("products.labels")} · {printable.length}</DialogTitle></DialogHeader>
      <div className="min-h-0 overflow-y-auto scroll-soft">
        {skipped > 0 && <p className="mb-3 rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm font-medium text-[hsl(var(--warning))]">{t("catalog.labelsSkipped")} · {skipped}</p>}
        <div id="catalog-label-sheet" className="grid gap-3 sm:grid-cols-2">
          {printable.map(({ product, code }) => <div key={product.id}
            className={"min-w-0 break-inside-avoid rounded-xl border border-dashed border-border bg-white p-3 text-center text-black " + (modules(code) > 280 ? "col-span-full" : "")}>
            <div className="flex flex-wrap justify-between gap-2 font-semibold [overflow-wrap:anywhere]">
              <bdi>{catalogName(product, locale)}</bdi>
              <span><bdi>{money(product.price)}</bdi>{product.unit && product.unit !== "piece" && <> / {t(`products.unit.${product.unit}`)}</>}</span>
            </div>
            <BarcodeSvg value={code} />
            <bdi dir="ltr" className="block font-mono text-sm [overflow-wrap:anywhere]">{code}</bdi>
          </div>)}
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("common.close")}</Button>
        <Button disabled={!printable.length} onClick={() => window.print()}>{t("products.labels.print")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function BarcodeSvg({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    JsBarcode(node, value, { format: "CODE128", displayValue: false, height: 90, width: 2, margin: 0, marginLeft: 24, marginRight: 24 });
    node.setAttribute("preserveAspectRatio", "none");
  }, [value]);
  return <svg ref={ref} className="my-1 h-14 w-full" role="img" aria-label={value} />;
}
