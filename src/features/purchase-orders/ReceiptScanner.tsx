import { useLayoutEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { ScanBarcode, Undo2, X } from "lucide-react";
import { CameraScan } from "@/components/CameraScan";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { scanEvent } from "@/hooks/useScannerGuard";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product, ProductUnit, PurchaseOrderItem } from "@/types";
import { stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit, toWesternDigits } from "@/utils/numbers";
import { countOf, productName } from "./purchase";
import { applyScan, matchReceipt, receiptTotals, undoScan, type ReceiptDraft } from "./receiptDraft";

type Props = {
  items: PurchaseOrderItem[];
  products: Product[];
  draft: ReceiptDraft;
  setDraft: Dispatch<SetStateAction<ReceiptDraft>>;
  each: boolean;
  setEach: (value: boolean) => void;
  focus: (id: string) => void;
  disabled: boolean;
};

export function ReceiptScanner({ items, products, draft, setDraft, each, setEach, focus, disabled }: Props) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const input = useRef<HTMLInputElement>(null);
  const { last, problem } = draft;
  const row = last && draft.rows.find(line => line.item.id === last.id);
  const accepted = row && countOf(row.accepted, row.item.unit);
  const label = ar ? "امسح الباركود أو أدخل الرمز" : "Scan or enter a code";

  function display(value: number, unit: ProductUnit) {
    if (measuredUnit(unit)) return formatQuantity(value, unit, locale);
    const suffix = ar ? t(`products.unit.${unit}`) : unit === "box" ? (value === 1 ? "box" : "boxes") : (value === 1 ? "piece" : "pieces");
    return value + " " + suffix;
  }

  function scan(raw: string, one = false) {
    const code = toWesternDigits(raw).trim();
    if (!code || disabled || !input.current) return;
    input.current.value = "";
    const match = matchReceipt(items, products, code);
    setDraft(current => applyScan(current, match, code, one ? "one" : each ? "each" : "enter"));
    if (typeof match !== "string" && (!each || measuredUnit(match.unit))) focus(match.id);
    else input.current.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const node = input.current;
    const receive = (event: Event) => scan((event as CustomEvent<string>).detail);
    node?.addEventListener(scanEvent, receive);
    return () => node?.removeEventListener(scanEvent, receive);
  });

  const reason = problem && {
    unknown: t("pos.scan.notFound"),
    ambiguous: t("count.several"),
    outside: ar ? "هذا الصنف غير موجود في الطلب." : "This item is not on the order.",
    changed: ar ? "تغيّر الصنف أو رمزه. راجع الطلب." : "Item or code changed. Check the order.",
    full: ar ? "الكمية تتجاوز المتبقي في الطلب." : "That exceeds the quantity left on the order.",
    invalid: ar ? "راجع الكميات التي أدخلتها أولاً." : "Check the entered quantities first.",
    pack: ar ? "أدخل عدداً صحيحاً موجباً للقطع في كل مسحة." : "Enter a whole number of pieces per scan, at least 1.",
  }[problem.reason];
  const feedback = <>
    {problem && <div className="flex items-center gap-2 rounded-xl bg-[hsl(var(--destructive-soft))] ps-3 text-destructive">
      <p role="alert" className="min-w-0 flex-1 py-2 text-sm font-medium [overflow-wrap:anywhere]">
        {ar ? "لم تُحسب" : "Not counted"} ({problem.count}) · <bdi>{problem.code}</bdi> · {reason}
      </p>
      <Button type="button" size="icon" variant="ghost" aria-label={t("common.close")} onClick={() => {
        setDraft(current => ({ ...current, problem: undefined }));
        input.current?.focus();
      }}><X /></Button>
    </div>}
    {row && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-1.5">
      <p role="status" className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
        <span className="block">{ar ? "آخر صنف" : "Last item"} · <bdi className="font-semibold">{stockLabel(productName(row.item, locale), row.item)}</bdi></span>
        {measuredUnit(row.item.unit) ? t("count.weigh") : <>{t("purchase.accepted")} <bdi className="font-semibold">
          {accepted == null ? "—" : display(accepted, row.item.unit)}
        </bdi> {last.added && <bdi dir="ltr">(+{last.added})</bdi>}</>}
      </p>
      {each && measuredUnit(row.item.unit) && <Button type="button" size="sm" variant="secondary" onClick={() => {
        setEach(false);
        focus(row.item.id);
      }}>{ar ? "أدخل الكمية" : "Enter quantity"}</Button>}
      {each && !measuredUnit(row.item.unit) && <Button type="button" variant="secondary" size="sm" className="min-w-11" disabled={disabled}
        onClick={() => scan(last.code, true)}><bdi dir="ltr">+1</bdi></Button>}
      {last.previous && <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => {
        setDraft(undoScan);
        input.current?.focus();
      }}><Undo2 className="rtl:-scale-x-100" />{ar ? "تراجع" : "Undo"}</Button>}
    </div>}
  </>;
  return <div className="min-w-0 space-y-2 rounded-2xl bg-card p-3">
    <div role="group" aria-label={ar ? "طريقة الاستلام" : "Receiving mode"} className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
      {[false, true].map(value => <Button type="button" variant="choice" size="sm" key={String(value)} aria-pressed={each === value}
        className="whitespace-normal px-2" onClick={() => {
          setEach(value);
          if (input.current) {
            input.current.inputMode = value ? "none" : "text";
            input.current.focus();
            input.current.select();
          }
        }}>{value ? (ar ? "امسح كل قطعة" : "Scan each item") : (ar ? "امسح ثم أدخل الكمية" : "Scan then enter quantity")}</Button>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-0 flex-1 basis-40">
        <ScanBarcode aria-hidden className="pointer-events-none absolute start-3 top-3 size-5 text-muted-foreground" />
        <Input type="search" data-barcode="" ref={input} autoComplete="off" aria-label={label} placeholder={label}
          inputMode={each ? "none" : "text"} className="ps-10" disabled={disabled}
          onPointerDown={e => { e.currentTarget.inputMode = "text"; }}
          onBlur={e => { if (each) e.currentTarget.inputMode = "none"; }}
          onKeyDown={e => {
            if (!e.nativeEvent.isComposing && !e.shiftKey && (e.key === "Enter" || e.key === "Tab") && e.currentTarget.value.trim()) {
              e.preventDefault();
              scan(e.currentTarget.value);
            }
          }} />
      </div>
      <CameraScan onScan={code => scan(code)} continuous={each} disabled={disabled}>{feedback}</CameraScan>
    </div>
    {feedback}
    <h3 className="text-sm font-medium">{ar ? "إجمالي الطلب بعد هذه الشحنة" : "Order totals after this delivery"}</h3>
    {[...receiptTotals(items, draft.rows)].map(([unit, total]) => <dl key={unit} aria-label={t(`products.unit.${unit}`)}
      className="flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
      {(["ordered", "accepted", "rejected", "damaged", "left"] as const).map(key => key === "damaged" && !total.damaged ? null :
        <div className="flex flex-wrap items-baseline gap-1" key={key}>
          <dt className="text-muted-foreground">{t(`purchase.${key}`)}</dt>
          <dd className="font-semibold"><bdi>{total.invalid && key !== "ordered" ? "—" : display(total[key] / 1000, unit)}</bdi></dd>
        </div>)}
    </dl>)}
  </div>;
}
