import { useMemo, useState } from "react";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/QueryState";
import { QuantityInput } from "@/components/QuantityInput";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { alternateSources, refundDestination } from "@/features/orders/refundPresentation";
import { ReceiptScan } from "@/features/orders/components/ReceiptScan";
import { useStore } from "@/app/StoreProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { api } from "@/services/api";
import type { CreateRefundInput } from "@/services/api/orders";
import { RETURN_DISPOSITIONS, type Order, type RefundQuote, type ReturnDisposition, type ReturnMode, type ReturnReasonCode } from "@/types";
import { catalogName, stockCodes, stockLabel } from "@/utils/catalog";
import { cents } from "../utils/cart";
import { measuredRefundReview, receiptCustomer } from "../utils/receipt";
import { fitsReturnQuantity, formatQuantity, measuredUnit, quantityDraft, readQuantityDraft, remainingQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import { useTicketCustomer } from "../hooks/useTicketCustomer";
import { CustomerPicker } from "./CustomerPicker";

interface RefundDialogProps {
  order: Order | null;
  open: boolean;
  onClose: () => void;
  sessionId?: string;
  cashierId?: string;
  managerRequired?: boolean;
  onSubmit: (input: CreateRefundInput, quote: RefundQuote) => void;
  submitting?: boolean;
  receiptCheck?: { isError: boolean; refetch: () => Promise<unknown> };
  failure?: string;
}

export function RefundDialog(props: RefundDialogProps) {
  if (!props.open || !props.order) return null;
  return <ReturnForm key={props.order.storeId + ":" + props.order.id} {...props} order={props.order} />;
}

function ReturnForm({ order, onClose, sessionId, cashierId, managerRequired, onSubmit, submitting, failure, receiptCheck }: RefundDialogProps & { order: Order }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const [drafts, setDrafts] = useState<Record<string, QuantityDraft>>({});
  const [located, setLocated] = useState<Order["items"][number]>();
  const [dispositions, setDispositions] = useState<Record<string, ReturnDisposition>>({});
  const [method, setMethod] = useState<CreateRefundInput["refundMethod"]>("original");
  const [reason, setReason] = useState("");
  const [reasonCode, setReasonCode] = useState<ReturnReasonCode>("changed_mind");
  const [mode, setMode] = useState<ReturnMode>("refund");
  const [replacement, setReplacement] = useState<Pick<Order, "id" | "receiptNumber" | "total">>();
  const [customerId, setCustomerId] = useState<string>();
  const [receiptSearch, setReceiptSearch] = useState("");
  const search = useDebouncedValue(receiptSearch.trim());
  const returned = useQuery({
    queryKey: ["orders", "refundedByItem", order.storeId, order.id],
    queryFn: () => api.orders.refundedByItem(order.id),
    staleTime: 0,
  });
  const candidates = useInfiniteQuery({
    queryKey: ["orders", "exchange-candidates", order.storeId, order.id, search],
    queryFn: ({ pageParam, signal }) => api.orders.page({ exchangeFor: order.id, search, limit: 25 }, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: mode === "exchange",
  });
  const searching = receiptSearch.trim() !== search || candidates.isPending;
  const choices = searching ? undefined : candidates.data?.pages.flatMap(page => page.rows);
  const rows = useMemo(() => order.items.map(item => {
    const already = returned.data?.[item.id] ?? 0;
    const remaining = (Math.round(item.quantity * 1000) - Math.round(already * 1000)) / 1000;
    const draft = drafts[item.id] ?? remainingQuantityDraft(item.unit, remaining);
    const quantity = draft.text ? readQuantityDraft(draft) : 0;
    // Legacy lines lack a snapshot. The server checks their original sale movements.
    const options: readonly ReturnDisposition[] = item.stockTracked === false ? ["no_restock", "damaged", "waste"] : RETURN_DISPOSITIONS;
    const disposition = options.find(value => value === dispositions[item.id]) ?? options[0];
    return { item, already, remaining, quantity, draft, options, disposition,
      invalid: quantity == null || !fitsReturnQuantity(quantity, item) || quantity > remaining };
  }), [order, returned.data, drafts, dispositions]);
  const detail = useDebouncedValue(reason.trim());
  const needsCustomer = method === "store_credit" && !order.customerId;
  const account = useTicketCustomer(needsCustomer ? customerId : undefined);
  const customer = account.isSuccess && !account.isFetching && account.data?.id === customerId ? account.data : null;
  const input = useMemo<CreateRefundInput | null>(() => {
    if (receiptCheck || !sessionId || !cashierId || !returned.isSuccess || returned.fetchStatus !== "idle" || rows.some(row => row.invalid)
      || (mode === "exchange" && !replacement) || (needsCustomer && !customer)) return null;
    const lines = rows.flatMap(({ item, quantity, disposition }) => quantity ? [{
      orderItemId: item.id, quantity, disposition,
    }] : []);
    return lines.length ? {
      originalOrderId: order.id, cashierId, cashSessionId: sessionId, lines,
      refundMethod: method, reason: detail || undefined, reasonCode, mode,
      customerId: order.customerId ?? (needsCustomer ? customer?.id : undefined),
      exchangeOrderId: mode === "exchange" ? replacement?.id : undefined,
    } : null;
  }, [receiptCheck, sessionId, cashierId, returned.isSuccess, returned.fetchStatus, rows, method, mode, customer, needsCustomer, replacement, order, detail, reasonCode]);
  const settled = useDebouncedValue(input, 120);
  const quote = useQuery({
    queryKey: ["orders", "refund-quote", order.storeId, settled],
    queryFn: ({ signal }) => api.orders.quoteRefund(settled!, signal),
    enabled: !!input && input === settled && detail === reason.trim(),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const current = input && input === settled && detail === reason.trim();
  const result = current && quote.fetchStatus === "idle" && quote.isSuccess ? quote.data : null;
  const review = result ? measuredRefundReview(order, result, locale, t("products.unit.box")) : [];
  const single = order.items.length === 1 && review.length === 1 ? review[0] : undefined;
  const soldLabel = locale === "ar" ? "صافي البيع" : "Sold for";
  const hasCard = result?.payments.some(p => p.method === "card");
  const card = !managerRequired && hasCard;
  const fields = (quote.error as { fields?: Record<string, string[]> } | null)?.fields;
  const error = fields?.restock ? t("orders.restockBlocked") : fields?.reason ? t("orders.alternate")
    : fields?.refundMethod && order.payments.some(p => p.method === "debt") ? t("orders.paidDebt")
    : fields?.customerId || fields?.originalOrderId ? t("orders.refundReview") : t("orders.refundDialog.verify");
  const difference = result?.exchangeDifferenceCents;
  const submit = () => {
    if (!input || !result || submitting) return;
    onSubmit({ ...input, quoteId: result.quoteId }, result);
  };
  // Keep this receipt's drafts mounted but expose no actions until the receipt is current.
  if (receiptCheck) return <Dialog open onOpenChange={open => { if (!open && !submitting) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("history.detail")}</DialogTitle></DialogHeader>
      <QueryState query={receiptCheck} />
    </DialogContent>
  </Dialog>;
  return (
    <Dialog open onOpenChange={open => { if (!open && !submitting) onClose(); }}>
      <DialogContent className="max-w-2xl scroll-py-3 [container-type:inline-size] grid-rows-[auto_1fr_auto] gap-2 [overflow-wrap:anywhere] sm:gap-3 sm:p-5 [@media(max-height:30rem)]:grid-rows-none">
        <DialogHeader className="pe-9">
          <DialogTitle className="max-sm:text-xl">{t("orders.refundDialog.title")} · <bdi dir="ltr" className="num inline-block max-w-full">{order.receiptNumber}</bdi></DialogTitle>
          <DialogDescription>{t("orders.refundDialog.selectItems")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={submitting} className="scroll-soft min-h-24 min-w-0 space-y-3 overflow-y-auto scroll-py-3 px-1 pb-3 sm:space-y-4 [&_[role=combobox]]:scroll-my-2 [@media(max-height:30rem)]:min-h-max [@media(max-height:30rem)]:overflow-visible [@container(max-width:15rem)]:min-h-max [@container(max-width:15rem)]:overflow-visible [@container(max-width:15rem)]:[&_[role=combobox]]:px-1 [@container(max-width:15rem)]:[&_[role=combobox]]:gap-1">
          {!sessionId && <p role="alert">{t("orders.refundDialog.requireSession")}</p>}
          {returned.isError ? <Button variant="outline" onClick={() => void returned.refetch()}>{t("orders.refundDialog.reload")}</Button>
            : returned.isPending ? <p role="status">{t("common.loading")}</p>
            : <>
            {order.items.some(item => item.barcode || item.sku) && <ReceiptScan items={order.items} returned={returned.data}
              disabled={!!submitting || returned.fetchStatus !== "idle"} onLocate={item => {
                setLocated(item);
                if (item) document.getElementById("return-line-" + item.id)?.scrollIntoView?.({ block: "nearest" });
              }} />}
            <div className="divide-y border-b">
              {rows.map(({ item, already, remaining, quantity, draft, invalid, options, disposition }) => {
                const modifiers = item.modifiers.map(m => catalogName(m, locale)).join(" · ");
                const discountReason = item.discount && t(`discount.reason.${item.discount.reasonCode}`);
                const note = item.discount?.reasonCode === "other" ? item.discount.reasonNote : undefined;
                const share = item.discountShare == null
                  ? cents(item.lineDiscount ?? 0) + cents(item.orderDiscountShare ?? 0)
                  : cents(item.discountShare);
                const original = money((cents(item.lineTotal) - share) / 100);
                const name = [stockLabel(catalogName(item, locale), item), modifiers, discountReason, note, soldLabel + " " + original].filter(Boolean).join(" · ");
                const line = result?.lines.find(l => l.orderItemId === item.id);
                const set = (value: QuantityDraft) => setDrafts(old => ({ ...old, [item.id]: value }));
                return <article key={item.id} id={"return-line-" + item.id} aria-current={located === item && remaining > 0 || undefined}
                  className="space-y-3 py-3 first:pt-1 max-sm:last:pb-1 aria-[current=true]:bg-primary-soft aria-[current=true]:ring-2 aria-[current=true]:ring-primary">
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-x-3">
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <div className="text-lg font-bold"><bdi>{catalogName(item, locale)}</bdi></div>
                        {(item.sku || item.barcode) && <bdi dir="ltr" className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">{stockCodes(item)}</bdi>}
                        {modifiers && <div dir="auto" className="text-sm">{modifiers}</div>}
                      </div>
                      {line && <strong className="rounded-xl bg-[hsl(var(--arabi-tint))] px-3 py-2 text-[hsl(var(--arabi-purple))]">{t("orders.return.mode.refund")}{" "}
                        {review.length > 1 && measuredUnit(item.unit) && <><bdi dir="ltr">{formatQuantity(line.quantity, item.unit, locale)}</bdi> · </>}
                        <bdi dir="ltr" className="num">{money(line.amountCents / 100)}</bdi>
                      </strong>}
                    </div>
                    <div className="flex flex-wrap gap-x-2 font-medium">
                      <span>{soldLabel} <bdi dir="ltr" className="num font-bold">{original}</bdi></span>
                      <span>{t("common.quantity")} <bdi dir="ltr">{formatQuantity(item.quantity, item.unit, locale)}</bdi></span>
                      {discountReason && <span>{t("common.discount")} · {discountReason}{note && <> · <bdi>{note}</bdi></>}</span>}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {t("orders.refundDialog.remaining")} <bdi dir="ltr">{formatQuantity(remaining, item.unit, locale)}</bdi>
                      {already > 0 && <> · {t("orders.refundDialog.alreadyRefunded")} <bdi dir="ltr">{formatQuantity(already, item.unit, locale)}</bdi></>}
                      {!!line?.creditedCents && <> · {t("orders.previousCredit")} <bdi dir="ltr">{money(line.creditedCents / 100)}</bdi></>}
                    </div>
                  </div>
                  {/* A refetch can exhaust the balance. Keep an invalid edit accessible until cleared. */}
                  {(remaining > 0 || !!draft.text) && <div className="grid grid-cols-[minmax(0,1fr)_fit-content(50%)] items-end gap-2 [@container(max-width:15rem)]:grid-cols-1 sm:grid-cols-[minmax(0,1fr)_fit-content(30%)_minmax(0,1fr)]">
                    <QuantityInput className="min-h-12 text-lg font-bold" unit={item.unit} value={draft} onValueChange={set} placeholder="0"
                      label={t("common.quantity")} nameDetail={name} aria-invalid={invalid} />
                    <Button variant="ghost" className="min-h-12 whitespace-normal bg-primary-soft px-3 text-primary" aria-label={t("orders.maxReturn") + " · " + name}
                      onClick={() => set(quantityDraft(item.unit, remaining, draft.small))}>{t("orders.maxReturn")}</Button>
                    {!!quantity && <div className="min-w-0 space-y-1 max-sm:col-span-full">
                      <Label htmlFor={"disposition-" + item.id}>{t("orders.disposition")}</Label>
                      <Select value={disposition}
                        onValueChange={value => setDispositions(old => ({ ...old, [item.id]: value as ReturnDisposition }))}>
                        <SelectTrigger id={"disposition-" + item.id} aria-label={t("orders.disposition") + " · " + name}
                          className="h-auto min-h-12 [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
                        <SelectContent>{options.map(key =>
                          <SelectItem key={key} value={key}>{t(`orders.return.disposition.${key}`)}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>}
                  </div>}
                  {quantity != null && invalid && <p role="alert" className="text-sm text-destructive">{t(!fitsReturnQuantity(quantity, item) ? "pos.wholeUnits" : "orders.quantityExceeded")}</p>}
                </article>;
              })}
            </div></>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="reason-code">{t("orders.return.reasonCode")}</Label>
              <Select value={reasonCode} onValueChange={v => setReasonCode(v as ReturnReasonCode)}>
                <SelectTrigger id="reason-code" className="h-auto min-h-12 [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
                <SelectContent>{(["changed_mind", "wrong_item", "damaged", "defective", "quality", "other"] as const).map(key =>
                  <SelectItem key={key} value={key}>{t(`orders.return.reason.${key}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="return-method">{t("orders.refundDialog.refundMethod")}</Label>
              <Select value={method} onValueChange={v => setMethod(v as CreateRefundInput["refundMethod"])}>
                <SelectTrigger id="return-method" className="h-auto min-h-12 [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="original">{t("orders.originalTender")}</SelectItem>
                  {store?.settings?.payments.cashEnabled && order.payments.some(p => p.method === "debt") &&
                    <SelectItem value="cash">{t("pos.cash")}</SelectItem>}
                  {store?.settings?.payments.storeCreditEnabled && <SelectItem value="store_credit">{t("receipt.method.store_credit")}</SelectItem>}
                </SelectContent>
              </Select>
            </div>
          </div>
          {needsCustomer && (customerId && !customer
            ? account.isFetching || account.isPending ? <p role="status">{t("common.loading")}</p>
              : <div role="alert" className="space-y-2 text-sm">
                <p>{t("pos.checkCredit")}</p>
                <Button type="button" variant="outline" onClick={() => setCustomerId(undefined)}>{t("pos.selectCustomer")}</Button>
              </div>
            : <CustomerPicker customer={customer} onChange={c => setCustomerId(c?.id)} />)}
          <div className="space-y-1">
            <Label htmlFor="refund-note">{t("orders.refundDialog.reason")}</Label>
            <Textarea id="refund-note" dir="auto" aria-invalid={!!(current && quote.isError && fields?.reason)} className="min-h-14" rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
          </div>
          <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-muted px-3 py-2 font-medium has-[:checked]:bg-primary-soft">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={mode === "exchange"}
              onChange={event => { setMode(event.target.checked ? "exchange" : "refund"); setReplacement(undefined); }} />
            {t("orders.return.mode.exchange")} · {t("orders.return.replacementReceipt")}
          </label>
          {mode === "exchange" && <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{t("orders.return.exchangeHint")}</p>
            <Label htmlFor="exchange-search">{t("orders.return.replacementReceipt")}</Label>
            <Input id="exchange-search" dir="ltr" value={receiptSearch} onChange={event => { setReceiptSearch(event.target.value); setReplacement(undefined); }}
              aria-label={t("orders.return.replacementReceipt")} placeholder={t("receipt.number")} />
            <Select disabled={searching || !choices?.length} value={replacement?.id ?? ""} onValueChange={id => setReplacement(choices?.find(c => c.id === id))}>
              <SelectTrigger className="h-auto min-h-12 [&>span]:line-clamp-none" aria-label={t("orders.return.replacementPlaceholder")}><SelectValue placeholder={t("orders.return.replacementPlaceholder")} /></SelectTrigger>
              <SelectContent>{choices?.map(c => <SelectItem key={c.id} value={c.id}><bdi dir="ltr">{c.receiptNumber}</bdi> · <bdi dir="ltr">{money(c.total)}</bdi></SelectItem>)}</SelectContent>
            </Select>
            {searching ? <p role="status">{t("common.loading")}</p>
              : candidates.isSuccess && !choices?.length && <p role="status">{t("history.none")}</p>}
            {!searching && candidates.hasNextPage && <Button variant="outline" disabled={candidates.isFetchingNextPage}
              onClick={() => void candidates.fetchNextPage()}>{t("history.more")}</Button>}
            {!searching && candidates.isError && <Button variant="outline" onClick={() => void candidates.refetch()}>{t("common.retry")}</Button>}
          </div>}
        </fieldset>
        <div className="space-y-2 border-t pt-2">
          {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
          {current && quote.isError && <p role="alert" className="text-sm text-destructive">{error} <Button variant="link" onClick={() => void quote.refetch()}>{t("common.retry")}</Button></p>}
          <div aria-live="polite" aria-atomic="true" className="space-y-1">
            {input && !result && !(current && quote.isError) && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
            {result?.customerLabel && <p className="text-sm font-medium [overflow-wrap:anywhere]">
              {t("orders.refundDialog.creditCustomer")} · <bdi>{receiptCustomer(result.customerLabel)}</bdi>
            </p>}
            {difference != null && <div className="mb-1 flex flex-wrap justify-between gap-x-3 text-sm text-muted-foreground">
              <span>{t("orders.replacementRecorded")} · <bdi dir="ltr">{result?.replacementReceiptNumber}</bdi></span>
              {difference === 0 ? <span>{t("orders.exchangeEqual")}</span>
                : <span>{t(difference > 0 ? "orders.exchangeCharge" : "orders.exchangeReturn")} <bdi dir="ltr">{money(Math.abs(difference) / 100)}</bdi></span>}
            </div>}
            {!single && review.length > 0 && <ul tabIndex={0} className="max-h-[16dvh] overflow-y-auto text-sm">
              {review.map(line => <li key={line.id} className="flex flex-wrap justify-between gap-x-2">
                <span><bdi>{line.name}</bdi> · <bdi dir="ltr" className="font-semibold">{line.quantity}</bdi></span>{" "}
                <bdi dir="ltr" className="num">{money(line.amount)}</bdi>
              </li>)}
            </ul>}
            {result?.alternate && <div className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
              <span>{t("orders.originalTender")}</span>
              {alternateSources(result).map(({ method, amount }) => (
                <span key={method}>{t(`receipt.method.${method}`)} <bdi dir="ltr" className="num">{money(amount)}</bdi></span>
              ))}
            </div>}
            <dl className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-muted-foreground">
                <dt>{t("orders.refundDialog.refundTotal")}
                  {single && <> · <bdi dir="ltr" className="font-semibold text-foreground">{single.quantity}</bdi></>}
                </dt>
                <dd><bdi dir="ltr" className="num">{result ? money(result.amountCents / 100) : "—"}</bdi></dd>
              </div>
              {result?.payments.map(part => (
                <div key={part.method} className={`flex flex-wrap items-baseline justify-between gap-x-2 rounded-xl px-3 py-1 font-bold ${part.method === "debt" || part.method === "store_credit"
                  ? "bg-[hsl(var(--arabi-sky))] text-[hsl(var(--arabi-blue))]"
                  : "bg-[hsl(var(--arabi-honey))] text-[hsl(var(--arabi-warn))]"}`}>
                  <dt>{refundDestination[locale][part.method]}</dt>
                  <dd><bdi dir="ltr" className="num text-xl">{money(part.amountCents / 100)}</bdi></dd>
                </div>
              ))}
            </dl>
            {hasCard && <p className="text-sm font-semibold">{locale === "ar" ? "لا تردّ المبلغ قبل مراجعة البطاقة." : "Wait for card review before paying out."}</p>}
            {result?.amountCents === 0 && <p className="text-sm">{t("orders.qtyOnly")}</p>}
          </div>
          <DialogFooter className="flex-row flex-wrap [&>button]:w-auto [&>button]:max-w-full max-sm:[&>button]:grow [&>button]:whitespace-normal [&>button]:leading-normal [&>button]:[overflow-wrap:anywhere]">
            <Button variant="outline" onClick={onClose} disabled={submitting}>{t("common.cancel")}</Button>
            <Button size="lg" variant={managerRequired || card ? "default" : "destructive"} data-testid={card ? "review-card-return" : undefined} onClick={submit} disabled={submitting || !result}>
              {t(managerRequired ? "approval.request" : card ? "cardReturn.review" : "orders.refundDialog.confirm")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
