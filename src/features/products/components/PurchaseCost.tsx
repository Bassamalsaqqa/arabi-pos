import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product } from "@/types";
import { formatQuantity, measuredUnit } from "@/utils/numbers";

export function PurchaseCost({ product }: { product: Pick<Product, "costBasis" | "unit"> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { costBasis, unit } = product;
  if (!costBasis) return null;
  return <span className="tabular-nums">
    <bdi>{money(costBasis.amount)}</bdi> / <bdi>{formatQuantity(costBasis.quantity, unit, locale)}</bdi>
    {!measuredUnit(unit) && " " + t(`products.unit.${unit ?? "piece"}`)}
  </span>;
}
