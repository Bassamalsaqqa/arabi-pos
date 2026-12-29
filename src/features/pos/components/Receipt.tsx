import { forwardRef, type ReactNode } from "react";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { PracticeStamp } from "@/components/PracticeStamp";
import { useI18n, formatMoney } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { cn } from "@/lib/utils";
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
  titleInDialog?: boolean;
}

export const Receipt = forwardRef<HTMLDivElement, ReceiptProps>(function Receipt(
  { order, originalReceiptNumber, isReprint, preview, titleInDialog },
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
  const showSubtotal = !isRefund || subtotalAbs !== totalAbs || order.discount > 0;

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
        <PracticeStamp />
        {receiptSettings?.includeLogo && seller?.logoUrl && (
          <img src={seller.logoUrl} alt="" className="mx-auto mb-1 h-12 max-w-32 object-contain" />
        )}
        <div className="font-bold text-base"><bdi>{seller ? catalogName(seller, locale) : t("app.name")}</bdi></div>
        {receiptSettings?.includeAddress && seller?.address && <div className="text-[11px]"><bdi>{seller.address}</bdi></div>}
        {receiptSettings?.includePhone && seller?.phone && <div className="text-[11px] num"><bdi dir="ltr">{seller.phone}</bdi></div>}
        {receiptSettings?.includeTaxNumber && seller?.taxNumber && <div className="text-[11px] num"><bdi>{seller.taxNumber}</bdi></div>}
      </div>

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center font-bold text-sm">
        <div className={titleInDialog ? "hidden print:block" : undefined}>
          {isRefund ? t("receipt.refundTitle") : t("receipt.title")}
        </div>
        {isReprint && <div className="mt-1 border border-black text-xs">{t("receipt.copy")}</div>}
        {order.status === "voided" && <div>{t("orders.status.voided")}</div>}
      </div>

      <dl className="mt-2 space-y-1 text-sm">
        <Row label={t("receipt.number")} value={order.receiptNumber} />
        <Row label={t("receipt.date")} value={<ReceiptDateTime iso={order.createdAt} timeZone={timezone} />} />
        {receiptSettings?.includeCashier && order.cashierName && (
          <Row label={t("receipt.cashier")} value={order.cashierName} />
        )}
        {order.customerLabel && (
          <Row label={t("orders.refundDialog.creditCustomer")} value={receiptCustomer(order.customerLabel)} />
        )}
        {original && <Row label={t("receipt.refundReference")} value={original} />}
        {order.replacementReceiptNumber && (
          <Row label={t("orders.return.replacementReceipt")} value={order.replacementReceiptNumber} />
        )}
      </dl>

      <div className="border-t border-dashed border-black my-2" />

      <table className="w-full text-[12px]">
        <thead>
          <tr>
            <th scope="col" className="text-start font-semibold pb-1">{t("receipt.items")}</th>
            <th scope="col" className="text-end font-semibold pb-1 w-10">{t("receipt.qty")}</th>
            <th scope="col" className="text-end font-semibold pb-1 w-16">{t(isRefund ? "receipt.netRefund" : "receipt.lineTotal")}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((it) => (
            <tr key={it.id} className="align-top">
              <td className="text-start py-0.5">
                <div><bdi>{catalogName(it, locale)}</bdi></div>
                {(it.sku || it.barcode) && <div className="text-[11px] [overflow-wrap:anywhere]">
                  <bdi className="print:block">{stockCodes(it)}</bdi>
                </div>}
                {it.modifiers.length > 0 && (
                  <div className="text-[11px]">
                    {it.modifiers.map((m, index) => (
                      <span key={index}>
                        {index > 0 && " • "}<bdi>{catalogName(m, locale)}</bdi>
                        {!isRefund && !!m.priceDelta && <> <bdi>{money(m.priceDelta)}</bdi></>}
                      </span>
                    ))}
                  </div>
                )}
                {/* Refund lines carry the sale's prices, but only lineTotal is the posted refund. */}
                {!isRefund && <div className="text-[11px] num">
                  <bdi>{money(it.unitPrice)}</bdi>{it.unit && it.unit !== "piece" && <> / {t(`products.unit.${it.unit}`)}</>}
                </div>}
                {!!it.discountShare && <div className="text-[11px]">{t("receipt.discount")} <bdi>{money(it.discountShare)}</bdi></div>}
              </td>
              <td className="text-end py-0.5 num">
                <bdi>
                  {formatQuantity(Math.abs(it.quantity), it.unit, locale)}
                  {isRefund && it.unit === "box" && <> {t("products.unit.box")}</>}
                </bdi>
              </td>
              <td className="text-end py-0.5 num"><bdi>{money(Math.abs(it.lineTotal))}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>

      {showSubtotal && <div className="border-t border-dashed border-black my-2" />}

      <dl className="mt-2 space-y-1 text-[13px]">
        {showSubtotal && <Row label={t("receipt.subtotal")} value={money(subtotalAbs)} />}
        {order.discount > 0 && <Row label={t("receipt.discount")} value={money(-order.discount)} />}
        <Row
          label={t(isRefund ? "orders.refundDialog.refundTotal" : "receipt.total")}
          value={money(isRefund && totalAbs ? -totalAbs : totalAbs)}
          total
        />
      </dl>

      <div className="border-t border-dashed border-black my-2" />

      <dl className="space-y-1 text-[13px]">
        {order.payments.map(p => (
          <Row
            key={p.id}
            label={<>{t(`receipt.method.${p.method}`)}{p.terminalReference && <> · <bdi>{p.terminalReference}</bdi></>}</>}
            value={money(p.amount || 0)}
          />
        ))}
        {cash.length > 0 && <Row label={t("receipt.paid")} value={money(tendered / 100)} />}
        {change > 0 && <Row label={t("receipt.change")} value={money(change / 100)} />}
      </dl>
      {isRefund && order.total === 0 && <p>{t("orders.qtyOnly")}</p>}

      <div className="border-t border-dashed border-black my-2" />

      <div className="text-center text-[11px]">
        <bdi>{(order.seller ? order.seller.footer : receiptSettings?.footerNote) || t("receipt.thankYou")}</bdi>
      </div>
    </div>
  );
});

function Row({ label, value, total }: { label: ReactNode; value: ReactNode; total?: boolean }) {
  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2 print:break-inside-avoid", total && "border-t border-black pt-1 text-sm font-bold")}>
      <dt className="min-w-0 max-w-full">{label}</dt>
      <dd className="num ms-auto min-w-0 max-w-full text-end">{typeof value === "string" ? <bdi>{value}</bdi> : value}</dd>
    </div>
  );
}
