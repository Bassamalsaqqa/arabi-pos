import { forwardRef, type ReactNode } from "react";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { PracticeStamp } from "@/components/PracticeStamp";
import { useI18n, formatMoney } from "@/i18n/I18nProvider";
import { refundDestination } from "@/features/orders/refundPresentation";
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

// On narrow paper give each name its own line, then align quantity and amount below it.
const columns = "grid grid-cols-2 items-baseline gap-x-2 [@container(min-width:21rem)]:grid-cols-[minmax(0,1fr)_22%_28%]";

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
  const showChange = !isRefund && !isReprint && !preview && order.status === "completed"
    && cash.length > 0 && cash.every(p => p.changeAmount != null);

  return (
    <div
      ref={ref}
      data-print-notice={t("receipt.printFromApp")}
      data-receipt={receiptSettings?.paperWidth === "58mm" ? "58mm" : "80mm"}
      className={cn("receipt mx-auto max-w-full space-y-3 rounded-xl bg-card p-3 text-base leading-snug text-card-foreground [container-type:inline-size] [overflow-wrap:anywhere] print:space-y-2 print:rounded-none print:bg-white print:text-[12px] print:text-black",
        !preview && "[@media_screen]:!w-full")}
    >
      <header className="space-y-1 text-center print:break-inside-avoid">
        <PracticeStamp />
        {isReprint && <div className="rounded-lg bg-[hsl(var(--arabi-honey))] px-2 py-1 font-bold text-[hsl(var(--arabi-warn))] print:rounded-none print:border-2 print:border-black print:bg-transparent">{t("receipt.copy")}</div>}
        {order.status === "voided" && <div className="rounded-lg bg-[hsl(var(--arabi-rose))] p-1 font-bold text-[hsl(var(--arabi-red))] print:border print:border-black print:bg-transparent">{t("orders.status.voided")}</div>}
        {receiptSettings?.includeLogo && seller?.logoUrl && (
          <img src={seller.logoUrl} alt="" className="mx-auto h-12 max-w-32 object-contain" />
        )}
        <div className="text-lg font-bold print:text-base"><bdi>{seller ? catalogName(seller, locale) : t("app.name")}</bdi></div>
        <div className={cn("font-semibold", titleInDialog && "hidden print:block")}>
          {isRefund ? t("receipt.refundTitle") : t("receipt.title")}
        </div>
      </header>

      {showChange && <div className="rounded-2xl bg-[hsl(var(--arabi-mint))] p-3 text-center font-bold text-[hsl(var(--arabi-green))] print:hidden">
        {t("pos.changeBack")}
        <bdi dir="ltr" className="num block text-4xl leading-tight">{money(change / 100)}</bdi>
      </div>}

      <div className="text-center text-sm empty:hidden print:text-[12px]">
        {receiptSettings?.includeAddress && seller?.address && <div><bdi>{seller.address}</bdi></div>}
        {receiptSettings?.includePhone && seller?.phone && <div className="num"><bdi dir="ltr">{seller.phone}</bdi></div>}
        {receiptSettings?.includeTaxNumber && seller?.taxNumber && <div className="num"><bdi dir="ltr">{seller.taxNumber}</bdi></div>}
      </div>

      <dl className="space-y-1 border-t border-dashed pt-2 text-sm print:border-black print:text-[12px]">
        <Row label={t("receipt.number")} value={order.receiptNumber} />
        <Row label={t("receipt.date")} value={<ReceiptDateTime iso={order.createdAt} timeZone={timezone} />} />
        {receiptSettings?.includeCashier && order.cashierName && (
          <Row label={t("receipt.cashier")} value={<bdi>{order.cashierName}</bdi>} />
        )}
        {order.customerLabel && (
          <Row label={t("orders.refundDialog.creditCustomer")} value={<bdi>{receiptCustomer(order.customerLabel)}</bdi>} />
        )}
        {original && <Row label={t("receipt.refundReference")} value={original} />}
        {order.replacementReceiptNumber && (
          <Row label={t("orders.return.replacementReceipt")} value={order.replacementReceiptNumber} />
        )}
      </dl>

      <table className="block w-full border-y print:border-black">
        <thead className="block text-sm text-muted-foreground print:text-[12px]">
          <tr className={cn(columns, "py-1")}>
            <th scope="col" className="col-span-full text-start [@container(min-width:21rem)]:col-span-1">{t("receipt.items")}</th>
            <th scope="col" className="text-start [@container(min-width:21rem)]:text-end">{t("receipt.qty")}</th>
            <th scope="col" className="text-end">{t(isRefund ? "receipt.netRefund" : "receipt.lineTotal")}</th>
          </tr>
        </thead>
        <tbody className="block divide-y divide-dashed print:divide-black">
          {order.items.map((it) => (
            <tr key={it.id} className={cn(columns, "gap-y-1 py-2 print:py-1")}>
              <td className="col-span-full text-start text-sm text-muted-foreground print:text-[12px] [@container(min-width:21rem)]:col-span-1">
                <div className="text-base font-bold text-foreground print:text-[13px]"><bdi>{catalogName(it, locale)}</bdi></div>
                {(it.sku || it.barcode) && <div><bdi dir="ltr">{stockCodes(it)}</bdi></div>}
                {it.modifiers.map((m, index) => (
                  <div key={index}>
                    <bdi>{catalogName(m, locale)}</bdi>
                    {!isRefund && !!m.priceDelta && <> <bdi dir="ltr">{money(m.priceDelta)}</bdi></>}
                  </div>
                ))}
                {/* Refund lines carry the sale's prices, but only lineTotal is the posted refund. */}
                {!isRefund && <div className="num">
                  <bdi dir="ltr">{money(it.unitPrice)}</bdi>{it.unit && it.unit !== "piece" && <> / {t(`products.unit.${it.unit}`)}</>}
                </div>}
                {!!it.discountShare && <div>{t("receipt.discount")} <bdi dir="ltr">{money(it.discountShare)}</bdi></div>}
              </td>
              <td className="num text-start font-semibold [@container(min-width:21rem)]:text-end">
                <bdi dir="ltr">
                  {formatQuantity(Math.abs(it.quantity), it.unit, locale)}
                  {isRefund && it.unit === "box" && <> {t("products.unit.box")}</>}
                </bdi>
              </td>
              <td className="num text-end font-bold"><bdi dir="ltr">{money(Math.abs(it.lineTotal))}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="space-y-1 print:break-inside-avoid">
        {showSubtotal && <Row label={t("receipt.subtotal")} value={money(subtotalAbs)} />}
        {order.discount > 0 && <Row label={t("receipt.discount")} value={money(-order.discount)} />}
        <Row
          label={t(isRefund ? "orders.refundDialog.refundTotal" : "receipt.total")}
          value={money(isRefund && totalAbs ? -totalAbs : totalAbs)}
          total
        />
      </dl>

      <dl className="space-y-1 border-t border-dashed pt-2 print:break-inside-avoid print:border-black">
        {order.payments.map(p => (
          <Row
            key={p.id}
            label={<>{isRefund && p.method === "debt" ? refundDestination[locale].debt : t(`receipt.method.${p.method}`)}{p.terminalReference && <> · <bdi dir="ltr">{p.terminalReference}</bdi></>}</>}
            value={money(p.amount || 0)}
          />
        ))}
        {cash.length > 0 && <Row label={t("receipt.paid")} value={money(tendered / 100)} />}
        {(change > 0 || showChange) && <Row label={t("receipt.change")} value={money(change / 100)} total />}
      </dl>
      {isRefund && order.total === 0 && <p>{t("orders.qtyOnly")}</p>}

      <div className="border-t border-dashed pt-2 text-center text-sm print:border-black print:text-[12px]">
        <bdi>{(order.seller ? order.seller.footer : receiptSettings?.footerNote) || t("receipt.thankYou")}</bdi>
      </div>
    </div>
  );
});

function Row({ label, value, total }: { label: ReactNode; value: ReactNode; total?: boolean }) {
  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2 print:break-inside-avoid", total && "pt-1 text-xl font-bold print:text-sm")}>
      <dt className="min-w-0 max-w-full">{label}</dt>
      <dd className="num ms-auto min-w-0 max-w-full text-end font-semibold">{typeof value === "string" ? <bdi dir="ltr">{value}</bdi> : value}</dd>
    </div>
  );
}
