import { PurchaseCost } from "@/features/products/components/PurchaseCost";
import { useI18n } from "@/i18n/I18nProvider";
import type { Product } from "@/types";

export function SupplierCostHint({ product, id }: { product?: Product; id: string }) {
  const { t } = useI18n();
  if (!product?.costBasis) return null;
  return <p id={id} className="mt-1 text-sm">
    {t("purchase.previousNet")} <PurchaseCost product={product} />
    <span className="block font-medium">{t("purchase.enterCost")}</span>
  </p>;
}
