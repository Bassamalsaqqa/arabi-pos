import { memo } from "react";
import { Archive, ArrowDownLeft, ArrowUpRight, Pencil, ReceiptText, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { StatementHistory } from "./StatementHistory";
import type { AccountAction } from "./CustomerPaymentDialog";
import type { Customer, CustomerAccount, CustomerDebt } from "@/types";

interface Props {
  account?: CustomerAccount | null;
  canManage: boolean;
  lifecyclePending: boolean;
  onEdit: (customer: Customer) => void;
  onEntry: (action: AccountAction) => void;
  onReceipt: (customer: Customer, movement: CustomerDebt) => void;
  onLifecycle: (customer: Customer) => void;
}

export const CustomerAccountPanel = memo(function CustomerAccountPanel({ account, canManage, lifecyclePending, onEdit, onEntry, onReceipt, onLifecycle }: Props) {
  const { t, locale } = useI18n();
  const { restricted } = useAuth();
  const money = useMoney();
  const zone = useStore().store?.settings?.localization.timezone;
  if (!account) return <div className="card-surface flex min-h-[420px] items-center justify-center p-8 text-center text-sm text-muted-foreground">{t("debts.selectHint")}</div>;
  const { customer, movements, storeCreditMovements, orders } = account;
  const aging = customer.aging ?? { current: customer.totalDebt, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
  const availableCredit = customer.creditLimit == null ? undefined : Math.max(0, customer.creditLimit - customer.totalDebt);

  return (
    <section className="surface-panel min-w-0 p-3 [overflow-wrap:anywhere] sm:p-5">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold">{customer.name}</h2>
            {!customer.active && <span className="rounded bg-muted px-2 py-0.5 text-xs">{t("debts.archived")}</span>}
            {aging.overdue > 0 && <span className="rounded bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">{t("debts.overdue")}</span>}
          </div>
          <div className="mt-1 text-sm text-muted-foreground">{[customer.phone, customer.email, customer.address].filter(Boolean).join(" · ")}</div>
        </div>
        {!restricted && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => onEdit(customer)}><Pencil className="h-4 w-4" />{t("common.edit")}</Button>
          {!account.returnPending && <Button size="sm" variant="outline" disabled={lifecyclePending || (customer.active && (customer.totalDebt > 0 || customer.storeCreditBalance > 0))} onClick={() => onLifecycle(customer)}>
            {customer.active ? <Archive className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
            {customer.active ? t("debts.archive") : t("debts.restore")}
          </Button>}
          {!account.returnPending && customer.active && customer.totalDebt > 0 && <Button onClick={() => onEntry({ type: "collection", customer })}>{t("debts.recordPayment")}</Button>}
          {canManage && customer.active && !customer.totalDebt && !movements.length &&
            <Button onClick={() => onEntry({ type: "opening", customer })}>{t("ledger.opening")}</Button>}
        </div>}
      </header>
      {account.returnPending && <p role="status" className="mb-4 rounded-lg border border-warning/60 bg-muted/40 p-3 text-sm">
        {t("collection.pending")} {canManage && <Link className="font-semibold text-primary underline" to="/cash-sessions">{t("collection.review")}</Link>}
      </p>}
      <div className="mb-2 grid grid-cols-2 gap-2">
        <Metric label={t("debts.balance")} value={money(customer.totalDebt)} />
        <Metric label={t("storeCredit.balance")} value={money(customer.storeCreditBalance)} />
      </div>
      <details className="mb-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{t("debts.paymentTerms")} · {t("debts.creditLimit")}</summary>
        <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <Metric label={t("debts.current")} value={money(aging.current)} />
        <Metric label={t("debts.days1To30")} value={money(aging.days1To30)} alert={aging.days1To30 > 0} />
        <Metric label={t("debts.days31To60")} value={money(aging.days31To60)} alert={aging.days31To60 > 0} />
        <Metric label={t("debts.days61Plus")} value={money(aging.days61Plus)} alert={aging.days61Plus > 0} />
        </div>
        <div className="grid gap-2 border-b py-3 text-sm sm:grid-cols-3">
        <div><span className="text-muted-foreground">{t("debts.creditLimit")}: </span><strong>{customer.creditLimit == null ? t("debts.unlimited") : money(customer.creditLimit)}</strong></div>
        <div><span className="text-muted-foreground">{t("debts.availableCredit")}: </span><strong>{availableCredit === undefined ? t("debts.unlimited") : money(availableCredit)}</strong></div>
        <div><span className="text-muted-foreground">{t("debts.paymentTerms")}: </span><strong>{customer.paymentTermsDays} {t("debts.days")}</strong></div>
        </div>
      </details>
      <Tabs defaultValue="statement">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 [&>button]:min-h-11 [&>button]:whitespace-normal xl:grid-cols-4">
          <TabsTrigger value="statement">{t("debts.statement")}</TabsTrigger>
          <TabsTrigger value="orders">{t("debts.orderHistory")}</TabsTrigger>
          <TabsTrigger value="store-credit">{t("storeCredit.title")}</TabsTrigger>
          <TabsTrigger value="profile">{t("debts.profile")}</TabsTrigger>
        </TabsList>
        <TabsContent value="statement">
          {movements.length === 0 ? <EmptyState title={t("debts.emptyStatement")} /> : (
            <StatementHistory account={account} section="movements">
              {movement => {
                const label = movement.source === "opening" ? t("ledger.opening")
                  : movement.source === "collection_correction" ? t("collection.correction")
                  : movement.source === "collection_reversal" ? t("ledger.reversal")
                  : movement.source === "collection" ? t("ledger.collection")
                  : movement.source === "order_reversal" ? t("ledger.returns")
                  : movement.type === "charge" ? t("debts.charge") : t("debts.payment");
                return (
                  <div key={movement.id} role="listitem" className="flex flex-wrap items-start justify-between gap-2 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{label}{movement.method && " · " + t(`expenses.method.${movement.method}`)}</div>
                      <bdi className="text-sm text-muted-foreground">
                        {movement.source === "opening" && movement.effectiveDate ? formatDate(movement.effectiveDate, locale)
                          : movement.referenceNumber ? <ReceiptDateTime iso={movement.createdAt} timeZone={movement.branchTimezone ?? zone} />
                          : formatDateTime(movement.createdAt, locale, zone)}
                      </bdi>
                      {movement.source === "collection_correction" && <p className="text-sm">
                        {t("ledger.collection")} <bdi>{movement.originalReference}</bdi> · {t("collection.noFunds")}
                      </p>}
                      {movement.note && <p className="text-sm text-muted-foreground">{movement.note}</p>}
                      {movement.referenceNumber && <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="link" className="px-0" onClick={() => onReceipt(customer, movement)}><ReceiptText /><bdi>{movement.referenceNumber}</bdi></Button>
                        {!restricted && canManage && account.reversibleId === movement.id &&
                          <Button size="sm" variant="ghost" onClick={() => onEntry({ type: "reverse", customer, original: movement })}>{t("ledger.reversal")}</Button>}
                      </div>}
                    </div>
                    <div className="text-end">
                      <bdi className="num font-bold">{money(movement.type === "charge" ? movement.amount : -movement.amount)}</bdi>
                      {movement.balanceAfter != null && <p className="text-sm text-muted-foreground">{t("debts.balance")} <bdi>{money(movement.balanceAfter)}</bdi></p>}
                    </div>
                    {!restricted && canManage && account.correctableId === movement.id &&
                      <div className="w-full">
                        <Button size="sm" variant="outline" className="max-w-full whitespace-normal py-2"
                          onClick={() => onEntry({ type: "correct", customer, original: movement })}>{t("collection.correct")}</Button>
                      </div>}
                  </div>
                );
              }}
            </StatementHistory>
          )}
        </TabsContent>
        <TabsContent value="store-credit">
          {storeCreditMovements.length === 0 ? <EmptyState title={t("storeCredit.empty")} /> : (
            <StatementHistory account={account} section="storeCreditMovements">
              {movement => {
                const increasesBalance = movement.type !== "redeem";
                return (
                  <div key={movement.id} role="listitem" className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3">
                    <div className={`flex h-9 w-9 items-center justify-center rounded ${increasesBalance ? "bg-success/10 text-success" : "bg-accent-soft text-accent-foreground"}`}>
                      {increasesBalance ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium">{t(`storeCredit.type.${movement.type}`)}</div>
                      <div className="text-sm text-muted-foreground"><bdi>{formatDateTime(movement.createdAt, locale, zone)}</bdi>
                        {movement.note && <> · <bdi>{movement.note}</bdi></>}</div>
                    </div>
                    <div className="text-end">
                      <bdi className="block font-semibold">{increasesBalance ? "+" : "-"} {money(movement.amount)}</bdi>
                      <bdi className="block text-sm text-muted-foreground">{money(movement.balanceAfter)}</bdi>
                    </div>
                  </div>
                );
              }}
            </StatementHistory>
          )}
        </TabsContent>
        <TabsContent value="orders">
          {orders.length === 0 ? <EmptyState title={t("debts.emptyOrders")} /> : (
            <StatementHistory account={account} section="orders">
              {order => (
                <div key={order.id} role="listitem" className="flex items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <ReceiptText className="size-4 shrink-0 text-muted-foreground" />
                    <div><bdi className="block font-medium">{order.receiptNumber}</bdi>
                      <bdi className="block text-sm text-muted-foreground">{formatDateTime(order.createdAt, locale, zone)}</bdi></div>
                  </div>
                  <bdi className="font-semibold">{money(order.total)}</bdi>
                </div>
              )}
            </StatementHistory>
          )}
        </TabsContent>
        <TabsContent value="profile">
          <dl className="grid gap-4 py-3 text-sm sm:grid-cols-2">
            <Profile label={t("common.phone")} value={customer.phone} />
            <Profile label={t("debts.email")} value={customer.email} />
            <Profile label={t("debts.address")} value={customer.address} />
            <Profile label={t("common.note")} value={customer.note} />
          </dl>
        </TabsContent>
      </Tabs>
    </section>
  );
});

function Metric({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return <div className="rounded-xl bg-muted/50 p-3"><div className="text-sm text-muted-foreground">{label}</div><div className={`mt-1 font-bold ${alert ? "text-destructive" : ""}`}>{value}</div></div>;
}

function Profile({ label, value }: { label: string; value?: string }) {
  const { t } = useI18n();
  return <div><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 whitespace-pre-wrap font-medium">{value || t("figures.missing")}</dd></div>;
}
