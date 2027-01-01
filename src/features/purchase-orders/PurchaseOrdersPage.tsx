import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, PackageCheck, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { BillPayment } from "@/features/supplier-bills/components/BillPayment";
import { useRecordParam } from "@/hooks/useRecordParam";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Pending } from "@/services/pendingDocument";
import type { PurchaseOrder, PurchaseOrderStatus, PurchaseReceipt, PurchaseReceiptInput, SupplierReturnInput } from "@/types";
import { DraftPurchase } from "./DraftPurchase";
import { InterruptedDelivery, PurchaseUnavailable } from "./InterruptedDelivery";
import { MatchBill } from "./MatchBill";
import { OrderHistory } from "./OrderHistory";
import { ReceivePurchase } from "./ReceivePurchase";
import { ReturnPurchase } from "./ReturnPurchase";
import { purchaseError, type PurchaseEdit } from "./purchase";

function Status({ value }: { value: PurchaseOrderStatus }) {
  const { t } = useI18n();
  return <StatusPill tone={value === "received" ? "success" : value === "partial" ? "warning" : value === "sent" ? "info" : "neutral"}>
    {t(`purchase.${value}`)}
  </StatusPill>;
}

function PendingNotice({ id }: { id: string }) {
  const { t } = useI18n();
  const pending = api.purchaseOrders.pendingReceipt(id) || api.purchaseOrders.pendingReturn(id);
  return pending && <span className="mt-1 block">
    <StatusPill tone={pending === "unavailable" ? "danger" : "warning"}>
      {t(pending === "unavailable" ? "ledger.entryUnavailable" : "ledger.entryPending")}
    </StatusPill>
  </span>;
}

export default function PurchaseOrdersPage() {
  const { tenant, selectedStore, user, register } = useAuth();
  return <Orders key={JSON.stringify([tenant?.id, selectedStore?.id, user?.id, register?.id])} />;
}

function Orders() {
  const { t, locale } = useI18n();
  const { selectedStore } = useAuth();
  const { store } = useStore();
  const client = useQueryClient();
  const money = useMoney();
  const [id, select] = useRecordParam("purchase");
  const [adding, setAdding] = useState<"order" | "delivery">();
  const [delivery, setDelivery] = useState<PurchaseOrder>();
  const [reviewed, setReviewed] = useState<string[]>();
  const root = ["purchase-orders", selectedStore?.id];
  const history = useInfiniteQuery({
    queryKey: [...root, "summary"], queryFn: ({ pageParam }) => api.purchaseOrders.page(pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: result => result.nextCursor ?? undefined, enabled: !id && !adding,
  });
  const query = useQuery({
    queryKey: [...root, id], queryFn: () => api.purchaseOrders.get(id!), enabled: !!id, staleTime: 0, refetchOnWindowFocus: false,
  });
  const save = (order: PurchaseOrder, reviewedItemIds?: string[]) => {
    setReviewed(reviewedItemIds);
    client.setQueryData([...root, order.id], order);
    void client.invalidateQueries({ queryKey: [...root, "summary"] });
    if (order.receipts.length) {
      for (const key of ["products", "stockMovements", "stock-counts", "bills", "reports", "daily", "report", "dashboard"]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    }
    setAdding(undefined);
    setDelivery(undefined);
    if (id !== order.id) select(order.id);
  };
  const rows = history.data?.pages.flatMap(page => page.rows);
  if (delivery) return <PageContainer><ReceivePurchase order={delivery} reviewed={reviewed}
    onSaved={save} onCancel={() => save(delivery, reviewed)} /></PageContainer>;
  if (adding) return <PageContainer><DraftPurchase direct={adding === "delivery"} onSaved={(order, ids) => {
    // A replay can return a newer order. Show its current state for review.
    if (adding !== "delivery" || order.status !== "draft" || order.revision !== 1 || recovery(order)) return save(order, ids);
    setReviewed(ids);
    setDelivery(order);
    void client.invalidateQueries({ queryKey: [...root, "summary"] });
  }} onCancel={() => setAdding(undefined)} /></PageContainer>;
  if (id && query.data && (query.data.id !== id || query.data.storeId !== selectedStore?.id)) {
    return <PageContainer><PurchaseUnavailable onCancel={() => select()} /></PageContainer>;
  }
  // Don't start a retry from the cached lines while the opening GET can still
  // replace them or overwrite the result of the POST.
  const checkingReceipt = id && query.data && query.isFetching && !query.isFetchedAfterMount && api.purchaseOrders.pendingReceipt(id);
  if (id) return <PageContainer>{query.data && !checkingReceipt
    ? <PurchaseDetail key={id} order={query.data} reviewed={reviewed} onSaved={save} refresh={() => void query.refetch()} onCancel={() => select()} />
    : <><Button variant="ghost" onClick={() => select()}>{t("purchase.back")}</Button><QueryState query={query} /></>}
  </PageContainer>;
  return <PageContainer>
    <PageHeader title={t("nav.purchaseOrders")} divider={false} actions={
      <>
        <Button size="lg" onClick={() => setAdding("order")}><Plus />{t("purchase.new")}</Button>
        <Button variant="secondary" size="lg" className="h-auto min-h-12 whitespace-normal" onClick={() => setAdding("delivery")}><PackageCheck />{t("purchase.direct")}</Button>
      </>
    } />
    {(history.isPending || history.isError) && <QueryState query={history} />}
    {rows?.length === 0 ? <EmptyState title={t("purchase.empty")} icon={<PackageCheck className="size-8" />} /> :
      <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
        {rows?.map(row => <li key={row.id}>
          <button className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,42%)] items-center gap-x-3 gap-y-1.5 p-3.5 text-start [overflow-wrap:anywhere] transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring sm:p-4 [@container(min-width:42rem)]:grid-cols-[minmax(0,1fr)_8rem_12rem_9rem] [@container(min-width:42rem)]:gap-4"
            onClick={() => select(row.id)}>
            <span className="min-w-0 [overflow-wrap:anywhere]"><bdi className="block text-base font-bold">{row.supplierName}</bdi>
              <bdi className="num text-sm text-muted-foreground">{row.orderNumber}</bdi>
              <PendingNotice id={row.id} />
            </span>
            <span className="justify-self-end [@container(min-width:42rem)]:justify-self-start"><Status value={row.status} /></span>
            <time className="text-sm text-muted-foreground" dateTime={row.createdAt}>{formatDateTime(row.createdAt, locale, store?.settings?.localization.timezone)}</time>
            <span className="text-end"><span className="block text-sm text-muted-foreground">{t("purchase.estimate")}</span>
              <bdi className="num text-base font-bold">{money(row.estimatedTotal)}</bdi></span>
          </button>
        </li>)}
      </ul>}
    {history.hasNextPage && <Button variant="outline" className="mt-4 w-full" onClick={() => void history.fetchNextPage()} disabled={history.isFetching}>{t("figures.showMore")}</Button>}
  </PageContainer>;
}

type Task = "draft" | "cancel" | "close" | "unavailable" | { action: "pay" | "bill"; receipt: PurchaseReceipt }
  | { action: "receive"; saved?: Pending<PurchaseReceiptInput> }
  | { action: "retryDelivery"; saved: Pending<PurchaseReceiptInput> }
  | { action: "return"; receipt: PurchaseReceipt; saved?: Pending<SupplierReturnInput> };

function recovery(order: PurchaseOrder): Task | undefined {
  const receipt = api.purchaseOrders.pendingReceipt(order.id);
  const returned = api.purchaseOrders.pendingReturn(order.id);
  if (receipt === "unavailable" || returned === "unavailable") return "unavailable";
  // An acknowledged last line can remove both normal entry points. Locate the
  // original source by line identity, independent of today's returnable quantity.
  if (receipt && (!returned || receipt.body.expectedRevision <= returned.body.expectedRevision)) {
    const { body } = receipt;
    if (body.items.every(row => order.items.some(item => item.id === row.itemId))) return { action: "receive", saved: receipt };
    // Editing a draft can replace every line and the supplier. Never reconstruct
    // the original direct delivery from the replacement items.
    return body.directDelivery && Number.isSafeInteger(order.revision) && order.revision > body.expectedRevision
      ? { action: "retryDelivery", saved: receipt } : "unavailable";
  }
  if (returned) {
    const source = order.receipts.find(r => returned.body.items.every(row =>
      r.items.some(line => line.id === row.receiptItemId && line.itemId === row.itemId)));
    return source ? { action: "return", receipt: source, saved: returned } : "unavailable";
  }
}

function nextTask(order: PurchaseOrder, next?: Task) {
  const task = recovery(order) ?? next;
  return task && { task, order };
}

function PurchaseDetail({ order: latest, onCancel, onSaved, refresh, reviewed }: PurchaseEdit & { refresh: () => void; reviewed?: string[] }) {
  const { t, locale } = useI18n();
  const [active, setActive] = useState(() => nextTask(latest));
  const task = active?.task;
  const order = active?.order ?? latest;
  const setTask = (next: Task) => setActive(nextTask(latest, next));
  const [reason, setReason] = useState("");
  const done = () => { setActive(undefined); setReason(""); };
  const edit = {
    order,
    onCancel: () => {
      if (recovery(order)) return onCancel();
      done();
      refresh();
    },
    onSaved: (updated: PurchaseOrder, reviewedItemIds?: string[]) => {
      setActive(nextTask(updated));
      setReason("");
      onSaved(updated, reviewedItemIds);
    },
  };
  const post = useMutation({
    mutationFn: (action: "send" | "cancel" | "close") => action === "send"
      ? api.purchaseOrders.send(order.id, order.revision, reviewed?.filter(id => order.items.some(item => item.id === id)))
      : api.purchaseOrders[action](order.id, order.revision, reason.trim()),
    onSuccess: updated => edit.onSaved(updated),
    onError: error => { if (purchaseError(error) === "purchase.costChanged") setTask("draft"); },
  });
  if (task === "draft") return <DraftPurchase {...edit} review={purchaseError(post.error) === "purchase.costChanged"}
    onSaved={(updated, ids) => { post.reset(); edit.onSaved(updated, ids); }} />;
  if (task === "unavailable") return <PurchaseUnavailable onCancel={onCancel} />;
  if (typeof task === "object") {
    if (task.action === "retryDelivery") return <InterruptedDelivery key={task.saved.key} {...edit}
      saved={task.saved} onCancel={onCancel} onReview={edit.onCancel} />;
    if (task.action === "receive") return <ReceivePurchase key={task.saved?.key} {...edit} initial={task.saved} reviewed={reviewed} />;
    if (task.action === "return") return <ReturnPurchase key={task.saved?.key} {...edit} receipt={task.receipt} initial={task.saved} />;
    if (task.action === "bill") return <MatchBill {...edit} receipt={task.receipt} />;
  }
  const draft = order.status === "draft";
  const open = order.status === "sent" || order.status === "partial";
  const closing = task === "close";
  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" size="sm" onClick={onCancel} disabled={post.isPending}><ArrowRight className="ltr:rotate-180" />{t("purchase.back")}</Button>
      <div className="flex items-center gap-1"><Status value={order.status} />
        <Button size="icon" variant="ghost" disabled={post.isPending} onClick={refresh} aria-label={t("drawer.refresh")}><RefreshCw /></Button></div>
    </div>
    <PageHeader divider={false} title={order.supplierName} subtitle={order.orderNumber + (order.expectedDate ? " · " + t("purchase.expect") + " " + formatDate(order.expectedDate, locale) : "")}
      actions={<>
        {draft && <Button disabled={post.isPending} onClick={() => post.mutate("send")}>{t("purchase.send")}</Button>}
        {draft && <Button variant="secondary" disabled={post.isPending} onClick={() => setTask("draft")}>{t("common.edit")}</Button>}
        {draft && <Button variant="secondary" disabled={post.isPending} onClick={() => setTask({ action: "receive" })}>{t("purchase.checkDelivery")}</Button>}
        {open && <Button onClick={() => setTask({ action: "receive" })}><PackageCheck />{t("purchase.receive")}</Button>}
        {(draft || open) && <Button variant="ghost" disabled={post.isPending}
          onClick={() => { post.reset(); setTask(order.status === "partial" ? "close" : "cancel"); }}>
          {t(order.status === "partial" ? "purchase.close" : "purchase.cancel")}</Button>}
      </>} />
    {post.error && !task && <p role="alert" className="mb-3 rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(purchaseError(post.error))}</p>}
    <OrderHistory order={order} onReturn={receipt => setTask({ action: "return", receipt })}
      onPay={receipt => setTask({ action: "pay", receipt })} onLink={receipt => setTask({ action: "bill", receipt })} />
    {typeof task === "object" && task.action === "pay" && task.receipt.bill && <BillPayment
      bill={{ id: task.receipt.bill.id, supplierId: order.supplierId, supplierName: order.supplierName, invoiceNumber: task.receipt.supplierInvoiceNumber }} onClose={done} />}
    {(task === "close" || task === "cancel") && <Dialog open onOpenChange={open => !open && !post.isPending && done()}>
      <DialogContent className="max-w-md rounded-3xl [overflow-wrap:anywhere]">
        <DialogHeader><DialogTitle>{t(closing ? "purchase.close" : "purchase.cancel")}</DialogTitle>
          <DialogDescription><bdi>{order.supplierName}</bdi> · <bdi>{order.orderNumber}</bdi><br />{t(closing ? "purchase.closeNote" : "purchase.cancelNote")}</DialogDescription>
        </DialogHeader>
        <label className="grid gap-1.5 text-sm font-medium">{t("products.adjust.reason")}<Input dir="auto" required maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {post.error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(purchaseError(post.error))}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={done} disabled={post.isPending}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={() => post.mutate(task)} disabled={post.isPending || !reason.trim()}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
