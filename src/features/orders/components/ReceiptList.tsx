import { useId } from "react";
import { Ban, Printer, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { useAuth } from "@/app/AuthProvider";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { OrderStatus, ReceiptRow } from "@/types";

const tones: Record<OrderStatus, StatusPillTone> = {
  completed: "success", refunded: "neutral", partially_refunded: "warning", held: "neutral", voided: "danger",
};

export type ReceiptAction = { id: string; kind: "copy" | "refund" | "void" };

export function ReceiptList({ rows, sessionId, choose, zone, showMatch }: {
  rows: ReceiptRow[];
  sessionId?: string;
  choose: (selection: ReceiptAction) => void;
  zone?: string;
  showMatch: boolean;
}) {
  const { t, locale } = useI18n();
  const { restricted } = useAuth();
  const money = useMoney();
  const listId = useId();
  return <ul className="surface-panel divide-y [container-type:inline-size]">
    {rows.map(row => {
      const receiptId = listId + "-" + row.id;
      const returned = !!row.refundOfOrderId;
      const canReturn = !restricted && !returned && ["completed", "partially_refunded"].includes(row.status);
      const canVoid = canReturn && row.status === "completed" && !!sessionId && row.cashSessionId === sessionId;
      const remainder = (Math.round(row.total * 100) - Math.round((row.refundedAmount ?? 0) * 100)) / 100;
      return <li key={row.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-1 p-3 sm:px-4 [@container(min-width:48rem)]:grid-cols-[minmax(0,1fr)_22rem]">
        <button className="grid min-h-11 grid-cols-[minmax(0,1fr)_fit-content(45%)] items-start gap-2 rounded-lg p-1 text-start [overflow-wrap:anywhere] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => choose({ id: row.id, kind: "copy" })}>
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <bdi id={receiptId} className="num font-bold">{row.receiptNumber}</bdi>
              <StatusPill tone={returned ? "info" : tones[row.status]}>
                {returned ? t("history.refund") : t(`orders.status.${row.status}`)}
              </StatusPill>
            </span>
            {row.customerName && <bdi className="block font-medium">{row.customerName}</bdi>}
            <span className="flex flex-wrap items-baseline gap-x-3 text-sm">
              {zone && <time dateTime={row.postedAt} className="num text-muted-foreground">{formatDateTime(row.postedAt, locale, zone)}</time>}
              <span>{row.methods.map(method => t(`receipt.method.${method}`)).join(" + ")}</span>
            </span>
          </span>
          <span className="min-w-0 text-end">
            <bdi className="num block break-words text-lg font-bold">{money(row.total)}</bdi>
            {showMatch && row.matchedAmount !== row.total && <span className="block text-sm text-primary">
              {t("history.matched")} <bdi>{money(row.matchedAmount)}</bdi>
            </span>}
            {row.status === "partially_refunded" && <span className="block text-sm text-muted-foreground">{t("history.remainder", { amount: money(remainder) })}</span>}
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-1 [@container(min-width:48rem)]:justify-end">
          <Button size="sm" aria-describedby={receiptId} variant="outline" className="min-h-11 max-sm:px-2" onClick={() => choose({ id: row.id, kind: "copy" })}>
            <Printer className="hidden sm:block" />{t("history.reprint")}
          </Button>
          {canReturn && <Button size="sm" aria-describedby={receiptId} variant="ghost" className="min-h-11 text-primary max-sm:px-2" disabled={!sessionId}
            onClick={() => choose({ id: row.id, kind: "refund" })}><RotateCcw className="hidden sm:block" />{t("history.return")}</Button>}
          {canVoid && <Button size="sm" aria-describedby={receiptId} variant="ghost" aria-label={t("orders.void")} className="ms-auto min-h-11 min-w-11 text-muted-foreground hover:text-destructive max-sm:px-2 [@container(min-width:48rem)]:ms-0"
            onClick={() => choose({ id: row.id, kind: "void" })}><Ban className="hidden sm:block" />{t("orders.voidShort")}</Button>}
        </div>
      </li>;
    })}
  </ul>;
}
