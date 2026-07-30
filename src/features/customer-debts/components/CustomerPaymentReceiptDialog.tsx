import { Printer, X } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { Customer, CustomerDebt } from "@/types";

export function CustomerPaymentReceiptDialog({ receipt, onClose }: {
  receipt: { customer: Customer; movement: CustomerDebt } | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  return (
    <Dialog open={Boolean(receipt)} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("debts.paymentReceipt")}</DialogTitle>
          <DialogDescription className="sr-only">{t("debts.paymentReceiptDescription")}</DialogDescription>
        </DialogHeader>
        {receipt && (
          <div data-receipt dir={locale === "ar" ? "rtl" : "ltr"} className="mx-auto w-[320px] bg-white p-4 font-mono text-[13px] leading-snug text-black">
            <div className="space-y-0.5 text-center">
              <div className="text-base font-bold">{store?.name}</div>
              <div className="font-bold">{t("debts.paymentReceipt")}</div>
            </div>
            <div className="my-3 border-t border-dashed border-black" />
            <ReceiptRow label={t("receipt.number")} value={receipt.movement.referenceNumber ?? "-"} />
            <ReceiptRow label={t("receipt.date")} value={formatDateTime(receipt.movement.createdAt, locale)} />
            <ReceiptRow label={t("debts.customers")} value={receipt.customer.name} />
            <ReceiptRow label={t("common.amount")} value={money(receipt.movement.amount)} />
            <ReceiptRow label={t("debts.balance")} value={money(receipt.movement.balanceAfter ?? receipt.customer.totalDebt)} />
            {receipt.movement.note && <><div className="my-3 border-t border-dashed border-black" /><div>{receipt.movement.note}</div></>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}><X className="h-4 w-4" />{t("common.close")}</Button>
          <Button onClick={() => window.print()}><Printer className="h-4 w-4" />{t("receipt.printNow")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-2 gap-2 py-1"><span>{label}</span><strong className="text-end">{value}</strong></div>;
}
