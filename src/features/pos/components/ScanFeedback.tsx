import { Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import type { PosCart } from "../hooks/usePosCart";
import { MAX_TICKET_LINES } from "../utils/cart";

export function ScanFeedback({ cart, pending, error, onRepeat, onUndo }: {
  cart: PosCart;
  pending: boolean;
  error?: string;
  onRepeat?: () => void;
  onUndo?: () => void;
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const { addition, rejected } = cart;
  if (pending) return <p role="status">{t("pos.scan.lookup")}</p>;
  if (!addition?.code || !addition.quantity) {
    if (error) return <p role="alert">{error}</p>;
    return rejected ? <p role="alert">
      {ar ? `لم يُضف · الحد ${MAX_TICKET_LINES} سطر` : `Not added · ${MAX_TICKET_LINES} row limit`}
    </p> : null;
  }
  return <div className="flex flex-wrap items-center gap-2">
    {error && <p role="alert" className="w-full font-bold text-destructive">{error}</p>}
    <div role="status" aria-atomic="true" className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
      <p className="font-bold">{ar ? "آخر صنف أُضيف" : "Last added"} · <bdi>{catalogName(addition.product, locale)}</bdi></p>
      <bdi dir="ltr">{addition.code}</bdi> · {ar ? "الكمية" : "Qty"}{" "}
      <bdi dir="ltr" className="font-bold">{formatQuantity(addition.quantity, addition.product.unit, locale)}</bdi>
    </div>
    {!error && onRepeat && <Button type="button" dir="ltr" onClick={onRepeat}>+1</Button>}
    {onUndo && <Button type="button" variant="outline" onClick={onUndo}>
      <Undo2 aria-hidden />{ar ? "تراجع عن المسح" : "Undo scan"}
    </Button>}
  </div>;
}
