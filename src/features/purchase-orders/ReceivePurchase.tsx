import { useMemo, useState } from "react";
import { AmountInput } from "@/components/AmountInput";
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
import { quantityDraft, readMoney } from "@/utils/numbers";
import { changedEstimates, outstanding, qtyUnits, receiptAmounts } from "@/utils/purchases";
import { purchaseError, type PurchaseEdit } from "./purchase";
import { readReceipt, useCheckpoint } from "./scanRecovery";
import { RecoveryNotice } from "./ScanIssues";
import { useScanDraft } from "./scanIssues";
import { ReceiptLine } from "./ReceiptLine";
import { ReceiptScanner } from "./ReceiptScanner";
import { fillOutstanding, quantities, type ReceiptDraft, type ReceiptRow } from "./receiptDraft";
import { usePurchaseCatalog } from "./usePurchaseCatalog";
import { usePurchaseSave } from "./usePurchaseSave";
import { useQuantityFocus } from "@/hooks/useQuantityFocus";

function recoveredCost(item: PurchaseOrderItem, row?: PurchaseReceiptInput["items"][number]) {
  if (!row) return;
  if (row.supplierCostEntered) return row.unitCost.toFixed(2);
  if (!row.acceptedQuantity) return;
  // A legacy zero needs fresh entry. Returning undefined here would reapply the order estimate.
  if (row.unitCost === 0) return "";
  if (row.unitCost !== item.estimatedUnitCost) return row.unitCost.toFixed(2);
}

function calculate(row: ReceiptRow, costText: string): PurchaseReceiptInput["items"][number] | null {
  const q = quantities(row);
  if (!q || q.available < 0) return null;
  const { accepted, damaged, rejected, backordered } = q;
  const cost = readMoney(costText);
  if (accepted > 0 && cost == null) return null;
  return { itemId: row.item.id, acceptedQuantity: accepted, unitCost: cost ?? 0,
    ...(accepted && row.unitCost !== undefined && (cost === 0 || cost === row.item.estimatedUnitCost) ? { supplierCostEntered: true } : {}),
    ...(row.scannedCodes && { scannedCodes: row.scannedCodes }),
    damagedQuantity: damaged,
    rejectedQuantity: rejected, backorderedQuantity: backordered };
}

type Props = PurchaseEdit & { initial?: Pending<PurchaseReceiptInput>; reviewed?: string[] };

export function ReceivePurchase(props: Props) {
  const [version, reset] = useState(0);
  return <Form key={version} {...props} initial={version ? undefined : props.initial} reset={() => reset(version + 1)} />;
}

function Form({ order, onCancel, onSaved, initial, reviewed, reset }: Props & { reset: () => void }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const original = initial?.body;
  const direct = original ? original.directDelivery === true : order.status === "draft";
  const { catalog, products, byId, costText, ownsCodes } = usePurchaseCatalog(!initial, order.items);
  const quantity = useQuantityFocus();
  const [recovery] = useState(() => readReceipt(order, original?.expectedRevision));
  const { saved } = recovery;
  const [each, setEach] = useState(saved?.each ?? false);
  const [draft, setDraft] = useScanDraft<ReceiptDraft>(() => ({ issues: saved?.issues, rows: saved?.rows ?? order.items.flatMap(item => {
    const row = original?.items.find(line => line.itemId === item.id);
    if (!row && outstanding(item) <= 0) return [];
    const entry = (n?: number) => quantityDraft(item.unit, n || undefined);
    return [{ item, accepted: entry(row?.acceptedQuantity ?? (direct ? item.orderedQuantity : undefined)), damaged: entry(row?.damagedQuantity),
      scannedCodes: row?.scannedCodes, rejected: entry(row?.rejectedQuantity), backordered: entry(row?.backorderedQuantity),
      unitCost: direct && !row && reviewed?.includes(item.id) ? item.estimatedUnitCost.toFixed(2) : recoveredCost(item, row) }];
  }) }));
  const { rows } = draft;
  const [invoice, setInvoice] = useState(saved?.invoice ?? original?.supplierInvoiceNumber ?? "");
  const [discount, setDiscount] = useState(saved?.discount ?? original?.discountAmount?.toFixed(2) ?? "");
  const [dueDate, setDueDate] = useState(saved?.dueDate ?? original?.billDueDate ?? "");
  const [createBill, setCreateBill] = useState(saved?.createBill ?? original?.createBill ?? false);
  const [note, setNote] = useState(saved?.note ?? original?.note ?? "");
  const checkpoint = useCheckpoint(recovery, { rows, issues: draft.issues, each, invoice, discount, dueDate, createBill, note });
  const changed = useMemo(() => changedEstimates(order), [order]);
  const needsQuote = (item: PurchaseOrderItem) => item.estimatedUnitCost === 0 || changed.has(item.id);
  const costs = rows.map(row => costText(row.item.productId, row.unitCost, needsQuote(row.item) ? undefined : row.item.estimatedUnitCost));
  const calculated = rows.map((row, i) => calculate(row, costs[i]));
  const items = calculated.flatMap(line => line && (line.acceptedQuantity || line.damagedQuantity || line.rejectedQuantity || line.backorderedQuantity) ? [line] : []);
  const reduction = readMoney(discount || "0");
  const amount = reduction != null && calculated.every(Boolean) ? receiptAmounts(items, reduction) : null;
  const complete = !direct || calculated.every((line, i) => line && !line.backorderedQuantity &&
    qtyUnits(line.acceptedQuantity) + qtyUnits(line.damagedQuantity) + qtyUnits(line.rejectedQuantity) === qtyUnits(rows[i].item.orderedQuantity));
  const valid = !checkpoint.unreadable && !draft.issues?.length && complete && catalog.isSuccess && !catalog.isFetching &&
    items.length > 0 && !!amount && (!createBill || (!!invoice.trim() && amount.total > 0));
  const save = usePurchaseSave<PurchaseReceiptInput>(order.id, {
    ...(direct && { directDelivery: true }), items, createBill, expectedRevision: order.revision, discountAmount: reduction ?? 0,
    billTotal: amount?.total, supplierInvoiceNumber: invoice.trim() || undefined,
    billDueDate: createBill && dueDate ? dueDate : undefined, note: note.trim() || undefined,
  }, initial, api.purchaseOrders.pendingReceipt, api.purchaseOrders.receive, updated => { checkpoint.clear(); onSaved(updated); });
  // Laravel rejects the whole items list. Identify the affected lines only after
  // the reservation is released, without changing the exact retry payload.
  const changedScans = new Set<string>();
  if (!save.locked && catalog.isSuccess && !catalog.isFetching) {
    for (const row of rows) {
      const { id, productId, unit } = row.item;
      const product = byId.get(productId);
      if (!ownsCodes(productId, row.scannedCodes) ||
        ((row.scannedCodes?.length || row.accepted.text || row.damaged.text || row.rejected.text || row.backordered.text) &&
          (!product?.trackStock || (product.unit ?? "piece") !== unit))) {
        changedScans.add(id);
      }
    }
  }
  const total = save.saved
    ? save.saved.body.billTotal ?? receiptAmounts(save.saved.body.items, save.saved.body.discountAmount ?? 0)?.total
    : amount?.total;
  const warning = save.unavailable ? t("ledger.entryUnavailable") : changedScans.size
    ? (locale === "ar" ? "تغيّر رمز صنف. امسح كميات الصنف المتأثر وأعد العدّ." : "An item code changed. Clear the affected quantities and count again.")
    : save.error ? t(purchaseError(save.error))
    : save.retryOnly ? t("ledger.entryPending") : !amount && calculated.every(Boolean) ? t("purchase.amountCheck") : undefined;
  return <>
    <PageHeader title={t("purchase.receive")} subtitle={<><bdi>{order.supplierName}</bdi> · <bdi>{order.orderNumber}</bdi></>} divider={false} />
    {!save.retryOnly && !catalog.isSuccess && <QueryState query={catalog} />}
    <RecoveryNotice {...checkpoint} conflict={checkpoint.conflict && !save.locked} reset={reset} locked={save.locked} />
    <fieldset disabled={checkpoint.unreadable || checkpoint.conflict || save.locked || !catalog.isSuccess} className="min-w-0 space-y-4">
      {!direct && !save.retryOnly && <ReceiptScanner items={order.items} products={products} draft={draft} setDraft={setDraft}
        each={each} setEach={setEach} focus={quantity.focus} disabled={checkpoint.unreadable || checkpoint.conflict || save.locked || !catalog.isSuccess} />}
      {!save.retryOnly && <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-prose text-sm text-muted-foreground">{t(direct ? "purchase.checkAll" : "purchase.partialHint")}</p>
        {!each && <Button type="button" variant="secondary" className="whitespace-normal" onClick={() => setDraft(fillOutstanding)}>{t("purchase.fill")}</Button>}
      </div>}
      {/* Rebuild the list when the locked preview becomes editable. Chromium can otherwise keep it at zero height. */}
      <ul key={save.retryOnly ? "replay" : "edit"} className="divide-y rounded-2xl bg-card [container-type:inline-size]">{rows.map((row, i) => {
        const { item } = row;
        const saved = save.saved?.body.items.find(line => line.itemId === item.id);
        if (save.saved && !saved) return null;
        const product = saved ? undefined : byId.get(item.productId);
        return <ReceiptLine direct={direct} key={item.id} row={row} product={product} quantityId={quantity.id(item.id)}
          cost={saved?.unitCost.toFixed(2) ?? costs[i]} invalid={!save.retryOnly && catalog.isSuccess && !calculated[i]}
          onClearScan={changedScans.has(item.id) ? () => {
            if (changedScans.size === 1 && purchaseError(save.error) === "purchase.changedProduct") save.reset();
            quantity.focus(item.id);
          } : undefined}
          changed={changed.has(item.id)} needsQuote={needsQuote(item)} each={each} replay={save.retryOnly} setDraft={setDraft} />;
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
      disabled={(!save.retryOnly && checkpoint.conflict) || save.unavailable || save.stale || (!save.retryOnly && (!valid || changedScans.size > 0))}
      onConfirm={() => (save.retryOnly || checkpoint.prepare()) && save.mutate(undefined, { onError: error => {
        if (initial || items.some(line => line.scannedCodes) || purchaseError(error) === "purchase.costChanged") void catalog.refetch();
      } })} busy={save.isPending} onCancel={() => { if (save.retryOnly || checkpoint.conflict || checkpoint.unreadable || checkpoint.prepare()) onCancel(); }} error={warning}>
      <span className="text-sm">{t(createBill && !save.retryOnly ? "bills.remaining" : "purchase.net")}</span>
      <bdi className="num text-xl font-bold">{total !== undefined ? money(total) : "—"}</bdi>
    </DocumentBar>
  </>;
}
