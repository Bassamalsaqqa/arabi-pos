import { forwardRef } from "react";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { useMoney } from "@/hooks/useMoney";
import type { Order } from "@/types";

interface ReceiptProps {
  order: Order;
  originalReceiptNumber?: string;
}

/**
 * Printable, thermal-style receipt (~80mm). Uses semantic tokens for on-screen preview;
 * print mode forces black-on-white via global @media print rules.
 */
export const Receipt = forwardRef<HTMLDivElement, ReceiptProps>(function Receipt(
  { order, originalReceiptNumber },
  ref,
) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const receiptSettings = store?.settings?.receipt;

  const isRefund = !!order.refundOfOrderId;
  const totalAbs = Math.abs(order.total);
  const subtotalAbs = Math.abs(order.subtotal);

  const cashPay = order.payments.find((p) => p.method === "cash");

  return (
    <div
      ref={ref}
      data-receipt
      dir={locale === "ar" ? "rtl" : "ltr"}
      className={`receipt mx-auto bg-white text-black p-4 text-[13px] leading-snug font-mono ${receiptSettings?.paperWidth === "58mm" ? "w-[232px]" : "w-[320px]"}`}
    >
      <div className="text-center space-y-0.5">
        {receiptSettings?.includeLogo && store?.logoUrl && (
          <img src={store.logoUrl} alt="" className="mx-auto mb-1 h-12 max-w-32 object-contain" />
        )}
        <div className="font-bold text-base">{store?.name ?? t("app.name")}</div>
        {receiptSettings?.includeAddress && store?.address && <div className="text-[11px]">{store.address}</div>}
        {receiptSettings?.includePhone && store?.phone && <div className="text-[11px] num">{store.phone}</div>}
        {receiptSettings?.includeTaxNumber && store?.taxNumber && <div className="text-[11px] num">{store.taxNumber}</div>}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center font-bold text-sm">
        {isRefund ? t("receipt.refundTitle") : t("receipt.title")}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1 text-[12px]">
        <div className="text-start">{t("receipt.number")}</div>
        <div className="text-end num">{order.receiptNumber}</div>
        <div className="text-start">{t("receipt.date")}</div>
        <div className="text-end num">{formatDateTime(order.createdAt, locale)}</div>
        {receiptSettings?.includeCashier && order.cashierName && (
          <>
            <div className="text-start">{t("receipt.cashier")}</div>
            <div className="text-end">{order.cashierName}</div>
          </>
        )}
        {originalReceiptNumber && (
          <>
            <div className="text-start">{t("receipt.refundReference")}</div>
            <div className="text-end num">{originalReceiptNumber}</div>
          </>
        )}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <table className="w-full text-[12px]">
        <thead>
          <tr>
            <th className="text-start font-semibold pb-1">{t("receipt.items")}</th>
            <th className="text-end font-semibold pb-1 w-10">{t("receipt.qty")}</th>
            <th className="text-end font-semibold pb-1 w-16">{t("receipt.lineTotal")}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((it) => (
            <tr key={it.id} className="align-top">
              <td className="text-start py-0.5">
                <div>{it.name}</div>
                {it.modifiers.length > 0 && (
                  <div className="text-[10px] opacity-80">
                    {it.modifiers.map((m) => m.name).join(" • ")}
                  </div>
                )}
                <div className="text-[10px] opacity-80 num">{money(it.unitPrice)}</div>
              </td>
              <td className="text-end py-0.5 num">{Math.abs(it.quantity)}</td>
              <td className="text-end py-0.5 num">{money(Math.abs(it.lineTotal))}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="border-t border-dashed border-black my-2" />

      <div className="space-y-1 text-[12px]">
        <Row label={t("receipt.subtotal")} value={money(subtotalAbs)} />
        {order.discount > 0 && <Row label={t("receipt.discount")} value={`- ${money(order.discount)}`} />}
        <div className="flex justify-between font-bold text-sm pt-1 border-t border-black">
          <span>{t("receipt.total")}</span>
          <span className="num">{isRefund ? `- ${money(totalAbs)}` : money(totalAbs)}</span>
        </div>
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="space-y-1 text-[12px]">
        {order.payments.map((p, i) => (
          <Row
            key={i}
            label={t(`receipt.method.${p.method}` as "receipt.method.cash")}
            value={(p.amount < 0 ? "- " : "") + money(Math.abs(p.amount))}
          />
        ))}
        {cashPay?.tenderedAmount != null && (
          <Row label={t("receipt.paid")} value={money(cashPay.tenderedAmount)} />
        )}
        {cashPay?.changeAmount != null && cashPay.changeAmount > 0 && (
          <Row label={t("receipt.change")} value={money(cashPay.changeAmount)} />
        )}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center text-[11px]">
        {store?.settings?.receipt?.footerNote || t("receipt.thankYou")}
      </div>
    </div>
  );
});

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="num">{value}</span>
    </div>
  );
}
