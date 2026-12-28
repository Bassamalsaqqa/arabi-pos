import { PurchaseCost } from "@/features/products/components/PurchaseCost";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product } from "@/types";

export function SupplierCostHint({ product, id, changed }: { product?: Product; id: string; changed?: boolean }) {
  const { t } = useI18n();
  if (!product) return null;
  return <p id={id} className="mt-1 text-sm">
    {product.costBasis ? <>{t("purchase.previousNet")} <PurchaseCost product={product} /></> : changed && t("purchase.changedEstimate")}
    <span className="block font-medium">{t("purchase.enterCost")}</span>
  </p>;
}
