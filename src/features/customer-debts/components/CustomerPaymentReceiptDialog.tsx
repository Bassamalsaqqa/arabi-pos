import { ReceiptPreview } from "@/components/ReceiptPreview";
import { useReceiptPrint } from "@/hooks/useReceiptPrint";
import { api } from "@/services/api";
import { useCurrency, useStore } from "@/app/StoreProvider";
import { formatDateTime, formatMoney, useI18n } from "@/i18n/I18nProvider";
import type { Customer, CustomerDebt } from "@/types";

export function CustomerPaymentReceiptDialog({ receipt, onClose }: {
  receipt: { customer: Customer; movement: CustomerDebt; copy?: boolean };
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const currency = useCurrency();
  const money = (value: number) => formatMoney(value, receipt.movement.currency ?? currency, locale);
  const title = t(receipt.movement.source === "opening" ? "ledger.opening" :
    receipt.movement.source === "collection_reversal" ? "ledger.reversal" : "debts.paymentReceipt");
  const printer = useReceiptPrint(receipt.copy);
  const record = async () => (await api.customerDebts.reprint(receipt.customer.id, receipt.movement.id)).ok;
  return (
    <ReceiptPreview title={title} onClose={onClose} printer={printer} recordCopy={record}>
      <div ref={printer.ref} data-print-notice={t("receipt.printFromApp")} data-receipt={store?.settings?.receipt.paperWidth ?? "80mm"} className="mx-auto max-w-full bg-white p-3 text-sm text-black [overflow-wrap:anywhere]">
        <div className="space-y-0.5 text-center">
          <div className="text-base font-bold">{receipt.movement.branchName ?? store?.name}</div>
          <div className="font-bold">{title}</div>
          {printer.duplicate && <div className="font-bold">{t("receipt.copy")}</div>}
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
    </ReceiptPreview>
  );
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-2 gap-2 py-1"><span>{label}</span><strong className="text-end">{value}</strong></div>;
}
