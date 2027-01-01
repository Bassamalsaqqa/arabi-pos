import { useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { authTokens } from "@/services/authTokens";
import type { Pending } from "@/services/pendingDocument";
import { documentOwner, documentScope } from "@/services/preferences";
import type { PurchaseReceiptInput } from "@/types";
import { receiptAmounts } from "@/utils/purchases";
import type { PurchaseEdit } from "./purchase";
import { usePurchaseSave } from "./usePurchaseSave";

export function PurchaseUnavailable({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n();
  return <>
    <Button variant="ghost" onClick={onCancel}>{t("purchase.back")}</Button>
    <p role="alert" className="text-destructive">{t("ledger.entryUnavailable")}</p>
  </>;
}

function merchantLogin() {
  try { return authTokens.get("merchant"); } catch { return null; }
}

export function InterruptedDelivery({ order, saved, onSaved, onCancel, onReview }: PurchaseEdit & {
  saved: Pending<PurchaseReceiptInput>; onReview: () => void;
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const { body, key } = saved;
  const [current] = useState(() => {
    const scope = documentScope();
    const login = merchantLogin();
    return () => order.storeId === documentOwner()?.storeId && scope === documentScope() && !!login && login === merchantLogin();
  });
  // Even if the reservation changes in another tab, this screen can only send
  // the original request. The posting service verifies the reply before release.
  const save = usePurchaseSave(order.id, body, saved, api.purchaseOrders.pendingReceipt,
    () => api.purchaseOrders.receive(order.id, body, key, current),
    updated => { if (current()) onSaved(updated); });
  if (save.unavailable || !current()) return <PurchaseUnavailable onCancel={onCancel} />;
  const total = body.billTotal ?? receiptAmounts(body.items, body.discountAmount ?? 0)?.total;

  return <div className="max-w-prose space-y-4 [overflow-wrap:anywhere]">
    <Button variant="ghost" onClick={onCancel} disabled={save.isPending}>{t("purchase.back")}</Button>
    <PageHeader title={ar ? "الاستلام الأصلي" : "Original delivery"} subtitle={<bdi>{order.orderNumber}</bdi>} />
    <div className="space-y-2 rounded-2xl bg-card p-4">
      {body.supplierInvoiceNumber && <p>{t("purchase.invoice")} <bdi className="font-semibold">{body.supplierInvoiceNumber}</bdi></p>}
      {body.note && <p dir="auto">{body.note}</p>}
      <p>{t("purchase.net")} <bdi className="num text-xl font-bold">{total === undefined ? "—" : money(total)}</bdi></p>
    </div>
    {!save.retryOnly ? <>
      <p role="status">{ar ? "لم يُسجَّل الاستلام الأصلي. راجع الطلب بعد التعديل قبل استلام البضاعة."
        : "The original delivery wasn’t recorded. Review the updated order before receiving stock."}</p>
      <Button size="lg" onClick={onReview}>{ar ? "مراجعة الطلب المعدّل" : "Review updated order"}</Button>
    </> : <>
      <p>{ar ? "تغيّرت أصناف المسودة. أعد إرسال الاستلام الأصلي لمعرفة إن كان قد سُجّل. لن يُطبَّق على الأصناف الجديدة."
        : "The items in this draft changed. Retry the original delivery to check whether it was recorded. This won’t apply it to the new items."}</p>
      {save.error && <p role="alert" className="text-destructive">{t("ledger.retry")}</p>}
      <Button size="lg" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? t("common.loading") : ar ? "إعادة إرسال الاستلام الأصلي" : "Retry original delivery"}
      </Button>
    </>}
  </div>;
}
