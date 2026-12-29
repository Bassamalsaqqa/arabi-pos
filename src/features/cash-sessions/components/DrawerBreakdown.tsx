import { Banknote, BookOpen, Calculator, History, Landmark, ReceiptText, Wallet } from "lucide-react";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { CashSessionStats } from "@/types";

export function DrawerOverview({ stats, manual, journal }: {
  stats: CashSessionStats;
  manual: () => void;
  journal?: () => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  if (stats.blindClose) return <DrawerBreakdown stats={stats} />;
  const metrics = [
    { label: t("session.expectedCash"), amount: stats.expectedCash, Icon: Wallet },
    { label: t("ledger.cashNet"), amount: stats.cashSales, Icon: Banknote },
    { label: t("ledger.debtCollected"), amount: stats.collections, Icon: Landmark },
    { label: t("ledger.salesNet"), amount: stats.totalSales, Icon: ReceiptText },
  ];
  return <>
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(({ label, amount, Icon }, i) => (
        <div key={label} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl p-4 sm:block sm:space-y-2 ${i === 0
          ? "bg-[hsl(var(--arabi-rail))] text-[hsl(var(--arabi-rail-text))]" : "bg-card"}`}>
          <dt className="flex items-center gap-2 font-semibold">
            <Icon aria-hidden className="size-5 shrink-0" />{label}
          </dt>
          <dd className={`num text-2xl font-bold ${i === 0 ? "text-[hsl(var(--arabi-lime))]" : ""}`}>
            <bdi dir="ltr">{money(amount)}</bdi>
          </dd>
        </div>
      ))}
    </dl>
    <div className="flex flex-wrap items-start gap-2 rounded-2xl bg-card p-3">
      <details className="group min-w-0 grow basis-56">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl bg-primary-soft px-3 py-2 font-bold text-primary [&::-webkit-details-marker]:hidden">
          <Calculator aria-hidden className="size-5 shrink-0" />{t("drawer.details")}<DisclosureIndicator />
        </summary>
        <div className="max-w-xl p-3"><DrawerBreakdown stats={stats} /></div>
      </details>
      <Button variant="ghost" className="min-h-12 grow whitespace-normal bg-muted" onClick={manual}><History />{t("drawer.manual")}</Button>
      {journal && <Button variant="ghost" className="min-h-12 grow whitespace-normal bg-muted" onClick={journal}><BookOpen />{t("drawer.history")}</Button>}
    </div>
  </>;
}

export function DrawerBreakdown({ stats }: { stats: CashSessionStats }) {
  const { t } = useI18n();
  const money = useMoney();
  if (stats.blindClose) return <p className="rounded-2xl bg-[hsl(var(--arabi-sky))] p-4 font-semibold text-[hsl(var(--arabi-blue))]">{t("drawer.blind")}</p>;
  const rows = [
    [t("session.openingFloat"), stats.openingFloat],
    [t("ledger.cashNet"), stats.cashSales],
    [t("ledger.debtCollected"), stats.collections],
    [t("ledger.payIn"), stats.payIns],
    [t("ledger.expenseCash"), -stats.expenses],
    [t("ledger.paidToSuppliers"), -stats.supplierPayments],
    [t("ledger.drop"), -stats.safeDrops],
    [t("ledger.payOut"), -stats.payOuts],
    [t("ledger.correction"), stats.corrections],
  ] as const;
  return (
    <dl className="grid gap-2">
      {rows.map(([label, amount], index) => (index < 2 || amount !== 0) && (
        <div key={label} className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="num"><bdi dir="ltr">{money(amount || 0)}</bdi></dd>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-x-2 border-t pt-2 text-base font-semibold">
        <dt>{t("session.expectedCash")}</dt><dd className="num"><bdi dir="ltr">{money(stats.expectedCash)}</bdi></dd>
      </div>
    </dl>
  );
}
