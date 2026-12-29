import type { ReactNode } from "react";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { PracticeStamp } from "@/components/PracticeStamp";
import { ReceiptPreview } from "@/components/ReceiptPreview";
import { useReceiptPrint } from "@/hooks/useReceiptPrint";
import { api } from "@/services/api";
import { useCurrency, useStore } from "@/app/StoreProvider";
import { formatMoney, useI18n } from "@/i18n/I18nProvider";
import { catalogName } from "@/utils/catalog";
import type { Customer, CustomerDebt } from "@/types";

export function CustomerPaymentReceiptDialog({ receipt, onClose }: {
  receipt: { customer: Customer; movement: CustomerDebt; copy?: boolean };
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const currency = useCurrency();
  const { movement, customer } = receipt;
  const money = (value: number) => formatMoney(value, movement.currency ?? currency, locale);
  const title = t(movement.source === "opening" ? "ledger.opening" :
    movement.source === "collection_correction" ? "collection.correction" :
    movement.source === "collection_reversal" ? "ledger.reversal" : "debts.paymentReceipt");
  // Never pair an older captured name with today's Arabic translation.
  const recorded = [movement.branchName, movement.branchNameAr].find(name => name?.trim());
  const branch = recorded
    ? catalogName({ name: recorded, nameAr: movement.branchNameAr ?? undefined }, locale)
    : store && catalogName(store, locale);
  const timeZone = movement.branchTimezone ?? store?.settings?.localization.timezone;
  const printer = useReceiptPrint(receipt.copy);
  const record = async () => (await api.customerDebts.reprint(customer.id, movement.id)).ok;
  return (
    <ReceiptPreview title={title} onClose={onClose} printer={printer} recordCopy={record}>
      <div ref={printer.ref} data-print-notice={t("receipt.printFromApp")} data-receipt={store?.settings?.receipt.paperWidth ?? "80mm"}
        className="mx-auto max-w-full bg-white p-3 text-sm text-black [overflow-wrap:anywhere]">
        <div className="space-y-0.5 text-center">
          <PracticeStamp />
          <div className="text-base font-bold"><bdi>{branch}</bdi></div>
          <div className="hidden font-bold print:block">{title}</div>
          {movement.source === "collection_correction" && <div className="font-bold">{t("collection.noFunds")}</div>}
          {printer.duplicate && <div className="border border-black font-bold">{t("receipt.copy")}</div>}
        </div>
        <div className="my-3 border-t border-dashed border-black" />
        <dl>
          <ReceiptRow label={t("receipt.number")} value={movement.referenceNumber ?? "-"} />
          <ReceiptRow label={t("receipt.date")} value={<ReceiptDateTime iso={movement.createdAt} timeZone={timeZone} />} />
          <ReceiptRow label={t("orders.refundDialog.creditCustomer")} value={movement.customerName ?? customer.name} />
          {movement.operatorName && <ReceiptRow label={t("receipt.cashier")} value={movement.operatorName} />}
          {movement.originalReference && <ReceiptRow label={t("ledger.collection")} value={movement.originalReference} />}
          {movement.source === "opening" && movement.effectiveDate && <ReceiptRow label={t("ledger.date")} value={movement.effectiveDate} />}
          {movement.method && <ReceiptRow label={t("expenses.method")} value={t(`expenses.method.${movement.method}`)} />}
          <ReceiptRow label={t("common.amount")} value={money(movement.amount)} />
          <ReceiptRow label={t("debts.balance")} value={money(movement.balanceAfter ?? customer.totalDebt)} />
        </dl>
        {movement.note && <><div className="my-3 border-t border-dashed border-black" /><div><bdi>{movement.note}</bdi></div></>}
      </div>
    </ReceiptPreview>
  );
}

function ReceiptRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 py-1 print:break-inside-avoid">
      <dt>{label}</dt>
      <dd className="num ms-auto min-w-0 max-w-full text-end font-bold">{typeof value === "string" ? <bdi>{value}</bdi> : value}</dd>
    </div>
  );
}
