import { forwardRef } from "react";
import { useI18n, formatDateTime, formatMoney } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { catalogName, stockCodes } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { receiptCustomer } from "../utils/receipt";
import { cents } from "../utils/cart";
import type { Order, StoreReceiptSettings } from "@/types";

interface ReceiptProps {
  order: Order;
  preview?: StoreReceiptSettings;
  originalReceiptNumber?: string;
  isReprint?: boolean;
}

export const Receipt = forwardRef<HTMLDivElement, ReceiptProps>(function Receipt(
  { order, originalReceiptNumber, isReprint, preview },
  ref,
) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const seller = order.seller ?? store;
  const money = (amount: number) => formatMoney(amount, seller?.currency, locale);
  const original = order.originalReceiptNumber ?? originalReceiptNumber;
  const timezone = order.seller?.timezone ?? store?.settings?.localization.timezone;
  const receiptSettings = preview ?? store?.settings?.receipt;

  const isRefund = !!order.refundOfOrderId;
  const totalAbs = Math.abs(order.total);
  const subtotalAbs = Math.abs(order.subtotal);

  const cash = order.payments.filter(p => p.method === "cash" && p.tenderedAmount != null);
  const tendered = cash.reduce((sum, p) => sum + cents(p.tenderedAmount ?? 0), 0);
  const change = cash.reduce((sum, p) => sum + cents(p.changeAmount ?? 0), 0);

  return (
    <div
      ref={ref}
      data-print-notice={t("receipt.printFromApp")}
      data-receipt={receiptSettings?.paperWidth === "58mm" ? "58mm" : "80mm"}
      className="receipt mx-auto max-w-full bg-white p-3 text-[13px] leading-snug text-black [overflow-wrap:anywhere]"
    >
      <div className="text-center space-y-0.5">
        {receiptSettings?.includeLogo && seller?.logoUrl && (
          <img src={seller.logoUrl} alt="" className="mx-auto mb-1 h-12 max-w-32 object-contain" />
        )}
        <div className="font-bold text-base">{seller ? catalogName(seller, locale) : t("app.name")}</div>
        {receiptSettings?.includeAddress && seller?.address && <div className="text-[11px]">{seller.address}</div>}
        {receiptSettings?.includePhone && seller?.phone && <div className="text-[11px] num">{seller.phone}</div>}
        {receiptSettings?.includeTaxNumber && seller?.taxNumber && <div className="text-[11px] num">{seller.taxNumber}</div>}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center font-bold text-sm">
        {isRefund ? t("receipt.refundTitle") : t("receipt.title")}
        {isReprint && <div className="mt-1 border border-black text-xs">{t("receipt.copy")}</div>}
        {order.status === "voided" && <div>{t("orders.status.voided")}</div>}
      </div>

      <div className="mt-2 grid grid-cols-[2fr_3fr] gap-1 text-[12px]">
        <div className="text-start">{t("receipt.number")}</div>
        <div className="text-end num">{order.receiptNumber}</div>
        <div className="text-start">{t("receipt.date")}</div>
        <div className="text-end num">{formatDateTime(order.createdAt, locale, timezone)}</div>
        {receiptSettings?.includeCashier && order.cashierName && (
          <>
            <div className="text-start">{t("receipt.cashier")}</div>
            <div className="text-end">{order.cashierName}</div>
          </>
        )}
        {order.customerLabel && <>
          <div>{t("orders.refundDialog.creditCustomer")}</div>
          <div className="text-end"><bdi>{receiptCustomer(order.customerLabel)}</bdi></div>
        </>}
        {original && (
          <>
            <div className="text-start">{t("receipt.refundReference")}</div>
            <div className="text-end num">{original}</div>
          </>
        )}
        {order.replacementReceiptNumber && <>
          <div>{t("orders.return.replacementReceipt")}</div>
          <bdi className="text-end">{order.replacementReceiptNumber}</bdi>
        </>}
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
                <div>{catalogName(it, locale)}</div>
                {(it.sku || it.barcode) && <bdi className="block text-[11px] [overflow-wrap:anywhere]">{stockCodes(it)}</bdi>}
                {it.modifiers.length > 0 && (
                  <div className="text-[10px] opacity-80">
                    {it.modifiers.map(m => catalogName(m, locale) + (m.priceDelta ? " " + money(m.priceDelta) : "")).join(" • ")}
                  </div>
                )}
                <div className="text-[11px] num">
                  <bdi>{money(it.unitPrice)}</bdi>{it.unit && it.unit !== "piece" && <> / {t(`products.unit.${it.unit}`)}</>}
                </div>
                {!!it.discountShare && <div className="text-[11px]">{t("receipt.discount")} <bdi>{money(it.discountShare)}</bdi></div>}
              </td>
              <td className="text-end py-0.5 num">{formatQuantity(Math.abs(it.quantity), it.unit, locale)}</td>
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
        {order.payments.map(p => (
          <Row
            key={p.id}
            label={t(`receipt.method.${p.method}`) + (p.terminalReference ? " · " + p.terminalReference : "")}
            value={(p.amount < 0 ? "- " : "") + money(Math.abs(p.amount))}
          />
        ))}
        {cash.length > 0 && <Row label={t("receipt.paid")} value={money(tendered / 100)} />}
        {change > 0 && <Row label={t("receipt.change")} value={money(change / 100)} />}
        {isRefund && order.total === 0 && <p>{t("orders.qtyOnly")}</p>}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center text-[11px]">
        {(order.seller ? order.seller.footer : receiptSettings?.footerNote) || t("receipt.thankYou")}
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
