import { useMemo, useState } from "react";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { AmountInput } from "@/components/AmountInput";
import { QuantityInput } from "@/components/QuantityInput";
import { DocumentBar } from "@/components/DocumentBar";
import { QueryState } from "@/components/QueryState";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Pending } from "@/services/pendingDocument";
import type { PurchaseOrderItem, PurchaseReceiptInput } from "@/types";
import { stockCodes, stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit, metricLabel, quantityDraft, readMoney, type QuantityDraft } from "@/utils/numbers";
import { changedEstimates, outstanding, qtyUnits, receiptAmounts } from "@/utils/purchases";
import { countOf, productName, purchaseError, type PurchaseEdit } from "./purchase";
import { SupplierCostHint } from "./SupplierCostHint";
import { usePurchaseCatalog } from "./usePurchaseCatalog";
import { usePurchaseSave } from "./usePurchaseSave";

const other = ["damaged", "rejected", "backordered"] as const;
type Draft = { item: PurchaseOrderItem; accepted: QuantityDraft; unitCost?: string; damaged: QuantityDraft; rejected: QuantityDraft; backordered: QuantityDraft };

function recoveredCost(item: PurchaseOrderItem, row?: PurchaseReceiptInput["items"][number]) {
  if (!row) return;
  if (row.supplierCostEntered) return row.unitCost.toFixed(2);
  if (!row.acceptedQuantity) return;
  // A legacy zero needs fresh entry. Returning undefined here would reapply the order estimate.
  if (row.unitCost === 0) return "";
  if (row.unitCost !== item.estimatedUnitCost) return row.unitCost.toFixed(2);
}

function calculate(row: Draft, costText: string): PurchaseReceiptInput["items"][number] | null {
  const { unit, id } = row.item;
  const [accepted, damaged, rejected, backordered] = [row.accepted, row.damaged, row.rejected, row.backordered].map(q => countOf(q, unit));
  if (accepted == null || damaged == null || rejected == null || backordered == null) return null;
  const total = [accepted, damaged, rejected, backordered].reduce((sum, n) => sum + qtyUnits(n), 0);
  const cost = readMoney(costText);
  if (total > qtyUnits(outstanding(row.item)) || (accepted > 0 && cost == null)) return null;
  return { itemId: id, acceptedQuantity: accepted, unitCost: cost ?? 0,
    ...(accepted && row.unitCost !== undefined && (cost === 0 || cost === row.item.estimatedUnitCost) ? { supplierCostEntered: true } : {}),
    damagedQuantity: damaged,
    rejectedQuantity: rejected, backorderedQuantity: backordered };
}

export function ReceivePurchase({ order, onCancel, onSaved, initial, reviewed }: PurchaseEdit & { initial?: Pending<PurchaseReceiptInput>; reviewed?: string[] }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const original = initial?.body;
  const direct = original ? original.directDelivery === true : order.status === "draft";
  const { catalog, byId, costText } = usePurchaseCatalog(!initial);
  const [rows, setRows] = useState<Draft[]>(() => order.items.flatMap(item => {
    const row = original?.items.find(line => line.itemId === item.id);
    if (!row && outstanding(item) <= 0) return [];
    const entry = (n?: number) => quantityDraft(item.unit, n || undefined);
    return [{ item, accepted: entry(row?.acceptedQuantity ?? (direct ? item.orderedQuantity : undefined)), damaged: entry(row?.damagedQuantity),
      rejected: entry(row?.rejectedQuantity), backordered: entry(row?.backorderedQuantity),
      unitCost: direct && !row && reviewed?.includes(item.id) ? item.estimatedUnitCost.toFixed(2) : recoveredCost(item, row) }];
  }));
  const [invoice, setInvoice] = useState(original?.supplierInvoiceNumber ?? "");
  const [discount, setDiscount] = useState(original?.discountAmount?.toFixed(2) ?? "");
  const [dueDate, setDueDate] = useState(original?.billDueDate ?? "");
  const [createBill, setCreateBill] = useState(original?.createBill ?? false);
  const [note, setNote] = useState(original?.note ?? "");
  const changed = useMemo(() => changedEstimates(order), [order]);
  const needsQuote = (item: PurchaseOrderItem) => item.estimatedUnitCost === 0 || changed.has(item.id);
  const costs = rows.map(row => costText(row.item.productId, row.unitCost, needsQuote(row.item) ? undefined : row.item.estimatedUnitCost));
  const calculated = rows.map((row, i) => calculate(row, costs[i]));
  const items = calculated.flatMap(line => line && (line.acceptedQuantity || line.damagedQuantity || line.rejectedQuantity || line.backorderedQuantity) ? [line] : []);
  const reduction = readMoney(discount || "0");
  const amount = reduction != null && calculated.every(Boolean) ? receiptAmounts(items, reduction) : null;
  const complete = !direct || calculated.every((line, i) => line && !line.backorderedQuantity &&
    qtyUnits(line.acceptedQuantity) + qtyUnits(line.damagedQuantity) + qtyUnits(line.rejectedQuantity) === qtyUnits(rows[i].item.orderedQuantity));
  const valid = complete && catalog.isSuccess && !catalog.isFetching && items.length > 0 && !!amount && (!createBill || (!!invoice.trim() && amount.total > 0));
  const save = usePurchaseSave<PurchaseReceiptInput>(order.id, {
    ...(direct && { directDelivery: true }), items, createBill, expectedRevision: order.revision, discountAmount: reduction ?? 0,
    billTotal: amount?.total, supplierInvoiceNumber: invoice.trim() || undefined,
    billDueDate: createBill && dueDate ? dueDate : undefined, note: note.trim() || undefined,
  }, initial, api.purchaseOrders.pendingReceipt, api.purchaseOrders.receive, onSaved);
  const total = save.saved
    ? save.saved.body.billTotal ?? receiptAmounts(save.saved.body.items, save.saved.body.discountAmount ?? 0)?.total
    : amount?.total;
  const warning = save.unavailable ? t("ledger.entryUnavailable") : save.error ? t(purchaseError(save.error))
    : save.retryOnly ? t("ledger.entryPending") : !amount && calculated.every(Boolean) ? t("purchase.amountCheck") : undefined;
  const update = (item: Draft, patch: Partial<Draft>) => setRows(current => current.map(row => row === item ? { ...row, ...patch } : row));
  return <>
    <PageHeader title={t("purchase.receive")} subtitle={<><bdi>{order.supplierName}</bdi> · <bdi>{order.orderNumber}</bdi></>} divider={false} />
    {!save.retryOnly && !catalog.isSuccess && <QueryState query={catalog} />}
    <fieldset disabled={save.locked || !catalog.isSuccess} className="min-w-0 space-y-4">
      {!save.retryOnly && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose text-sm text-muted-foreground">{t(direct ? "purchase.checkAll" : "purchase.partialHint")}</p>
        <Button variant="secondary" className="whitespace-normal" onClick={() => setRows(rows.map(row => {
          const taken = other.reduce((n, key) => n + qtyUnits(countOf(row[key], row.item.unit) ?? 0), 0);
          return { ...row, accepted: quantityDraft(row.item.unit, Math.max(0, qtyUnits(outstanding(row.item)) - taken) / 1000, row.accepted.small) };
        }))}>{t("purchase.fill")}</Button>
      </div>}
      {/* Rebuild the list when the locked preview becomes editable. Chromium can otherwise keep it at zero height. */}
      <ul key={save.retryOnly ? "replay" : "edit"} className="divide-y rounded-2xl bg-card [container-type:inline-size]">{rows.map((row, i) => {
        const { item } = row;
        const saved = save.saved?.body.items.find(line => line.itemId === item.id);
        if (save.saved && !saved) return null;
        const product = saved ? undefined : byId.get(item.productId);
        const review = !!product && (!!product.costBasis || needsQuote(item) || row.unitCost === "");
        const invalid = !save.retryOnly && catalog.isSuccess && !calculated[i];
        const needsCost = invalid && !!countOf(row.accepted, item.unit) && readMoney(costs[i]) === null;
        const name = productName(item, locale);
        const costLabel = t("purchase.cost") + (measuredUnit(item.unit) ? " / " + t(`products.unit.${item.unit}`) : "");
        return <li key={item.id} className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 p-3 [overflow-wrap:anywhere] sm:px-4 [@container(min-width:36rem)]:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 self-center [overflow-wrap:anywhere]">
            <bdi className="block font-semibold">{name}</bdi>
            <bdi className="block text-sm text-muted-foreground">{stockCodes(item)}</bdi>
            {!save.retryOnly && <span className="text-sm text-muted-foreground">{t("purchase.left")} <bdi>{formatQuantity(outstanding(item), item.unit, locale)}</bdi></span>}
            {review && <SupplierCostHint product={product} id={"basis-" + item.id} changed={changed.has(item.id)} />}
          </div>
          <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-2 text-sm">
            <QuantityInput unit={item.unit} value={row.accepted} label={t("purchase.accepted")} nameDetail={stockLabel(name, item)}
              onValueChange={accepted => update(row, { accepted })} placeholder="0" aria-invalid={invalid && !needsCost} />
            <label className="grid min-w-0 gap-1 font-medium">{costLabel}
              <AmountInput value={saved?.unitCost.toFixed(2) ?? costs[i]} aria-invalid={needsCost}
                aria-describedby={review ? "basis-" + item.id : undefined} aria-label={costLabel + " " + stockLabel(name, item)}
                onValueChange={unitCost => update(row, { unitCost })} /></label>
          </div>
          <details className="group col-span-full min-w-0">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl bg-muted/55 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden [&::marker]:hidden">
              <DisclosureIndicator />
              <span>{other.some(key => row[key].text) ? other.filter(key => row[key].text).map(key =>
                [t(`purchase.${key}`), row[key].text, metricLabel(item.unit, row[key].small, locale)].filter(Boolean).join(" ")
              ).join(" · ") : t("purchase.differences")}</span>
            </summary>
            <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2.5 rounded-xl bg-muted/35 p-3 text-sm">
              {other.filter(key => !direct || key !== "backordered").map(key => <QuantityInput key={key} unit={item.unit} label={t(`purchase.${key}`)} nameDetail={stockLabel(name, item)}
                value={row[key]} onValueChange={value => update(row, { [key]: value })} placeholder="0" />)}
            </div>
          </details>
          {invalid && !(needsCost && review) && <p role="alert" className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t("purchase.invalid")}</p>}
        </li>;
      })}</ul>
      <div className="grid min-w-0 grid-cols-1 items-start gap-3 rounded-2xl bg-card p-3.5 text-sm font-medium sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
        <label className="col-span-full flex min-h-11 cursor-pointer items-center gap-2.5 text-base font-semibold">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={createBill} onChange={e => setCreateBill(e.target.checked)} />
          {t("purchase.recordBill")}
        </label>
        <label className="grid min-w-0 gap-1.5">{t("purchase.invoice")}<Input dir="auto" value={invoice} maxLength={120} required={createBill} onChange={e => setInvoice(e.target.value)} /></label>
        <label className="grid min-w-0 gap-1.5">{t("purchase.discount")}<AmountInput value={discount} onValueChange={setDiscount} placeholder="0.00" /></label>
        {createBill && <label className="grid min-w-0 gap-1.5">{t("bills.dueDate")}<Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></label>}
        <label className="grid min-w-0 gap-1.5 sm:last:even:col-span-2">{t("common.note")}<Input dir="auto" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></label>
      </div>
    </fieldset>
    <DocumentBar label={t(initial && save.retryOnly ? "common.retry" : "purchase.receiving")}
      disabled={save.unavailable || save.stale || (!save.retryOnly && !valid)}
      onConfirm={() => save.mutate(undefined, { onError: error => {
        if (initial || purchaseError(error) === "purchase.costChanged") void catalog.refetch();
      } })} busy={save.isPending} onCancel={onCancel} error={warning}>
      <span className="text-sm">{t(createBill && !save.retryOnly ? "bills.remaining" : "purchase.net")}</span>
      <bdi className="num text-xl font-bold">{total !== undefined ? money(total) : "—"}</bdi>
    </DocumentBar>
  </>;
}
