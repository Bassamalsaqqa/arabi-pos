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
import type { PurchaseOrder, PurchaseOrderStatus, PurchaseReceipt } from "@/types";
import { DraftPurchase } from "./DraftPurchase";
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

export default function PurchaseOrdersPage() {
  const { t, locale } = useI18n();
  const { selectedStore } = useAuth();
  const { store } = useStore();
  const client = useQueryClient();
  const money = useMoney();
  const [id, select] = useRecordParam("purchase");
  const [adding, setAdding] = useState(false);
  const root = ["purchase-orders", selectedStore?.id];
  const history = useInfiniteQuery({
    queryKey: [...root, "summary"], queryFn: ({ pageParam }) => api.purchaseOrders.page(pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: result => result.nextCursor ?? undefined, enabled: !id && !adding,
  });
  const query = useQuery({
    queryKey: [...root, id], queryFn: () => api.purchaseOrders.get(id!), enabled: !!id, staleTime: 0, refetchOnWindowFocus: false,
  });
  const save = (order: PurchaseOrder) => {
    client.setQueryData([...root, order.id], order);
    void client.invalidateQueries({ queryKey: [...root, "summary"] });
    if (order.receipts.length) {
      for (const key of ["products", "stockMovements", "stock-counts", "bills", "reports", "daily", "report", "dashboard"]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    }
    setAdding(false);
    if (id !== order.id) select(order.id);
  };
  const rows = history.data?.pages.flatMap(page => page.rows);
  if (adding) return <PageContainer><DraftPurchase onSaved={save} onCancel={() => setAdding(false)} /></PageContainer>;
  if (id) return <PageContainer>{query.data
    ? <PurchaseDetail key={id} order={query.data} onSaved={save} refresh={() => void query.refetch()} onCancel={() => select()} />
    : <><Button variant="ghost" onClick={() => select()}>{t("purchase.back")}</Button><QueryState query={query} /></>}
  </PageContainer>;
  return <PageContainer>
    <PageHeader title={t("nav.purchaseOrders")} divider={false} actions={
      <Button size="lg" onClick={() => setAdding(true)}><Plus />{t("purchase.new")}</Button>
    } />
    {(history.isPending || history.isError) && <QueryState query={history} />}
    {rows?.length === 0 ? <EmptyState title={t("purchase.empty")} icon={<PackageCheck />} /> :
      <ul className="surface-panel divide-y">
        {rows?.map(row => <li key={row.id}>
          <button className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-4 text-start hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[minmax(0,1fr)_auto_auto_auto] md:gap-6"
            onClick={() => select(row.id)}>
            <span className="min-w-0 [overflow-wrap:anywhere]"><bdi className="block font-semibold">{row.supplierName}</bdi>
              <bdi className="num text-sm text-muted-foreground">{row.orderNumber}</bdi></span>
            <Status value={row.status} />
            <time className="text-sm text-muted-foreground" dateTime={row.createdAt}>{formatDateTime(row.createdAt, locale, store?.settings?.localization.timezone)}</time>
            <span className="text-end"><span className="block text-sm text-muted-foreground">{t("purchase.estimate")}</span>
              <bdi className="num font-semibold">{money(row.estimatedTotal)}</bdi></span>
          </button>
        </li>)}
      </ul>}
    {history.hasNextPage && <Button variant="outline" className="mt-4 w-full" onClick={() => void history.fetchNextPage()} disabled={history.isFetching}>{t("figures.showMore")}</Button>}
  </PageContainer>;
}

type Task = "draft" | "receive" | "cancel" | "close" | { action: "pay" | "bill" | "return"; receipt: PurchaseReceipt };

function PurchaseDetail({ order: latest, onCancel, onSaved, refresh }: PurchaseEdit & { refresh: () => void }) {
  const { t, locale } = useI18n();
  const [active, setActive] = useState<{ task: Task; order: PurchaseOrder }>();
  const task = active?.task;
  const order = active?.order ?? latest;
  const setTask = (next?: Task) => setActive(next && { task: next, order: latest });
  const [reason, setReason] = useState("");
  const done = () => { setTask(undefined); setReason(""); };
  const edit = { order, onCancel: () => { done(); refresh(); }, onSaved: (updated: PurchaseOrder) => { done(); onSaved(updated); } };
  const post = useMutation({
    mutationFn: (action: "send" | "cancel" | "close") => action === "send"
      ? api.purchaseOrders.send(order.id, order.revision)
      : api.purchaseOrders[action](order.id, order.revision, reason.trim()),
    onSuccess: edit.onSaved,
  });
  if (task === "draft") return <DraftPurchase {...edit} />;
  if (task === "receive") return <ReceivePurchase {...edit} />;
  if (typeof task === "object") {
    if (task.action === "return") return <ReturnPurchase {...edit} receipt={task.receipt} />;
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
    <PageHeader title={order.supplierName} subtitle={order.orderNumber + (order.expectedDate ? " · " + t("purchase.expect") + " " + formatDate(order.expectedDate, locale) : "")}
      actions={<>
        {draft && <Button disabled={post.isPending} onClick={() => post.mutate("send")}>{t("purchase.send")}</Button>}
        {draft && <Button variant="outline" disabled={post.isPending} onClick={() => setTask("draft")}>{t("common.edit")}</Button>}
        {open && <Button onClick={() => setTask("receive")}><PackageCheck />{t("purchase.receive")}</Button>}
        {(draft || open) && <Button variant="ghost" disabled={post.isPending}
          onClick={() => { post.reset(); setTask(order.status === "partial" ? "close" : "cancel"); }}>
          {t(order.status === "partial" ? "purchase.close" : "purchase.cancel")}</Button>}
      </>} />
    {post.error && !task && <p role="alert" className="text-destructive">{t(purchaseError(post.error))}</p>}
    <OrderHistory order={order} onReturn={receipt => setTask({ action: "return", receipt })}
      onPay={receipt => setTask({ action: "pay", receipt })} onLink={receipt => setTask({ action: "bill", receipt })} />
    {typeof task === "object" && task.action === "pay" && task.receipt.bill && <BillPayment
      bill={{ id: task.receipt.bill.id, supplierId: order.supplierId, supplierName: order.supplierName, invoiceNumber: task.receipt.supplierInvoiceNumber }} onClose={done} />}
    {(task === "close" || task === "cancel") && <Dialog open onOpenChange={open => !open && !post.isPending && done()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{t(closing ? "purchase.close" : "purchase.cancel")}</DialogTitle>
          <DialogDescription>{order.supplierName} · {order.orderNumber}<br />{t(closing ? "purchase.closeNote" : "purchase.cancelNote")}</DialogDescription>
        </DialogHeader>
        <label>{t("products.adjust.reason")}<Input required maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {post.error && <p role="alert" className="text-destructive">{t(purchaseError(post.error))}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={done} disabled={post.isPending}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={() => post.mutate(task)} disabled={post.isPending || !reason.trim()}>{t("common.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
