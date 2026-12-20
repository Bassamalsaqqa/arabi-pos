import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { CashSessionStats } from "@/types";

export function DrawerBreakdown({ stats }: { stats: CashSessionStats }) {
  const { t } = useI18n();
  const money = useMoney();
  if (stats.blindClose) return <p className="text-muted-foreground">{t("drawer.blind")}</p>;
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
    <dl className="grid gap-2 text-sm">
      {rows.map(([label, amount], index) => (index < 2 || amount !== 0) && (
        <div key={label} className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="num"><bdi>{money(amount || 0)}</bdi></dd>
        </div>
      ))}
      <div className="flex flex-wrap justify-between gap-x-2 border-t pt-2 text-base font-semibold">
        <dt>{t("session.expectedCash")}</dt><dd className="num"><bdi>{money(stats.expectedCash)}</bdi></dd>
      </div>
    </dl>
  );
}
