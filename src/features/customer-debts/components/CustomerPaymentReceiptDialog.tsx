import { useMutation } from "@tanstack/react-query";
import { api } from "@/services/api";
import { Printer, X } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { Customer, CustomerDebt } from "@/types";

export function CustomerPaymentReceiptDialog({ receipt, onClose }: {
  receipt: { customer: Customer; movement: CustomerDebt; copy?: boolean } | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const title = t(receipt?.movement.source === "opening" ? "ledger.opening" :
    receipt?.movement.source === "collection_reversal" ? "ledger.reversal" : "debts.paymentReceipt");
  const print = useMutation({
    mutationFn: async () => {
      if (receipt?.copy && !(await api.customerDebts.reprint(receipt.customer.id, receipt.movement.id)).ok) throw new Error("print");
    },
    onSuccess: () => window.print(),
  });
  return (
    <Dialog open={Boolean(receipt)} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{t("debts.paymentReceiptDescription")}</DialogDescription>
        </DialogHeader>
        {receipt && (
          <div data-receipt={store?.settings?.receipt.paperWidth ?? "80mm"} className="mx-auto max-w-full bg-white p-3 text-sm text-black [overflow-wrap:anywhere]">
            <div className="space-y-0.5 text-center">
              <div className="text-base font-bold">{receipt.movement.branchName ?? store?.name}</div>
              <div className="font-bold">{title}</div>
              {receipt.copy && <div className="font-bold">{t("receipt.copy")}</div>}
            </div>
            <div className="my-3 border-t border-dashed border-black" />
            <ReceiptRow label={t("receipt.number")} value={receipt.movement.referenceNumber ?? "-"} />
            <ReceiptRow label={t("receipt.date")} value={formatDateTime(receipt.movement.createdAt, locale, store?.settings?.localization.timezone)} />
            <ReceiptRow label={t("debts.customers")} value={receipt.movement.customerName ?? receipt.customer.name} />
            {receipt.movement.operatorName && <ReceiptRow label={t("receipt.cashier")} value={receipt.movement.operatorName} />}
            {receipt.movement.originalReference && <ReceiptRow label={t("ledger.collection")} value={receipt.movement.originalReference} />}
            {receipt.movement.source === "opening" && receipt.movement.effectiveDate && <ReceiptRow label={t("ledger.date")} value={receipt.movement.effectiveDate} />}
            {receipt.movement.method && <ReceiptRow label={t("expenses.method")} value={t(`expenses.method.${receipt.movement.method}`)} />}
            <ReceiptRow label={t("common.amount")} value={money(receipt.movement.amount)} />
            <ReceiptRow label={t("debts.balance")} value={money(receipt.movement.balanceAfter ?? receipt.customer.totalDebt)} />
            {receipt.movement.note && <><div className="my-3 border-t border-dashed border-black" /><div>{receipt.movement.note}</div></>}
          </div>
        )}
        {print.isError && <p role="alert">{t("common.error")}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X className="h-4 w-4" />{t("common.close")}</Button>
          <Button disabled={print.isPending} onClick={() => print.mutate()}><Printer className="h-4 w-4" />{t("receipt.printNow")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-2 gap-2 py-1"><span>{label}</span><strong className="text-end">{value}</strong></div>;
}
