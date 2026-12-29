import type { ReactNode } from "react";
import { receiptCustomer } from "@/features/pos/utils/receipt";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { CashierPayment, ReviewDiscount } from "@/types/ownerSettlement";
import { catalogName, stockCodes } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";

function Amount({ label, value, detail }: { label: ReactNode; value: ReactNode; detail?: ReactNode }) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-2">
    <dt>{label}</dt>
    <dd className="num font-semibold"><bdi dir="ltr">{value}</bdi></dd>
    {detail && <dd className="w-full text-sm leading-relaxed text-muted-foreground">{detail}</dd>}
  </div>;
}

function Discount({ label, discount }: { label: string; discount: ReviewDiscount }) {
  const { t } = useI18n();
  const money = useMoney();
  return <Amount label={<>
    <span>{label}</span>{discount.type === "percentage" && <> · <bdi dir="ltr">{discount.value}%</bdi></>}
  </>} value={money(discount.amount ? -discount.amount : 0)} detail={<>
    {t(`discount.reason.${discount.reasonCode}`)}
    {discount.reasonNote && <> · <bdi className="whitespace-pre-wrap">{discount.reasonNote}</bdi></>}
  </>} />;
}

function SaleDetails({ sale }: { sale: Extract<CashierPayment, { kind: "sale" }> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  return <>
    {sale.discountApprovalRequired && <p className="surface-warning p-2 font-semibold text-warning">
      {t("access.discountApproval")}
    </p>}
    <ol aria-label={t("receipt.items")} className="divide-y divide-foreground/20">
      {sale.items.map((item, index) => {
        const unit = t(`products.unit.${item.unit}`);
        const codes = stockCodes(item);
        return <li className="space-y-1 py-2" key={index}>
          <h3 className="font-bold">
            <bdi>{catalogName(item, locale)}</bdi> × <bdi dir="ltr">{formatQuantity(item.quantity, item.unit, locale)}</bdi>
          </h3>
          {codes && <bdi dir="ltr" className="block text-sm text-muted-foreground">{codes}</bdi>}
          <dl className="space-y-1">
            <Amount label={t("access.basePrice")} value={<>{money(item.unitPrice)} / {unit}</>} />
            {item.modifiers.map((option, i) => <Amount key={i} label={<bdi>{catalogName(option, locale)}</bdi>}
              value={<>{option.priceDelta > 0 && "+"}{money(option.priceDelta)} / {unit}</>} />)}
            <Amount label={t("access.itemGross")} value={money(item.lineTotal)} />
            {item.discount && <Discount label={t("access.itemDiscount")} discount={item.discount} />}
            {item.orderDiscountShare > 0 && <Amount label={t("access.discountShare")} value={money(-item.orderDiscountShare)} />}
            {item.netTotal !== item.lineTotal && <Amount label={t("access.itemNet")} value={money(item.netTotal)} />}
          </dl>
        </li>;
      })}
    </ol>
    <dl className="space-y-1 border-t border-foreground/20 pt-2">
      {sale.discount > 0 && <Amount label={t("access.beforeDiscounts")} value={money(sale.subtotal)} />}
      {sale.orderDiscount && <Discount label={t("access.ticketDiscount")} discount={sale.orderDiscount} />}
      {sale.discount > 0 && <Amount label={t("access.totalDiscounts")} value={money(-sale.discount)} />}
      <Amount label={<strong>{t("receipt.total")}</strong>} value={<strong className="text-lg">{money(sale.total)}</strong>} />
    </dl>
  </>;
}

function Tender({ part }: { part: CashierPayment["payments"][number] }) {
  const { t } = useI18n();
  const money = useMoney();
  const change = part.method === "cash" && !!part.changeAmount;
  return <dl className="space-y-1">
    <Amount label={change ? t("access.cashApplied") : t(`receipt.method.${part.method}`)} value={money(part.amount)} />
    {change && part.tenderedAmount != null && part.changeAmount != null && <>
      <Amount label={t("access.returned")} value={money(part.tenderedAmount)} />
      <Amount label={t("access.change")} value={money(part.changeAmount)} />
    </>}
    {part.terminalReference && <Amount label={t("ledger.referenceTerminal")} value={part.terminalReference} />}
  </dl>;
}

export function OwnerPaymentDetails({ payment, reference }: { payment: CashierPayment; reference: string }) {
  const { t } = useI18n();
  const received = payment.payments.filter(part => part.method === "cash" || part.method === "card");
  const account = payment.payments.filter(part => part.method === "debt" || part.method === "store_credit");
  const customer = payment.customerLabel ? receiptCustomer(payment.customerLabel) : payment.customer;
  return <div className="min-w-0 space-y-3 rounded-2xl bg-muted p-4 [overflow-wrap:anywhere]">
    <div>
      <p className="font-bold">{t(payment.kind === "sale" ? "access.ownerSale" : "debts.recordPayment")} · <bdi dir="ltr">{reference}</bdi></p>
      <p>{t("receipt.cashier")} · <bdi>{payment.cashier}</bdi>{payment.register && <> · <bdi>{payment.register}</bdi></>}</p>
      {customer && <p>{t("orders.refundDialog.creditCustomer")} · <bdi>{customer}</bdi></p>}
    </div>
    {payment.kind === "sale" && <SaleDetails sale={payment} />}
    <div className="space-y-1 border-t border-foreground/20 pt-2">
      {!!account.length && <h3 className="font-bold">{t("access.receivedFunds")}</h3>}
      {received.map((part, index) => <Tender key={index} part={part} />)}
    </div>
    {!!account.length && <div className="space-y-1 border-t border-foreground/20 pt-2">
      <h3 className="font-bold">{t("access.accountParts")}</h3>
      {account.map((part, index) => <Tender key={index} part={part} />)}
    </div>}
  </div>;
}
