import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import type { PosCart } from "../hooks/usePosCart";
import { MAX_TICKET_LINES } from "../utils/cart";

type Item = NonNullable<PosCart["addition"]>;

function ItemName({ item }: { item: Item }) {
  const { locale } = useI18n();
  const name = catalogName(item.product, locale);
  const detail = item.modifiers.map(option => catalogName(option, locale)).join(" · ")
    || item.code || item.product.sku || item.product.barcode;
  return <>
    <bdi className="truncate" title={name}>{name}</bdi>
    {detail && <bdi className="max-w-[40%] truncate font-normal" title={detail}>{detail}</bdi>}
  </>;
}

export function TicketFeedback({ cart, paying }: { cart: PosCart; paying: boolean }) {
  const { t, locale } = useI18n();
  const { addition, rejected, lines } = cart;
  const ar = locale === "ar";
  return <>
    {lines.length > MAX_TICKET_LINES && <p role="alert" className="border-b bg-muted px-3 py-1 text-sm font-semibold">
      {ar ? `الفاتورة فيها ${lines.length} سطر. احذف الأسطر الزائدة من الفاتورة ليبقى ${MAX_TICKET_LINES} سطر أو أقل قبل التعليق أو الدفع.`
        : `This ticket has ${lines.length} rows. Remove rows from Ticket until ${MAX_TICKET_LINES} or fewer remain to hold or pay.`}
      {cart.paidCash ? " " + t("pos.returnBeforeEdit") : cart.locked && " " + t("pos.checkBeforeEdit")}
    </p>}
    {rejected && <div role="alert" className="flex flex-wrap items-center justify-center gap-x-2 bg-destructive/10 px-2 py-1 text-sm font-semibold">
      <span>{ar ? `لم يُضف · الحد ${MAX_TICKET_LINES} سطر` : `Not added · ${MAX_TICKET_LINES} row limit`}</span>
      <ItemName item={rejected} />
    </div>}
    <div className="order-last shrink-0">
      <div role="status" aria-live="polite" aria-atomic="true" data-testid="ticket-add"
        className={cn("flex items-center justify-center bg-primary-soft font-semibold",
          paying ? "gap-1.5 px-1 text-sm leading-tight" : "gap-2 px-2 text-base leading-7")}>
        {addition?.quantity !== undefined && <>
          <span className="shrink-0">{ar ? "أُضيف" : "Added"}</span>
          <ItemName item={addition} />
          <span className="shrink-0">{ar ? "الكمية" : "Qty"} <bdi className="num">{formatQuantity(addition.quantity, addition.product.unit, locale)}</bdi></span>
        </>}
      </div>
    </div>
  </>;
}
