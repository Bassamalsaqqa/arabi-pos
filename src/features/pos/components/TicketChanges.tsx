import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { catalogName, stockCodes } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import type { PosCart } from "../hooks/usePosCart";
import type { CartLine } from "../types";
import { lineUnitPrice } from "../utils/cart";

export type TicketChange = {
  line: CartLine;
  next: CartLine;
  unavailable: boolean;
  rescan: boolean;
  available?: number;
  optionsChanged?: boolean;
};

export function TicketChanges({ changes, cart, onAccept, onChoose }: {
  changes: TicketChange[];
  cart: PosCart;
  onAccept: () => void;
  onChoose?: (change: TicketChange) => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const unavailable = changes.some(change => change.unavailable);
  const optionsChanged = changes.some(change => change.optionsChanged);
  return <section role="alert" className="max-h-32 space-y-1 overflow-y-auto border-b bg-muted px-3 py-2 text-sm">
    <strong>{t(changes.some(c => c.rescan) ? "pos.rescan" : optionsChanged ? "pos.reviewTicket" : "pos.changedPrice")}</strong>
    {changes.map(change => {
      const { line, next, unavailable, available } = change;
      return <div key={line.key} className="flex flex-wrap items-baseline gap-x-2">
        <span>{catalogName(line.product, locale)} <bdi>{stockCodes(line.product)}</bdi></span>
        {change.optionsChanged ? <>
          <span className="font-semibold text-destructive">{t("pos.optionsChanged")}</span>
          {!cart.paidCash && !cart.locked && <Button variant="outline" className="min-h-11" disabled={!onChoose}
            aria-label={t("pos.modifiers") + " " + catalogName(line.product, locale)} onClick={() => onChoose?.(change)}>
            {t("pos.modifiers")}
          </Button>}
        </> : unavailable ? <span className="font-semibold text-destructive">
          {available == null ? t("pos.removeUnavailable") : available <= 0 ? t("pos.stock.out")
            : <>{t("pos.quantityLeft")} <bdi>{formatQuantity(available, next.product.unit, locale)}</bdi></>}
        </span> : <span className="inline-flex items-baseline gap-2">
          <s className="text-muted-foreground"><bdi>{money(lineUnitPrice(line))}</bdi></s>
          <bdi className="font-semibold">{money(lineUnitPrice(next))}</bdi>
        </span>}
      </div>;
    })}
    {cart.paidCash ? <p>{t("pos.returnBeforeEdit")}</p>
      : cart.locked ? <p>{t("pos.checkBeforeEdit")}</p>
      : unavailable ? <p>{t("pos.adjustBeforePayment")}</p>
      : !optionsChanged && <Button variant="outline" onClick={onAccept}>{t("pos.usePrices")}</Button>}
  </section>;
}
