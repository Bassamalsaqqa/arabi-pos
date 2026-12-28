import { memo } from "react";
import { useStore } from "@/app/StoreProvider";
import { AmountInput } from "@/components/AmountInput";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { StockCountItem, StockCountStatus } from "@/types";
import { stockLabel } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { blocked, changed, type Draft, invalidScan, itemName, needsCount, postedBalance, validCount } from "./counts";

export function CountStatus({ status }: { status: StockCountStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={status === "approved" ? "success" : status === "review" ? "warning" : "neutral"}>{t(`count.${status}`)}</StatusPill>;
}

export const CountRow = memo(function CountRow({ row, status, draft, onChange, onRecount, busy }: {
  row: StockCountItem; status: StockCountStatus; draft?: Draft; onChange: (row: StockCountItem, text: string) => void;
  onRecount: (id: string) => void; busy: boolean;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const name = itemName(row, locale);
  const editing = status === "counting";
  const changedLine = draft && changed(row, draft);
  const entered = draft?.text ?? (needsCount(row) ? "" : String(row.countedQuantity));
  const quantity = (n: number | null | undefined) => n == null ? "—" : formatQuantity(n, row.unit, locale);
  const variance = draft && validCount(entered, row) ? Math.round((Number(entered) - row.currentQuantity) * 1000) / 1000 : row.variance;
  const delta = variance != null && variance > 0 ? "+" + quantity(variance) : quantity(variance);
  return <li className="grid min-w-0 items-center gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(11rem,1.3fr)_minmax(13rem,2fr)_minmax(9rem,1fr)]">
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <bdi className="font-semibold [overflow-wrap:anywhere]">{name}</bdi>
        {!editing && (row.unit === "piece" || row.unit === "box") &&
          <span className="text-sm text-muted-foreground">{t(`products.unit.${row.unit}`)}</span>}
        {editing && (draft ? <StatusPill tone="warning">{t("count.waiting")}</StatusPill> :
          needsCount(row) && <StatusPill tone="neutral">{t("count.unset")}</StatusPill>)}
      </div>
      <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        <bdi>{row.sku}</bdi><bdi>{row.barcode}</bdi>
      </div>
      {row.countedAt && <time dateTime={row.countedAt} className="block text-sm text-muted-foreground">
        {formatDateTime(row.countedAt, locale, store?.settings?.localization.timezone)}
      </time>}
    </div>
    <dl className="grid min-w-0 grid-cols-3 gap-2 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere] [&>div]:flex [&>div]:flex-col [&>div]:justify-between">
      <div><dt>{t("count.started")}</dt><dd className="mt-1 font-semibold text-foreground"><bdi>{quantity(row.expectedQuantity)}</bdi></dd></div>
      <div><dt>{t(editing ? "count.current" : "count.atCount")}</dt>
        <dd className="mt-1 font-semibold text-foreground"><bdi>{quantity(editing ? row.currentQuantity : row.atCount)}</bdi></dd></div>
      <div><dt>{t("count.variance")}</dt><dd className="mt-1 font-semibold text-foreground"><bdi dir="ltr">{delta}</bdi></dd></div>
    </dl>
    {editing ? <div>
      <label className="mb-1 block text-sm font-medium" htmlFor={"count-" + row.id}>
        {t("count.actual")} · {t(`products.unit.${row.unit}`)}<span className="sr-only"> {stockLabel(name, row)}</span>
      </label>
      <AmountInput id={"count-" + row.id} quantity disabled={busy || !row.available || changedLine || !!draft?.pending}
        value={entered} className="md:text-base" placeholder="—" onValueChange={text => onChange(row, text)} aria-invalid={!!draft && !validCount(entered, row)} />
      {draft && entered && !validCount(entered, row) && Number.isFinite(Number(entered)) && Number(entered) % 1 !== 0 && row.unit !== "kg" && row.unit !== "liter" &&
        <p className="mt-1 text-sm text-destructive">{t("catalog.whole")}</p>}
    </div> : <dl className="flex flex-wrap justify-between gap-2 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">
      <div><dt>{t("count.actual")}</dt><dd className="mt-1 text-base font-bold text-foreground"><bdi>{quantity(row.countedQuantity)}</bdi></dd></div>
      {status === "approved" && row.approvedQuantity != null && <div><dt>{t("count.after")}</dt><dd className="mt-1 text-base font-bold text-foreground"><bdi>{quantity(row.approvedQuantity)}</bdi></dd></div>}
      {status === "review" && <div><dt>{t("count.after")}</dt><dd className="mt-1 text-base font-bold text-foreground"><bdi>{blocked(row) ? "—" : quantity(postedBalance(row))}</bdi></dd></div>}
    </dl>}
    {editing && !row.available && <p className="text-sm text-destructive lg:col-span-full">{t("count.unavailable")}</p>}
    {editing && changedLine && <div className="flex flex-wrap items-center gap-3 lg:col-span-full">
      <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">{t(invalidScan(row, draft) ? "count.codeChanged" : "count.changed")}</p>
      <Button id={"recount-" + row.id} variant="outline" disabled={busy} onClick={() => onRecount(row.id)}>{t("count.recount")}</Button></div>}
    {status === "review" && blocked(row) && <p className="text-sm text-destructive lg:col-span-full">{t(row.available ? "count.recheck" : "count.unavailable")}</p>}
  </li>;
});
