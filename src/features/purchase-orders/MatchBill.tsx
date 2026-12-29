import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DocumentBar } from "@/components/DocumentBar";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { PurchaseReceipt } from "@/types";
import { purchaseError, type PurchaseEdit } from "./purchase";

export function MatchBill({ order, receipt, onCancel, onSaved }: PurchaseEdit & { receipt: PurchaseReceipt }) {
  const { t } = useI18n();
  const money = useMoney();
  const [billId, choose] = useState<string>();
  const [reference, setReference] = useState(receipt.supplierInvoiceNumber ?? "");
  const [dueDate, setDueDate] = useState("");
  const invoices = useQuery({
    queryKey: ["bills", "supplier", order.supplierId],
    queryFn: () => api.supplierBills.listBillsBySupplier(order.supplierId), staleTime: 0,
  });
  const matching = invoices.data?.filter(b => !b.purchaseReceiptId && b.invoiceNumber && b.totalAmount === receipt.netAmount &&
    (!receipt.supplierInvoiceNumber || b.invoiceNumber === receipt.supplierInvoiceNumber));
  const bill = matching?.find(b => billId === undefined ? b.invoiceNumber === receipt.supplierInvoiceNumber : b.id === billId);
  const invoiceNumber = bill?.invoiceNumber || reference.trim();
  const duplicate = !bill && !!invoiceNumber && invoices.data?.some(b => b.invoiceNumber === invoiceNumber);
  const save = useDocumentSave(() => api.purchaseOrders.bill(order.id, receipt.id, {
      expectedRevision: order.revision, invoiceNumber, amount: receipt.netAmount, billId: bill?.id, billDueDate: bill ? undefined : dueDate || undefined,
    }), onSaved);
  return <>
    <PageHeader divider={false} title={t("purchase.linkBill")} subtitle={<><bdi>{order.supplierName}</bdi> · <bdi>{order.orderNumber}</bdi></>} />
    <fieldset disabled={save.locked} className="grid min-w-0 max-w-3xl grid-cols-1 gap-4 rounded-2xl bg-card p-4 text-sm font-medium [overflow-wrap:anywhere] sm:grid-cols-2">
      {!invoices.isSuccess ? <QueryState query={invoices} /> : <>
        {!!matching?.length && <label className="col-span-full grid min-w-0 gap-1.5">{t("purchase.linkExisting")}
          <NativeSelect value={bill?.id || ""} onChange={e => choose(e.target.value)}>
            <option value="">{t("bills.add")}</option>
            {matching.map(b => <option key={b.id} value={b.id}>{b.invoiceNumber} · {money(b.totalAmount)}</option>)}
          </NativeSelect>
        </label>}
        {bill ? <div className="col-span-full grid gap-2.5 rounded-xl bg-muted/45 p-3.5 text-base tabular-nums">
          <bdi className="font-bold">{bill.invoiceNumber}</bdi>
          <div className="flex flex-wrap justify-between gap-2">{t("bills.paid")}<bdi className="font-semibold">{money(bill.paidAmount)}</bdi></div>
          <div className="flex flex-wrap justify-between gap-2">{t("bills.remaining")}<bdi className="font-bold">{money(bill.remainingAmount)}</bdi></div>
        </div> : <>
          <label className="grid min-w-0 gap-1.5">{t("purchase.invoice")}<Input dir="auto" maxLength={120} required value={reference} readOnly={!!receipt.supplierInvoiceNumber} onChange={e => setReference(e.target.value)} /></label>
          <label className="grid min-w-0 gap-1.5">{t("bills.dueDate")}<Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} /></label>
        </>}
      </>}
    </fieldset>
    <DocumentBar label={t(bill ? "purchase.linkExisting" : "purchase.recordBill")} busy={save.isPending}
      disabled={!save.retryOnly && (!invoiceNumber || !!duplicate || !invoices.isSuccess || invoices.isFetching)} onConfirm={() => save.mutate()} onCancel={onCancel}
      error={save.error ? t(purchaseError(save.error)) : duplicate ? t("ledger.duplicate") : undefined}>
      <span>{t("purchase.net")}</span><bdi className="num text-xl font-bold">{money(receipt.netAmount)}</bdi>
    </DocumentBar>
  </>;
}
