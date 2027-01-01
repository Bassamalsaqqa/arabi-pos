import { memo } from "react";
import { useStore } from "@/app/StoreProvider";
import { QuantityInput } from "@/components/QuantityInput";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { StockCountItem, StockCountStatus } from "@/types";
import { stockLabel } from "@/utils/catalog";
import { fitsUnit, formatQuantity, measuredUnit, metricLabel, quantityDraft, readQuantity, type QuantityDraft } from "@/utils/numbers";
import { blank, blocked, changed, type Draft, invalidScan, itemName, needsCount, postedBalance } from "./counts";

export function CountStatus({ status }: { status: StockCountStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={status === "approved" ? "success" : status === "review" ? "warning" : "neutral"}>{t(`count.${status}`)}</StatusPill>;
}

export const CountRow = memo(function CountRow({ row, status, draft, onChange, onRecount, onEntered, busy }: {
  row: StockCountItem; status: StockCountStatus; draft?: Draft; onChange: (row: StockCountItem, entry: QuantityDraft) => void;
  onRecount: (id: string) => void; onEntered?: () => void; busy: boolean;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const name = itemName(row, locale);
  const editing = status === "counting";
  const changedLine = draft && changed(row, draft);
  const uncounted = needsCount(row) && blank(draft) && !changedLine;
  const entered = draft?.text ?? (needsCount(row) ? "" : String(row.countedQuantity));
  const base = readQuantity(entered);
  // New totals start in the sale unit. Preserve the original display of older saved drafts.
  const entry = draft?.entry ?? (draft && base != null ? quantityDraft(row.unit, base) : { text: entered, small: false });
  const quantity = (n: number | null | undefined) => n == null ? "—" : formatQuantity(n, row.unit, locale);
  const valid = base != null && fitsUnit(base, row.unit);
  const ar = locale === "ar";
  const variance = editing && draft && valid && !changedLine
    ? (Math.round(base * 1000) - Math.round(row.currentQuantity * 1000)) / 1000 : row.variance;
  const delta = variance != null && variance > 0 ? "+" + quantity(variance) : quantity(variance);
  const explicitZero = !needsCount(row) && row.countedQuantity === 0 && !draft;
  return <li className="grid min-w-0 grid-cols-1 items-center gap-2 p-2.5 [overflow-wrap:anywhere] sm:gap-3 sm:p-4 [@container(min-width:39rem)]:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_minmax(10rem,1fr)]">
    <div className="contents min-w-0 [@container(min-width:39rem)]:block">
      <bdi className="order-first block text-lg font-bold leading-snug">{name}</bdi>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        {!editing && (row.unit === "piece" || row.unit === "box") &&
          <span>{t(`products.unit.${row.unit}`)}</span>}
        {editing && (uncounted ? <StatusPill tone="neutral">{t("count.unset")}</StatusPill> :
          draft ? <StatusPill tone="warning">{t("count.waiting")}</StatusPill> :
          explicitZero && <StatusPill tone="info">{ar ? "معدود: صفر" : "Counted zero"}</StatusPill>)}
        {row.sku && <bdi>{row.sku}</bdi>}{row.barcode && <bdi>{row.barcode}</bdi>}
      </div>
      {row.countedAt && <time dateTime={row.countedAt} className="block text-sm text-muted-foreground">
        {formatDateTime(row.countedAt, locale, store?.settings?.localization.timezone)}
      </time>}
    </div>
    <dl className="count-balances grid min-w-0 grid-cols-3 gap-2 rounded-xl bg-muted/40 p-2 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere] [&>div]:flex [&>div]:flex-col [&>div]:justify-between">
      <div><dt>{t("count.started")}</dt><dd className="mt-1 text-base font-semibold text-foreground"><bdi>{quantity(row.expectedQuantity)}</bdi></dd></div>
      <div><dt>{t(editing ? "count.current" : "count.atCount")}</dt>
        <dd className="mt-1 text-base font-semibold text-foreground"><bdi>{quantity(editing ? row.currentQuantity : row.atCount)}</bdi></dd></div>
      <div><dt>{t("count.variance")}</dt><dd className={`mt-1 text-base font-bold ${variance ? "text-[hsl(var(--warning))]" : "text-foreground"}`}><bdi dir="ltr">{delta}</bdi></dd></div>
    </dl>
    {editing ? <div className="order-first min-w-0 [@container(min-width:39rem)]:order-none">
      <QuantityInput id={"count-" + row.id} unit={row.unit} label={t("count.actual")} nameDetail={stockLabel(name, row)} showConversion
        disabled={busy || !row.available || changedLine || !!draft?.pending} value={entry} className="scroll-mt-20 scroll-mb-[42dvh] text-xl font-bold tabular-nums [@container(max-width:15rem)]:scroll-mb-24"
        onKeyDown={event => {
          if (event.key === "Enter" && valid && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onEntered?.();
          }
        }}
        wrapperClassName="text-sm" placeholder="—" onValueChange={value => onChange(row, value)} aria-invalid={!!draft && !uncounted && !valid} />
      {draft && base != null && !valid && !measuredUnit(row.unit) &&
        <p className="mt-1 text-sm text-destructive">{t("catalog.whole")}</p>}
    </div> : <dl className="order-first flex flex-wrap justify-between gap-2 rounded-xl bg-muted/40 p-2 [@container(min-width:39rem)]:order-none text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">
      <div><dt>{t("count.actual")}</dt><dd className="mt-1 text-xl font-bold text-foreground"><bdi>{quantity(row.countedQuantity)}</bdi></dd></div>
      {draft && <div className="text-warning"><dt>{ar ? "مسودتك" : "Your draft"}</dt>
        <dd className="mt-1 text-base font-bold"><bdi dir="ltr">{entry.text || "—"} {metricLabel(row.unit, entry.small, locale)}</bdi></dd></div>}
      {status === "approved" && row.approvedQuantity != null && <div><dt>{t("count.after")}</dt><dd className="mt-1 text-base font-bold text-foreground"><bdi>{quantity(row.approvedQuantity)}</bdi></dd></div>}
      {status === "review" && <div><dt>{t("count.after")}</dt><dd className="mt-1 text-base font-bold text-foreground"><bdi>{blocked(row) ? "—" : quantity(postedBalance(row))}</bdi></dd></div>}
    </dl>}
    {editing && !row.available && <p className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t("count.unavailable")}</p>}
    {editing && changedLine && <div className="col-span-full flex flex-wrap items-center gap-3 rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2">
      <p role="alert" className="min-w-0 flex-1 text-sm font-medium text-[hsl(var(--warning))]">
        {!needsCount(row) && <span className="block">{ar ? "العد المحفوظ" : "Saved count"} · <bdi>{quantity(row.countedQuantity)}</bdi></span>}
        {t(invalidScan(row, draft) ? "count.codeChanged" : "count.changed")}
      </p>
      <Button id={"recount-" + row.id} variant="outline" disabled={busy} onClick={() => onRecount(row.id)}>{t("count.recount")}</Button></div>}
    {status === "review" && blocked(row) && <p className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(row.available ? "count.recheck" : "count.unavailable")}</p>}
  </li>;
});
