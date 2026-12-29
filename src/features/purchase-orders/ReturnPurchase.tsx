import { useState } from "react";
import { QuantityInput } from "@/components/QuantityInput";
import { DocumentBar } from "@/components/DocumentBar";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { billBalanceChanged, useBillBalance } from "@/features/supplier-bills/useBillBalance";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Pending } from "@/services/pendingDocument";
import type { PurchaseReceipt, SupplierReturnInput } from "@/types";
import { stockCodes, stockLabel } from "@/utils/catalog";
import { formatQuantity, quantityDraft, remainingQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import { minor, returnCents } from "@/utils/purchases";
import { countOf, productName, purchaseError, type PurchaseEdit } from "./purchase";
import { usePurchaseSave } from "./usePurchaseSave";

export function ReturnPurchase({ order, receipt, onCancel, onSaved, initial }: PurchaseEdit & {
  receipt: PurchaseReceipt; initial?: Pending<SupplierReturnInput>;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const byId = new Map(order.items.map(item => [item.id, item]));
  const [drafts, setDrafts] = useState<Record<string, QuantityDraft>>(() =>
    Object.fromEntries(initial?.body.items.map(row => [row.receiptItemId, quantityDraft(byId.get(row.itemId)?.unit, row.quantity)]) ?? []));
  const [reason, setReason] = useState(initial?.body.reason ?? "");
  const rows = receipt.items.filter(item => (item.returnableQuantity ?? 0) > 0 || drafts[item.id]).map(source => {
    const item = byId.get(source.itemId)!;
    const draft = drafts[source.id] ?? remainingQuantityDraft(item.unit, source.returnableQuantity);
    const quantity = countOf(draft, item.unit);
    const cents = quantity === 0 ? 0 : quantity != null ? returnCents(source, quantity) : null;
    return { source, item, draft, quantity, cents };
  });
  const items = rows.flatMap(({ item, source, quantity }) => quantity ? [{ itemId: item.id, receiptItemId: source.id, quantity }] : []);
  const quoted = rows.reduce((n, row) => n + (row.cents ?? 0), 0);
  const { balance, current } = useBillBalance({ id: receipt.bill?.id ?? "", supplierId: order.supplierId }, !!receipt.bill);
  const [reviewed, setReviewed] = useState<{ due: number; total: number }>();
  const [submittedBalance, setSubmittedBalance] = useState<number>();
  const save = usePurchaseSave<SupplierReturnInput>(order.id, {
    items, reason: reason.trim(), expectedAmount: quoted / 100, expectedRevision: order.revision,
    expectedRemainingAmount: current?.remainingAmount,
  }, initial, api.purchaseOrders.pendingReturn, api.purchaseOrders.createReturn, onSaved);
  // Today's available quantity and rounding penny may already reflect the return.
  // Only the saved command knows which total and credit split the operator saw.
  const total = save.saved ? minor(save.saved.body.expectedAmount) : quoted;
  const invalid = !save.retryOnly && rows.some(row => row.cents == null);
  const remaining = save.saved ? save.saved.body.expectedRemainingAmount : save.isPending ? submittedBalance : current?.remainingAmount;
  const billed = save.retryOnly ? remaining !== undefined : !!receipt.bill;
  const due = minor(remaining ?? 0);
  const applied = Math.min(total, due);
  const changed = !!receipt.bill && !save.locked && (billBalanceChanged(save.error)
    || (remaining !== undefined && remaining !== receipt.bill.remainingAmount));
  const checked = reviewed?.due === due && reviewed.total === total;
  const needsReview = !save.locked && current?.needsReview;
  const blocked = !!receipt.bill && (!current || needsReview || (changed && !checked));
  const warning = save.unavailable ? t("ledger.entryUnavailable")
    : save.error && !billBalanceChanged(save.error) ? t(purchaseError(save.error))
    : save.retryOnly ? t("ledger.entryPending") : changed && !checked && current && !needsReview ? t("purchase.reviewCredit") : undefined;
  const submit = () => {
    if (!save.retryOnly) setSubmittedBalance(current?.remainingAmount);
    save.mutate(undefined, { onError: error => {
      if (receipt.bill && billBalanceChanged(error)) {
        setReviewed(undefined);
        void balance.refetch();
      }
    } });
  };
  return <>
    <PageHeader title={t("purchase.return")} subtitle={<><bdi>{order.supplierName}</bdi> · <bdi>{receipt.supplierInvoiceNumber || order.orderNumber}</bdi></>} divider={false} />
    <fieldset className="min-w-0 space-y-4" disabled={save.locked}>
      <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">{rows.map(({ source, item, draft, cents }) => {
        if (save.saved && !save.saved.body.items.some(line => line.receiptItemId === source.id)) return null;
        const name = productName(item, locale);
        return <li key={source.id} className="grid min-w-0 grid-cols-1 items-center gap-2 p-3 [overflow-wrap:anywhere] sm:gap-4 sm:px-4 [@container(min-width:36rem)]:grid-cols-[minmax(0,1fr)_12rem_9rem]">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <bdi className="block font-semibold">{name}</bdi>
            <bdi className="block text-sm text-muted-foreground">{stockCodes(item)}</bdi>
            {!save.retryOnly && <p className="text-sm text-muted-foreground">{t("purchase.returnable")} <bdi>{formatQuantity(source.returnableQuantity!, item.unit, locale)}</bdi></p>}
          </div>
          <QuantityInput unit={item.unit} wrapperClassName="text-sm" value={draft} placeholder="0" aria-invalid={!save.retryOnly && cents == null}
            label={t("purchase.returnQty")} nameDetail={stockLabel(name, item)} onValueChange={value => setDrafts({ ...drafts, [source.id]: value })} />
          {!save.retryOnly && (cents == null ? <p role="alert" className="text-sm text-destructive">{t("purchase.invalid")}</p>
            : <bdi className="num text-end font-semibold">{money(cents / 100)}</bdi>)}
        </li>;
      })}</ul>
      <label className="grid gap-1.5 rounded-2xl bg-card p-3.5 text-sm font-medium sm:p-4">{t("purchase.returnReason")}
        <Input dir="auto" value={reason} required maxLength={300} onChange={e => setReason(e.target.value)} />
      </label>
      {!billed && <p className="rounded-2xl bg-muted/60 px-3.5 py-3 text-sm">{t("purchase.stockOnly")}</p>}
      {billed && remaining === undefined && <QueryState query={balance} />}
      {needsReview && <p role="alert" className="rounded-2xl bg-[hsl(var(--destructive-soft))] px-3.5 py-3 text-sm font-medium text-destructive">{t("purchase.review")}</p>}
      {billed && remaining !== undefined && !needsReview && <div className="space-y-3 rounded-2xl bg-card p-3.5 sm:p-4">
        <dl className="space-y-2 tabular-nums">
          <div className="flex flex-wrap justify-between gap-2">
            <dt>{t("purchase.creditApplied")}</dt><dd className="font-semibold"><bdi className="num">{invalid ? "—" : money(applied / 100)}</bdi></dd>
          </div>
          {!invalid && total > applied && <div className="flex flex-wrap justify-between gap-2">
            <dt>{t("purchase.excess")}</dt><dd className="font-semibold"><bdi>{money((total - applied) / 100)}</bdi></dd>
          </div>}
        </dl>
        <p className="text-sm text-muted-foreground">{t("supplier.applyNote")}</p>
        {changed && <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 font-medium text-[hsl(var(--warning))]">
          <Checkbox className="size-5 shrink-0" checked={checked} disabled={invalid || !items.length}
            onCheckedChange={value => setReviewed(value === true ? { due, total } : undefined)} />
          {t("purchase.checkedCredit")}
        </label>}
      </div>}
    </fieldset>
    <DocumentBar label={t(save.retryOnly ? "common.retry" : "purchase.returning")} onConfirm={submit}
      disabled={save.unavailable || save.stale || (!save.retryOnly && (invalid || !items.length || !reason.trim() || blocked))}
      busy={save.isPending} onCancel={onCancel} error={warning}>
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">{t("purchase.credit")}
          <bdi className="num font-semibold">{invalid ? "—" : money(total / 100)}</bdi>
        </div>
        {billed && remaining !== undefined && !needsReview && <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-semibold">{t("purchase.afterCredit")}
          <bdi className="num text-xl font-bold">{invalid ? "—" : money((due - applied) / 100)}</bdi>
        </div>}
      </div>
    </DocumentBar>
  </>;
}
