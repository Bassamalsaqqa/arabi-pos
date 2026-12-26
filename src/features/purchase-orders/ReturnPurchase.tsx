import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import { DocumentBar } from "@/components/DocumentBar";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { billBalanceChanged, useBillBalance } from "@/features/supplier-bills/useBillBalance";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { PurchaseReceipt } from "@/types";
import { stockCodes, stockLabel } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { minor, returnCents } from "@/utils/purchases";
import { countOf, productName, purchaseError, type PurchaseEdit } from "./purchase";

export function ReturnPurchase({ order, receipt, onCancel, onSaved }: PurchaseEdit & { receipt: PurchaseReceipt }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const byId = new Map(order.items.map(item => [item.id, item]));
  const rows = receipt.items.filter(item => (item.returnableQuantity ?? 0) > 0).map(source => {
    const item = byId.get(source.itemId)!;
    const draft = drafts[source.id] ?? "";
    const quantity = countOf(draft, item.unit);
    const cents = quantity === 0 ? 0 : quantity != null ? returnCents(source, quantity) : null;
    return { source, item, draft, quantity, cents };
  });
  const items = rows.flatMap(({ item, source, quantity }) => quantity ? [{ itemId: item.id, receiptItemId: source.id, quantity }] : []);
  const total = rows.reduce((n, row) => n + (row.cents ?? 0), 0);
  const invalid = rows.some(row => row.cents == null);
  const { balance, current } = useBillBalance({ id: receipt.bill?.id ?? "", supplierId: order.supplierId }, !!receipt.bill);
  const [reviewed, setReviewed] = useState<{ due: number; total: number }>();
  const [submittedBalance, setSubmittedBalance] = useState<number>();
  const save = useDocumentSave(() => api.purchaseOrders.createReturn(order.id, {
    items, reason: reason.trim(), expectedAmount: total / 100, expectedRevision: order.revision,
    expectedRemainingAmount: current?.remainingAmount,
  }), onSaved);
  // A reconnect may fetch the balance *after* this return. Keep the original split beside its exact retry.
  const remaining = save.locked ? submittedBalance : current?.remainingAmount;
  const due = minor(remaining ?? 0);
  const applied = Math.min(total, due);
  const changed = !!receipt.bill && !save.locked && (billBalanceChanged(save.error)
    || (remaining !== undefined && remaining !== receipt.bill.remainingAmount));
  const checked = reviewed?.due === due && reviewed.total === total;
  const needsReview = !save.locked && current?.needsReview;
  const blocked = !!receipt.bill && (!current || needsReview || (changed && !checked));
  const warning = save.error && !billBalanceChanged(save.error) ? t(purchaseError(save.error))
    : changed && !checked && current && !needsReview ? t("purchase.reviewCredit") : undefined;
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
      <ul className="surface-panel divide-y">{rows.map(({ source, item, draft, cents }) => {
        const name = productName(item, locale);
        return <li key={source.id} className="grid min-w-0 items-center gap-2 p-3 sm:grid-cols-[1fr_10rem_9rem] sm:gap-4 sm:p-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <bdi className="block font-semibold">{name}</bdi>
            <bdi className="block text-sm text-muted-foreground">{stockCodes(item)}</bdi>
            <p className="text-sm text-muted-foreground">{t("purchase.returnable")} <bdi>{formatQuantity(source.returnableQuantity!, item.unit, locale)}</bdi> · {t(`products.unit.${item.unit}`)}</p>
          </div>
          <label className="text-sm">{t("purchase.returnQty")}<AmountInput quantity value={draft} placeholder="0" aria-invalid={cents == null}
            aria-label={t("purchase.returnQty") + " " + stockLabel(name, item)} onValueChange={value => setDrafts({ ...drafts, [source.id]: value })} /></label>
          {cents == null ? <p role="alert" className="text-sm text-destructive">{t("purchase.invalid")}</p>
            : <bdi className="num text-end font-semibold">{money(cents / 100)}</bdi>}
        </li>;
      })}</ul>
      <label className="grid gap-1 text-sm font-medium">{t("purchase.returnReason")}
        <Input value={reason} required maxLength={300} onChange={e => setReason(e.target.value)} />
      </label>
      {!receipt.bill && <p className="rounded-lg bg-muted p-3 text-sm">{t("purchase.stockOnly")}</p>}
      {receipt.bill && remaining === undefined && <QueryState query={balance} />}
      {needsReview && <p role="alert">{t("purchase.review")}</p>}
      {receipt.bill && remaining !== undefined && !needsReview && <>
        <dl className="space-y-2 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt>{t("purchase.creditApplied")}</dt><dd><bdi className="num">{invalid ? "—" : money(applied / 100)}</bdi></dd>
          </div>
          {!invalid && total > applied && <div className="flex flex-wrap justify-between gap-2">
            <dt>{t("purchase.excess")}</dt><dd><bdi>{money((total - applied) / 100)}</bdi></dd>
          </div>}
        </dl>
        <p className="text-sm text-muted-foreground">{t("supplier.applyNote")}</p>
        {changed && <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <Checkbox className="size-5" checked={checked} disabled={invalid || !items.length}
            onCheckedChange={value => setReviewed(value === true ? { due, total } : undefined)} />
          {t("purchase.checkedCredit")}
        </label>}
      </>}
    </fieldset>
    <DocumentBar label={t(save.retryOnly ? "common.retry" : "purchase.returning")} onConfirm={submit}
      disabled={!save.retryOnly && (invalid || !items.length || !reason.trim() || blocked)}
      busy={save.isPending} onCancel={onCancel} error={warning}>
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center justify-between gap-1 text-sm">{t("purchase.credit")}
          <bdi className="num font-semibold">{invalid ? "—" : money(total / 100)}</bdi>
        </div>
        {receipt.bill && remaining !== undefined && !needsReview && <div className="flex flex-wrap items-center justify-between gap-1 text-sm font-semibold">{t("purchase.afterCredit")}
          <bdi className="num text-xl font-bold">{invalid ? "—" : money((due - applied) / 100)}</bdi>
        </div>}
      </div>
    </DocumentBar>
  </>;
}
