import { Link } from "react-router-dom";
import { RotateCcw } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { PurchaseOrder, PurchaseReceipt } from "@/types";
import { stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit } from "@/utils/numbers";
import { outstanding } from "@/utils/purchases";
import { productName } from "./purchase";

export function OrderHistory({ order, onReturn, onPay, onLink }: {
  order: PurchaseOrder; onReturn: (r: PurchaseReceipt) => void; onPay: (r: PurchaseReceipt) => void; onLink: (r: PurchaseReceipt) => void;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const date = (stamp: string) => formatDateTime(stamp, locale, store?.settings?.localization.timezone);
  const byId = new Map(order.items.map(item => [item.id, item]));
  const title = (id: string) => {
    const item = byId.get(id)!;
    const label = stockLabel(productName(item, locale), item);
    return measuredUnit(item.unit) ? label : [label, t(`products.unit.${item.unit}`)].join(" · ");
  };
  const quantity = (id: string, value: number) => formatQuantity(value, byId.get(id)!.unit, locale);
  const pricedQuantity = (id: string, value: number, cost: number) => {
    const { unit } = byId.get(id)!;
    return <span className="inline-flex flex-wrap items-baseline gap-x-1 tabular-nums">
      <bdi>{quantity(id, value)}</bdi>
      {measuredUnit(unit) ? <span>· <bdi>{money(cost)}</bdi> / {t(`products.unit.${unit}`)}</span> :
        <span>× <bdi>{money(cost)}</bdi></span>}
    </span>;
  };
  const needsReview = order.receipts.some(r => r.items.some(i => i.returnableQuantity == null));
  return <div className="space-y-5 [overflow-wrap:anywhere]">
    {order.note && <p className="rounded-xl bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground">{order.note}</p>}
    {order.closeReason && <p className="rounded-xl bg-muted px-3.5 py-2.5 text-sm">{order.closeReason}</p>}
    {needsReview && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3.5 py-2.5 text-sm font-medium text-destructive">{t("purchase.review")}</p>}
    {!!order.receipts.length && <section>
      <h2 className="mb-2 text-lg font-bold">{t("purchase.deliveries")}</h2>
      <ul className="space-y-3">{order.receipts.slice().reverse().map(receipt => {
        const { bill } = receipt;
        const pending = bill && api.supplierBills.pendingPayment(bill.id);
        const linkable = receipt.netAmount > 0 && receipt.items.every(i => i.returnableQuantity === i.acceptedQuantity);
        return <li key={receipt.id} className="space-y-3 rounded-2xl bg-card p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <bdi className="text-base font-bold">{receipt.supplierInvoiceNumber || t("purchase.receipt")}</bdi>
              <p className="text-sm text-muted-foreground">{date(receipt.receivedAt)}</p>
            </div>
            <div className="text-end"><p className="text-sm text-muted-foreground">{t(bill ? "bills.remaining" : "purchase.net")}</p>
              <bdi className="num text-xl font-bold">{money(bill?.remainingAmount ?? receipt.netAmount)}</bdi>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {bill ? <>
              <Link className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary underline underline-offset-4" to={"/supplier-bills?bill=" + bill.id}>
                {t("common.total")} <bdi>{money(bill.totalAmount)}</bdi>
              </Link>
              <span>{t("bills.paid")} <bdi>{money(bill.paidAmount)}</bdi></span>
              <span>{t("bills.credited")} <bdi>{money(bill.creditedAmount ?? 0)}</bdi></span>
            </> : <StatusPill tone="neutral">{t("purchase.noBill")}</StatusPill>}
            {!!receipt.discountAmount && <span>{t("common.discount")} <bdi>{money(receipt.discountAmount)}</bdi></span>}
          </div>
          {receipt.note && <p className="text-sm text-muted-foreground">{receipt.note}</p>}
          <ul className="divide-y rounded-xl bg-muted/35 px-3">{receipt.items.map(item => <li key={item.id} className="grid grid-cols-1 items-center gap-1.5 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
            <bdi className="font-semibold">{title(item.itemId)}</bdi>
            <span className="flex flex-wrap items-center gap-2 tabular-nums sm:justify-end">
              {pricedQuantity(item.itemId, item.acceptedQuantity, item.unitCost)}
              {!!item.discountAmount && <StatusPill tone="info">{t("common.discount")} <bdi>{money(item.discountAmount)}</bdi></StatusPill>}
              {!!item.damagedQuantity && <StatusPill tone="danger">{t("purchase.damaged")} {quantity(item.itemId, item.damagedQuantity)}</StatusPill>}
              {!!item.rejectedQuantity && <StatusPill tone="danger">{t("purchase.rejected")} {quantity(item.itemId, item.rejectedQuantity)}</StatusPill>}
              {!!item.backorderedQuantity && <StatusPill tone="warning">{t("purchase.backordered")} {quantity(item.itemId, item.backorderedQuantity)}</StatusPill>}
              <bdi className="ms-auto text-end font-bold sm:ms-0 sm:min-w-24">{money(item.netAmount)}</bdi>
            </span>
          </li>)}</ul>
          {pending && <Button onClick={() => onPay(receipt)}>{t("bills.reviewPayment")}</Button>}
          {!needsReview && <div className="flex flex-wrap gap-2 empty:hidden [&>button]:whitespace-normal">
            {bill && !pending && bill.remainingAmount > 0 && <Button onClick={() => onPay(receipt)}>{t("bills.payNow")}</Button>}
            {!bill && linkable && <Button onClick={() => onLink(receipt)}>{t("purchase.linkBill")}</Button>}
            {receipt.items.some(i => (i.returnableQuantity ?? 0) > 0) && <Button variant="secondary" onClick={() => onReturn(receipt)}><RotateCcw />{t("purchase.return")}</Button>}
          </div>}
        </li>;
      })}</ul>
    </section>}
    {!!order.returns.length && <section>
      <h2 className="mb-2 text-lg font-bold">{t("purchase.returnHistory")}</h2>
      <ul className="divide-y rounded-2xl bg-card tabular-nums">{order.returns.slice().reverse().map(row => {
        const receipt = order.receipts.find(r => r.items.some(i => i.id === row.items[0]?.receiptItemId));
        return <li key={row.id} className="space-y-1.5 p-3.5 sm:px-4">
          <div className="flex flex-wrap justify-between gap-2">
            <bdi className="font-bold">{row.reason}</bdi>
            <span className="text-sm text-muted-foreground">{date(row.returnedAt)} <bdi>{receipt?.supplierInvoiceNumber}</bdi></span>
          </div>
          {row.items.map(item => <div className="flex flex-wrap justify-between gap-2" key={item.itemId}>
            <span><bdi>{title(item.itemId)}</bdi> · {quantity(item.itemId, item.quantity)}</span>
            <bdi className="font-semibold">{item.amount != null ? money(item.amount) : "—"}</bdi>
          </div>)}
          {row.creditAmount != null && <p className="font-semibold text-primary">{t("purchase.credit")} <bdi>{money(row.creditAmount)}</bdi></p>}
        </li>;
      })}</ul>
    </section>}
    <section>
      <h2 className="mb-2 text-lg font-bold">{t("purchase.lines")}</h2>
      <ul className="divide-y rounded-2xl bg-card tabular-nums">{order.items.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3.5 sm:px-4">
        <div><bdi className="font-bold">{title(item.id)}</bdi>
          <p className="text-sm text-muted-foreground">{pricedQuantity(item.id, item.orderedQuantity, item.estimatedUnitCost)}</p></div>
        {!!order.receipts.length && <div className="flex flex-wrap gap-2">
          <StatusPill tone="success">{t("purchase.accepted")} {quantity(item.id, item.acceptedQuantity)}</StatusPill>
          {!!item.returnedQuantity && <StatusPill tone="neutral">{t("purchase.returned")} {quantity(item.id, item.returnedQuantity)}</StatusPill>}
          {!!outstanding(item) && <StatusPill tone="warning">{t("purchase.left")} {quantity(item.id, outstanding(item))}</StatusPill>}
        </div>}
      </li>)}</ul>
      <div className="flex flex-wrap items-baseline justify-end gap-3 py-3 text-lg">{t("purchase.estimate")} <bdi className="num text-xl font-bold">{money(order.estimatedTotal)}</bdi></div>
    </section>
  </div>;
}
