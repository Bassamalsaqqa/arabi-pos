import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { TenderPart } from "@/services/savedTender";
import type { saleReview } from "@/utils/saleReview";

export function RecordedTenders({ parts, review, posted, movementLabel }: {
  parts: TenderPart[];
  review?: ReturnType<typeof saleReview>;
  posted?: boolean;
  movementLabel?: string;
}) {
  const { t } = useI18n();
  const money = useMoney();
  if (!parts.length && !review) return null;
  return <div className="space-y-1 rounded-lg bg-muted p-3">
    {!!parts.length && <p className="text-sm text-muted-foreground">{t("drawer.reviewLocal")}</p>}
    {parts.map((part, i) => <div key={i}>
      <div className="flex flex-wrap justify-between gap-2 font-semibold">
        {movementLabel ?? t(part.method === "transfer" ? "expenses.method.transfer" : `receipt.method.${part.method}`)}
        {part.terminalReference && <bdi className="break-all">{part.terminalReference}</bdi>}
        <bdi className="num">{money(part.tenderedAmount ?? part.amount)}</bdi>
      </div>
      {review && (part.method === "debt" || part.method === "store_credit") && <p className="text-sm">{t("drawer.accountOnly")}</p>}
      {review?.pendingRemoval === i && <p className="text-sm font-semibold text-warning">{t("drawer.removalPending")}</p>}
      {posted && !!part.changeAmount && <div className="flex justify-between text-sm">
        {t("receipt.change")} <bdi className="num">{money(part.changeAmount)}</bdi>
      </div>}
    </div>)}
    {review?.cash && <p className="text-sm">{t(review.uncertainCash ? "drawer.cashUncertain" : "drawer.checkCash")}</p>}
    {review?.card && <p className="text-sm">{t(review.uncertainCard ? "drawer.cardUncertain" : "drawer.checkCard")}</p>}
    {review && !parts.length && !review.cash && !review.card && <p>{t("drawer.verifyEntries")}</p>}
  </div>;
}
