import { useId } from "react";
import { Ban, Printer, ReceiptText, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { useAuth } from "@/app/AuthProvider";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { OrderStatus, ReceiptRow } from "@/types";

const tones: Record<OrderStatus, StatusPillTone> = {
  completed: "success", refunded: "neutral", partially_refunded: "warning", held: "neutral", voided: "danger",
};

export type ReceiptAction = { id: string; kind: "copy" | "refund" | "void"; trigger?: HTMLButtonElement };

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
  return <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
    {rows.map(row => {
      const receiptId = listId + "-" + row.id;
      const returned = !!row.refundOfOrderId;
      const canReturn = !restricted && !returned && ["completed", "partially_refunded"].includes(row.status);
      const canVoid = canReturn && row.status === "completed" && !!sessionId && row.cashSessionId === sessionId;
      const remainder = (Math.round(row.total * 100) - Math.round((row.refundedAmount ?? 0) * 100)) / 100;
      return <li key={row.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-2 p-3 sm:p-4 [@container(min-width:51rem)]:grid-cols-[minmax(0,1fr)_auto]">
        <button className="grid min-h-11 grid-cols-[minmax(0,1fr)_fit-content(45%)] items-center gap-3 rounded-xl p-1 [@container(min-width:34rem)]:grid-cols-[auto_minmax(0,1fr)_fit-content(42%)] text-start [overflow-wrap:anywhere] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => choose({ id: row.id, kind: "copy" })}>
          <span aria-hidden className="hidden size-12 items-center justify-center rounded-xl bg-[hsl(var(--arabi-tint))] text-[hsl(var(--arabi-purple))] [@container(min-width:34rem)]:flex">
            {returned ? <RotateCcw /> : <ReceiptText />}
          </span>
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <bdi id={receiptId} dir="ltr" className="num text-lg font-bold">{row.receiptNumber}</bdi>
              <StatusPill tone={returned ? "info" : tones[row.status]}>
                {returned ? t("history.refund") : t(`orders.status.${row.status}`)}
              </StatusPill>
            </span>
            {row.customerName && <bdi className="block font-medium">{row.customerName}</bdi>}
            <span className="flex flex-wrap items-baseline gap-x-3 text-sm">
              {zone && <time dir="ltr" dateTime={row.postedAt} className="num text-muted-foreground [unicode-bidi:isolate]">{formatDateTime(row.postedAt, locale, zone)}</time>}
              <span>{row.methods.map(method => t(`receipt.method.${method}`)).join(" + ")}</span>
            </span>
          </span>
          <span className="min-w-0 text-end">
            <bdi dir="ltr" className="num block text-xl font-bold">{money(row.total)}</bdi>
            {showMatch && row.matchedAmount !== row.total && <span className="block text-sm text-primary">
              {t("history.matched")} <bdi dir="ltr">{money(row.matchedAmount)}</bdi>
            </span>}
            {row.status === "partially_refunded" && <span className="block text-sm text-muted-foreground">{t("history.remainder", { amount: "\u2066" + money(remainder) + "\u2069" })}</span>}
          </span>
        </button>
        <div className="flex flex-wrap items-center gap-2 [@container(min-width:51rem)]:justify-end">
          <Button aria-describedby={receiptId} variant="ghost" className="min-h-12 bg-muted px-3 max-sm:grow" onClick={() => choose({ id: row.id, kind: "copy" })}>
            <Printer className="hidden sm:block" />{t("history.reprint")}
          </Button>
          {canReturn && <Button aria-describedby={receiptId} variant="ghost" className="min-h-12 bg-primary-soft px-3 text-primary max-sm:grow" disabled={!sessionId}
            onClick={event => choose({ id: row.id, kind: "refund", trigger: event.currentTarget })}><RotateCcw className="hidden sm:block" />{t("history.return")}</Button>}
          {canVoid && <Button aria-describedby={receiptId} variant="ghost" aria-label={t("orders.void")} className="ms-auto min-h-12 min-w-12 px-2 text-[hsl(var(--arabi-red))] hover:bg-[hsl(var(--arabi-rose))] hover:text-[hsl(var(--arabi-red))] [@container(min-width:51rem)]:ms-0"
            onClick={() => choose({ id: row.id, kind: "void" })}><Ban className="hidden sm:block" />{t("orders.voidShort")}</Button>}
        </div>
      </li>;
    })}
  </ul>;
}
