import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { metricLabel } from "@/utils/numbers";

export function TransferUnitCost({ cost, rounded, unit, label }: { label?: string; cost: number | null; rounded?: boolean; unit?: string }) {
  const { t, locale } = useI18n();
  const suffix = metricLabel(unit, false, locale);
  const money = useMoney();
  const amount = cost == null ? t("transfer.unknownCost") : rounded && !cost ? `< ${money(0.01)}` :
    rounded ? `≈ ${money(cost)}` : money(cost);
  return <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">
    {label ?? t("transfer.sourceCost")} <bdi className="font-medium text-foreground">{amount}</bdi>{cost != null && suffix && " / " + suffix}
  </span>;
}
