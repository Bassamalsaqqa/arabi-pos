import { memo } from "react";
import { AlertTriangle, Archive, ArrowDownLeft, ArrowUpRight, Minus, Pencil, Plus, ReceiptText, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { StatusPill } from "@/components/StatusPill";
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

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "؟";
  return parts.length === 1 ? parts[0].slice(0, 1) : `${parts[0][0] ?? ""} ${parts[1][0] ?? ""}`;
}

export const CustomerAccountPanel = memo(function CustomerAccountPanel({ account, canManage, lifecyclePending, onEdit, onEntry, onReceipt, onLifecycle }: Props) {
  const { t, locale, dir } = useI18n();
  const { restricted } = useAuth();
  const money = useMoney();
  const zone = useStore().store?.settings?.localization.timezone;
  if (!account) return <div className="flex min-h-48 items-center justify-center rounded-2xl border bg-card p-6 text-center text-muted-foreground shadow-xs">{t("debts.selectHint")}</div>;
  const { customer, movements, storeCreditMovements, orders } = account;
  const aging = customer.aging ?? { current: customer.totalDebt, days1To30: 0, days31To60: 0, days61Plus: 0, overdue: 0 };
  const availableCredit = customer.creditLimit == null ? undefined : Math.max(0, customer.creditLimit - customer.totalDebt);

  return (
    <section className="min-w-0 rounded-2xl border bg-card p-4 shadow-xs [overflow-wrap:anywhere] sm:p-6">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary-soft text-base font-bold text-primary">
            <bdi>{initials(customer.name)}</bdi>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold leading-snug sm:text-2xl"><bdi>{customer.name}</bdi></h2>
              {!customer.active && <StatusPill tone="neutral">{t("debts.archived")}</StatusPill>}
              {aging.overdue > 0 && <StatusPill tone="danger">{t("debts.overdue")}</StatusPill>}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
              {customer.phone && <bdi dir="ltr" className="num font-medium">{customer.phone}</bdi>}
              {customer.email && <bdi>{customer.email}</bdi>}
              {customer.address && <bdi>{customer.address}</bdi>}
            </div>
          </div>
        </div>
        {!restricted && <div className="flex min-w-0 flex-wrap gap-2 [&>button]:max-w-full [&>button]:whitespace-normal">
          {!account.returnPending && customer.active && customer.totalDebt > 0 && <Button onClick={() => onEntry({ type: "collection", customer })}>{t("debts.recordPayment")}</Button>}
          {canManage && customer.active && !customer.totalDebt && !movements.length &&
            <Button onClick={() => onEntry({ type: "opening", customer })}>{t("ledger.opening")}</Button>}
          <Button size="sm" variant="outline" onClick={() => onEdit(customer)}><Pencil className="size-4" />{t("common.edit")}</Button>
          {!account.returnPending && <Button size="sm" variant="outline" disabled={lifecyclePending || (customer.active && (customer.totalDebt > 0 || customer.storeCreditBalance > 0))} onClick={() => onLifecycle(customer)}>
            {customer.active ? <Archive className="size-4" /> : <RotateCcw className="size-4" />}
            {customer.active ? t("debts.archive") : t("debts.restore")}
          </Button>}
        </div>}
      </header>
      {account.returnPending && <p role="status" className="surface-warning mb-4 flex flex-wrap items-start gap-2.5 p-3.5 text-sm font-medium text-warning">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 flex-1">{t("collection.pending")} {canManage && <Link className="font-bold text-primary underline" to="/cash-sessions">{t("collection.review")}</Link>}</span>
      </p>}
      <dl className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Metric label={t("debts.balance")} value={money(customer.totalDebt)} tone={aging.overdue > 0 ? "danger" : customer.totalDebt > 0 ? "debt" : "neutral"} />
        <Metric label={t("storeCredit.balance")} value={money(customer.storeCreditBalance)} tone={customer.storeCreditBalance > 0 ? "credit" : "neutral"} />
      </dl>
      <details className="group mb-4 rounded-xl bg-muted/50 px-3.5 py-1">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">
          <span>{t("debts.paymentTerms")} · {t("debts.creditLimit")}</span>
          <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-xs">
            <Plus className="size-4 group-open:hidden" />
            <Minus className="hidden size-4 group-open:block" />
          </span>
        </summary>
        <div className="space-y-3 border-t py-3">
          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <AgingMetric label={t("debts.current")} value={money(aging.current)} />
            <AgingMetric label={t("debts.days1To30")} value={money(aging.days1To30)} alert={aging.days1To30 > 0} />
            <AgingMetric label={t("debts.days31To60")} value={money(aging.days31To60)} alert={aging.days31To60 > 0} />
            <AgingMetric label={t("debts.days61Plus")} value={money(aging.days61Plus)} alert={aging.days61Plus > 0} />
          </dl>
          <div className="grid gap-2 border-t pt-3 text-sm sm:grid-cols-3">
            <div><span className="text-muted-foreground">{t("debts.creditLimit")}: </span><strong><bdi>{customer.creditLimit == null ? t("debts.unlimited") : money(customer.creditLimit)}</bdi></strong></div>
            <div><span className="text-muted-foreground">{t("debts.availableCredit")}: </span><strong><bdi>{availableCredit === undefined ? t("debts.unlimited") : money(availableCredit)}</bdi></strong></div>
            <div><span className="text-muted-foreground">{t("debts.paymentTerms")}: </span><strong>{customer.paymentTermsDays} {t("debts.days")}</strong></div>
          </div>
        </div>
      </details>
      <Tabs dir={dir} defaultValue="statement">
        <TabsList aria-label={t("debts.accounts")} className="grid h-auto w-full grid-cols-2 items-stretch gap-1 rounded-xl bg-muted p-1 [&>button]:min-h-11 [&>button]:whitespace-normal [&>button]:rounded-lg [&>button]:px-2 xl:grid-cols-4">
          <TabsTrigger value="statement">{t("debts.statement")}</TabsTrigger>
          <TabsTrigger value="orders">{t("debts.orderHistory")}</TabsTrigger>
          <TabsTrigger value="store-credit">{t("storeCredit.title")}</TabsTrigger>
          <TabsTrigger value="profile">{t("debts.profile")}</TabsTrigger>
        </TabsList>
        <TabsContent value="statement">
          {movements.length === 0 ? <p className="py-8 text-center text-muted-foreground">{t("debts.emptyStatement")}</p> : (
            <StatementHistory account={account} section="movements">
              {movement => {
                const label = movement.source === "opening" ? t("ledger.opening")
                  : movement.source === "collection_correction" ? t("collection.correction")
                  : movement.source === "collection_reversal" ? t("ledger.reversal")
                  : movement.source === "collection" ? t("ledger.collection")
                  : movement.source === "order_reversal" ? t("ledger.returns")
                  : movement.type === "charge" ? t("debts.charge") : t("debts.payment");
                const isCharge = movement.type === "charge";
                return (
                  <div key={movement.id} role="listitem" className="flex flex-wrap items-start justify-between gap-2.5 py-3.5">
                    <div className="min-w-0 flex-1 basis-40 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{label}</span>
                        {movement.method && <StatusPill tone="neutral" className="text-xs">{t(`expenses.method.${movement.method}`)}</StatusPill>}
                      </div>
                      <bdi className="block text-sm text-muted-foreground">
                        {movement.source === "opening" && movement.effectiveDate ? formatDate(movement.effectiveDate, locale)
                          : movement.referenceNumber ? <ReceiptDateTime iso={movement.createdAt} timeZone={movement.branchTimezone ?? zone} />
                          : formatDateTime(movement.createdAt, locale, zone)}
                      </bdi>
                      {movement.source === "collection_correction" && <p className="text-sm font-medium text-warning">
                        {t("ledger.collection")} <bdi>{movement.originalReference}</bdi> · {t("collection.noFunds")}
                      </p>}
                      {movement.note && <p className="text-sm text-muted-foreground">{movement.note}</p>}
                      {movement.referenceNumber && <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <Button size="sm" variant="link" className="px-0" onClick={() => onReceipt(customer, movement)}><ReceiptText /><bdi>{movement.referenceNumber}</bdi></Button>
                        {!restricted && canManage && account.reversibleId === movement.id &&
                          <Button size="sm" variant="ghost" onClick={() => onEntry({ type: "reverse", customer, original: movement })}>{t("ledger.reversal")}</Button>}
                      </div>}
                    </div>
                    <div className="ms-auto min-w-0 text-end">
                      <bdi className={`num text-base font-bold ${isCharge ? "text-foreground" : "text-[hsl(var(--success))]"}`}>{money(isCharge ? movement.amount : -movement.amount)}</bdi>
                      {movement.balanceAfter != null && <p className="text-sm text-muted-foreground">{t("debts.balance")} <bdi className="num">{money(movement.balanceAfter)}</bdi></p>}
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
          {storeCreditMovements.length === 0 ? <p className="py-8 text-center text-muted-foreground">{t("storeCredit.empty")}</p> : (
            <StatementHistory account={account} section="storeCreditMovements">
              {movement => {
                const increasesBalance = movement.type !== "redeem";
                return (
                  <div key={movement.id} role="listitem" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3.5">
                    <div className={`hidden size-10 items-center justify-center rounded-xl sm:flex ${increasesBalance ? "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]" : "bg-primary-soft text-primary"}`}>
                      {increasesBalance ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
                    </div>
                    <div className="min-w-0 flex-1 basis-36">
                      <div className="font-semibold">{t(`storeCredit.type.${movement.type}`)}</div>
                      <div className="text-sm text-muted-foreground"><bdi>{formatDateTime(movement.createdAt, locale, zone)}</bdi>
                        {movement.note && <> · <bdi>{movement.note}</bdi></>}</div>
                    </div>
                    <div className="ms-auto min-w-0 text-end">
                      <bdi className={`num block text-base font-bold ${increasesBalance ? "text-[hsl(var(--success))]" : "text-foreground"}`}>{increasesBalance ? "+" : "−"} {money(movement.amount)}</bdi>
                      <bdi className="num block text-sm text-muted-foreground">{money(movement.balanceAfter)}</bdi>
                    </div>
                  </div>
                );
              }}
            </StatementHistory>
          )}
        </TabsContent>
        <TabsContent value="orders">
          {orders.length === 0 ? <p className="py-8 text-center text-muted-foreground">{t("debts.emptyOrders")}</p> : (
            <StatementHistory account={account} section="orders">
              {order => (
                <div key={order.id} role="listitem" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <div aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
                      <ReceiptText className="size-4" />
                    </div>
                    <div><bdi className="block font-semibold">{order.receiptNumber}</bdi>
                      <bdi className="block text-sm text-muted-foreground">{formatDateTime(order.createdAt, locale, zone)}</bdi></div>
                  </div>
                  <bdi className="num ms-auto text-base font-bold">{money(order.total)}</bdi>
                </div>
              )}
            </StatementHistory>
          )}
        </TabsContent>
        <TabsContent value="profile">
          <dl className="grid gap-3 py-3 text-sm sm:grid-cols-2">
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

function Metric({ label, value, tone }: { label: string; value: string; tone: "neutral" | "debt" | "credit" | "danger" }) {
  const surface = tone === "credit"
    ? "bg-[hsl(var(--success-soft))] text-[hsl(var(--success))]"
    : tone === "danger"
      ? "bg-[hsl(var(--destructive-soft))] text-[hsl(var(--destructive))]"
      : tone === "debt"
        ? "bg-[hsl(var(--warning-soft))] text-warning"
        : "bg-muted/60 text-foreground";
  return (
    <div className={`flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-xl px-4 py-3.5 sm:flex-col sm:items-stretch ${surface}`}>
      <dt className="text-sm font-medium opacity-85">{label}</dt>
      <dd className="num text-2xl font-bold leading-tight"><bdi>{value}</bdi></dd>
    </div>
  );
}

function AgingMetric({ label, value, alert = false }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="min-w-0 rounded-lg bg-card px-3 py-2">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={`num mt-0.5 text-base font-bold ${alert ? "text-destructive" : "text-foreground"}`}><bdi>{value}</bdi></dd>
    </div>
  );
}

function Profile({ label, value }: { label: string; value?: string }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl bg-muted/50 px-3.5 py-2.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap font-medium">{value || t("figures.missing")}</dd>
    </div>
  );
}
