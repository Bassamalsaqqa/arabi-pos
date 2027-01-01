import { memo, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { AmountInput } from "@/components/AmountInput";
import { QuantityInput } from "@/components/QuantityInput";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product } from "@/types";
import { stockCodes, stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit, metricLabel, quantityDraft, readMoney } from "@/utils/numbers";
import { countOf, productName } from "./purchase";
import { differences, editRow, piecesPerScan, quantities, type ReceiptDraft, type ReceiptRow } from "./receiptDraft";
import { SupplierCostHint } from "./SupplierCostHint";
import { returnToScanner } from "@/hooks/useQuantityFocus";

type Props = {
  direct: boolean;
  row: ReceiptRow;
  product?: Product;
  quantityId: string;
  cost: string;
  invalid: boolean;
  onClearScan?: () => void;
  changed: boolean;
  needsQuote: boolean;
  each: boolean;
  replay: boolean;
  setDraft: Dispatch<SetStateAction<ReceiptDraft>>;
};

// Keep unchanged lines out of the render path during rapid scans on long orders.
export const ReceiptLine = memo(function ReceiptLine({ direct, row, product, quantityId, cost, invalid, onClearScan, changed, needsQuote, each, replay, setDraft }: Props) {
  const { t, locale } = useI18n();
  const { item } = row;
  const update = (patch: Partial<ReceiptRow>) => setDraft(current => editRow(current, item.id, patch));
  const review = !!product && (!!product.costBasis || needsQuote || row.unitCost === "");
  const needsCost = invalid && !!countOf(row.accepted, item.unit) && readMoney(cost) === null;
  const name = productName(item, locale);
  const remaining = quantities(row)?.remaining;
  const costLabel = t("purchase.cost") + (measuredUnit(item.unit) ? " / " + t(`products.unit.${item.unit}`) : "");
  return <li className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 p-3 [overflow-wrap:anywhere] sm:px-4 [@container(min-width:36rem)]:grid-cols-[minmax(0,1fr)_22rem]">
    <div className="min-w-0 self-center [overflow-wrap:anywhere]">
      <bdi className="block font-semibold">{name}</bdi>
      <bdi className="block text-sm text-muted-foreground">{stockCodes(item)}</bdi>
      {!replay && <span className="text-sm text-muted-foreground">
        {direct ? (locale === "ar" ? "الكمية التي وصلت" : "Delivered") : t("purchase.ordered")} <bdi>{formatQuantity(item.orderedQuantity, item.unit, locale)}</bdi> · {direct ? (locale === "ar" ? "للمراجعة" : "To review") : t("purchase.left")} <bdi>
          {remaining == null || remaining < 0 ? "—" : formatQuantity(remaining / 1000, item.unit, locale)}
        </bdi>
      </span>}
      {review && <SupplierCostHint product={product} id={"basis-" + item.id} changed={changed} />}
    </div>
    <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-2 text-sm">
      <QuantityInput id={quantityId} onKeyDown={returnToScanner} unit={item.unit} value={row.accepted} label={t("purchase.accepted")} nameDetail={stockLabel(name, item)}
        onValueChange={accepted => update({ accepted })} placeholder="0" aria-invalid={invalid && !needsCost} />
      <label className="grid min-w-0 gap-1 font-medium">{costLabel}
        <AmountInput value={cost} onKeyDown={returnToScanner} aria-invalid={needsCost}
          aria-describedby={review ? "basis-" + item.id : undefined} aria-label={costLabel + " " + stockLabel(name, item)}
          onValueChange={unitCost => update({ unitCost })} /></label>
    </div>
    {onClearScan && <div className="col-span-full flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium text-destructive">{locale === "ar" ? "راجع الرمز الممسوح" : "Check scanned code"} · <bdi>{row.scannedCodes?.join(" · ")}</bdi></span>
      <Button type="button" variant="outline" className="min-h-11 whitespace-normal" onClick={() => {
        const empty = quantityDraft(item.unit);
        update({ accepted: empty, damaged: empty, rejected: empty, backordered: empty, scannedCodes: undefined });
        onClearScan();
      }}>{locale === "ar" ? "مسح كميات الصنف" : "Clear item quantities"}<span className="sr-only"> {name}</span></Button>
    </div>}
    {each && !replay && item.unit === "piece" && <label className="col-span-full flex flex-wrap items-center gap-2 text-sm font-medium">
      {locale === "ar" ? "عدد القطع لكل مسحة" : "Pieces per scan"}
      <AmountInput quantity onKeyDown={returnToScanner} wrapperClassName="w-24" value={row.piecesPerScan ?? ""} placeholder="1"
        aria-label={(locale === "ar" ? "عدد القطع لكل مسحة " : "Pieces per scan ") + stockLabel(name, item)}
        aria-invalid={!piecesPerScan(row)} onValueChange={piecesPerScan => update({ piecesPerScan })} />
      <span className="text-muted-foreground">{locale === "ar" ? "مثلاً 12 لكرتونة فيها 12 قطعة." : "For a case of 12, enter 12."}</span>
    </label>}
    <details className="group col-span-full min-w-0">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl bg-muted/55 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden [&::marker]:hidden">
        <DisclosureIndicator />
        <span>{differences.some(key => row[key].text) ? differences.filter(key => row[key].text).map(key =>
          [t(`purchase.${key}`), row[key].text, metricLabel(item.unit, row[key].small, locale)].filter(Boolean).join(" ")
        ).join(" · ") : direct ? (locale === "ar" ? "تالف أو مرفوض" : "Damaged or rejected") : t("purchase.differences")}</span>
      </summary>
      <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2.5 rounded-xl bg-muted/35 p-3 text-sm">
        {differences.filter(key => !direct || key !== "backordered").map(key => <QuantityInput key={key} unit={item.unit} label={t(`purchase.${key}`)} nameDetail={stockLabel(name, item)}
          value={row[key]} onValueChange={value => update({ [key]: value })} placeholder="0" />)}
      </div>
    </details>
    {invalid && !(needsCost && review) && <p role="alert" className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t("purchase.invalid")}</p>}
  </li>;
});
