import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";

export function TransferUnitCost({ cost }: { cost: number | null }) {
  const { t } = useI18n();
  const money = useMoney();
  return <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">
    {t("transfer.sourceCost")} <bdi className="font-medium text-foreground">{cost == null ? t("transfer.unknownCost") : money(cost)}</bdi>
  </span>;
}
