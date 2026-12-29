import { useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Package, PackageCheck, Plus, RefreshCw, Truck } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { Button } from "@/components/ui/button";
import { useRecordParam } from "@/hooks/useRecordParam";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { InventoryTransfer, InventoryTransferStatus, Store } from "@/types";
import { formatQuantity } from "@/utils/numbers";
import { TransferDecisionDialog, type Decision } from "./TransferDecisionDialog";
import { DraftTransfer, ReceiveTransfer } from "./TransferForms";
import { stockCodes, stockLabel } from "@/utils/catalog";
import { branch, itemName, type EditTransfer } from "./transfer";

function Status({ value }: { value: InventoryTransferStatus }) {
  const { t } = useI18n();
  const label = value === "partially_received" ? "purchase.partial" : value === "resolved" || value === "sent" ? `transfer.${value}` as const : `purchase.${value}` as const;
  return <StatusPill tone={value === "received" || value === "resolved" ? "success" : value === "partially_received" ? "warning" : value === "sent" ? "info" : "neutral"}>
    {t(label)}
  </StatusPill>;
}

export default function InventoryTransfersPage() {
  const { locale, t } = useI18n();
  const { selectedStore } = useAuth();
  const { store } = useStore();
  const [id, select] = useRecordParam("transfer");
  const [adding, setAdding] = useState(false);
  const client = useQueryClient();
  const root = ["inventory-transfers", selectedStore?.id];
  const stores = useQuery({ queryKey: ["auth-stores", selectedStore?.id], queryFn: api.auth.listMyStores });
  const targets = stores.data?.filter(s => s.id !== selectedStore?.id && s.currency === (store ?? selectedStore)?.currency) ?? [];
  const history = useInfiniteQuery({
    queryKey: [...root, "summary"], queryFn: ({ pageParam }) => api.inventoryTransfers.page(pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: page => page.nextCursor ?? undefined, enabled: !id && !adding,
  });
  const detail = useQuery({
    queryKey: [...root, id], queryFn: () => api.inventoryTransfers.get(id!), enabled: !!id, staleTime: 0, refetchOnWindowFocus: false,
  });
  const save = (record: InventoryTransfer) => {
    client.setQueryData([...root, record.id], record);
    void client.invalidateQueries({ queryKey: [...root, "summary"] });
    if (record.sentAt) {
      for (const key of ["products", "stockMovements", "stock-counts", "reports", "daily", "report", "dashboard"]) {
        void client.invalidateQueries({ queryKey: [key] });
      }
    }
    setAdding(false);
    if (record.id !== id) select(record.id);
  };
  if (adding) return <PageContainer><DraftTransfer stores={targets} onSaved={save} onCancel={() => setAdding(false)} /></PageContainer>;
  if (id) return <PageContainer>
    {detail.data ? <TransferDetail key={id} transfer={detail.data} stores={targets} onSaved={save}
      onCancel={() => select()} refresh={() => void detail.refetch()} /> :
      <Button variant="ghost" onClick={() => select()}>{t("nav.inventoryTransfers")}</Button>}
    {(detail.isError || detail.isPending) && <QueryState query={detail} />}
  </PageContainer>;
  const rows = history.data?.pages.flatMap(page => page.rows);
  return <PageContainer>
    <PageHeader title={t("nav.inventoryTransfers")} divider={false} actions={targets.length > 0 &&
      <Button size="lg" onClick={() => setAdding(true)}><Plus />{t("transfer.new")}</Button>} />
    {stores.isError ? <QueryState query={stores} /> : !stores.isPending && !targets.length &&
      <p className="mb-4 text-sm text-muted-foreground">{t("transfer.branches")}</p>}
    {(history.isPending || history.isError) && <QueryState query={history} />}
    {rows?.length === 0 ? <EmptyState title={t("transfer.empty")} icon={<Package className="size-8" />}
      action={targets.length > 0 ? <Button size="lg" onClick={() => setAdding(true)}><Plus />{t("transfer.new")}</Button> : undefined} /> :
      <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
        {rows?.map(row => <li key={row.id}>
          <button className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,42%)] items-center gap-x-3 gap-y-1.5 p-3.5 text-start [overflow-wrap:anywhere] transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring sm:p-4 [@container(min-width:42rem)]:grid-cols-[minmax(0,1fr)_9rem_13rem] [@container(min-width:42rem)]:gap-4"
            onClick={() => select(row.id)}>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="block text-base font-bold">{t(`transfer.${row.direction}`)} <bdi>{branch(row, locale)}</bdi></span>
              <bdi className="num text-sm text-muted-foreground">{row.transferNumber}</bdi>
            </span>
            <span className="justify-self-end [@container(min-width:42rem)]:justify-self-start"><Status value={row.status} /></span>
            <time className="col-span-full text-sm text-muted-foreground [@container(min-width:42rem)]:col-span-1 [@container(min-width:42rem)]:text-end" dateTime={row.createdAt}>
              {formatDateTime(row.createdAt, locale, store?.settings?.localization.timezone)}
            </time>
          </button>
        </li>)}
      </ul>}
    {history.hasNextPage && <Button variant="outline" className="mt-4 w-full" disabled={history.isFetching}
      onClick={() => void history.fetchNextPage()}>{t("figures.showMore")}</Button>}
  </PageContainer>;
}

function TransferDetail({ transfer: latest, stores, onCancel, refresh, onSaved }: EditTransfer & { stores: Store[]; refresh: () => void }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  type Task = Decision | "edit" | "receive";
  const [active, setActive] = useState<{ task: Task; transfer: InventoryTransfer }>();
  const task = active?.task;
  const transfer = active?.transfer ?? latest;
  const setTask = (next?: Task) => setActive(next && { task: next, transfer: latest });
  const edit = { transfer, onCancel: () => { setTask(); refresh(); }, onSaved: (record: InventoryTransfer) => { setTask(undefined); onSaved(record); } };
  if (task === "edit") return <DraftTransfer {...edit} stores={stores} />;
  if (task === "receive") return <ReceiveTransfer {...edit} />;
  const inbound = transfer.direction === "inbound";
  const draft = transfer.status === "draft" && !inbound;
  const open = transfer.status === "sent" || transfer.status === "partially_received";
  const remaining = open && transfer.items.some(item => item.receivableQuantity > 0);
  const rejected = open && transfer.items.some(item => item.rejectedQuantity > 0);
  const matched = transfer.items.every(item => item.destinationMatched);
  const date = (iso: string) => formatDateTime(iso, locale, store?.settings?.localization.timezone);
  const ar = locale === "ar";
  const sourceLabel = branch(transfer, locale, true);
  const destLabel = branch(transfer, locale, false);
  const steps: Array<{ key: string; label: string; active: boolean; done: boolean }> = [
    { key: "draft", label: t("purchase.draft"), active: transfer.status === "draft", done: !!transfer.sentAt },
    { key: "sent", label: t("transfer.sent"), active: open, done: transfer.status === "received" || transfer.status === "resolved" },
    { key: "received", label: t(transfer.status === "resolved" ? "transfer.resolved" : "purchase.received"),
      active: transfer.status === "received" || transfer.status === "resolved", done: transfer.status === "received" || transfer.status === "resolved" },
  ];
  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" onClick={onCancel}><ArrowRight className="ltr:rotate-180" />{t("nav.inventoryTransfers")}</Button>
      <Button size="icon" variant="ghost" aria-label={t("figures.refresh")} onClick={refresh}><RefreshCw /></Button>
    </div>
    <PageHeader title={t(`transfer.${transfer.direction}`) + " " + branch(transfer, locale)}
      subtitle={<><bdi>{transfer.transferNumber}</bdi> · <bdi dir={locale === "ar" ? "rtl" : "ltr"}>{date(transfer.sentAt ?? transfer.createdAt)}</bdi></>} divider={false} actions={<Status value={transfer.status} />} />
    <div className="mb-4 grid gap-3 rounded-2xl bg-card p-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:p-4">
      <div className="rounded-xl bg-muted/45 px-3 py-2.5">
        <span className="block text-sm text-muted-foreground">{ar ? "الفرع المرسِل" : "From branch"}</span>
        <bdi className="text-base font-bold [overflow-wrap:anywhere]">{sourceLabel}</bdi>
      </div>
      <div className="rounded-xl bg-muted/45 px-3 py-2.5">
        <span className="block text-sm text-muted-foreground">{ar ? "الفرع المستلِم" : "To branch"}</span>
        <bdi className="text-base font-bold [overflow-wrap:anywhere]">{destLabel}</bdi>
      </div>
      {transfer.status !== "cancelled" && <ol aria-label={ar ? "مراحل النقل" : "Transfer steps"} className="flex flex-wrap gap-2 sm:col-span-full">
        {steps.map(step => (
          <li key={step.key} className="inline-flex">
            <StatusPill tone={step.done ? "success" : step.active ? "primary" : "neutral"}>{step.label}</StatusPill>
          </li>
        ))}
      </ol>}
    </div>
    {transfer.note && <p className="mb-3 rounded-xl bg-muted/50 px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]"><bdi>{transfer.note}</bdi></p>}
    <div className="mb-4 flex flex-wrap gap-2 empty:hidden [&>button]:whitespace-normal">
      {draft && <>
        <Button disabled={!matched} onClick={() => setTask("send")}><Truck />{t("transfer.send")}</Button>
        <Button variant="secondary" onClick={() => setTask("edit")}>{t("common.edit")}</Button>
        <Button variant="ghost" onClick={() => setTask("cancel")}>{t("transfer.cancel")}</Button>
      </>}
      {remaining && inbound && <Button onClick={() => setTask("receive")}><PackageCheck />{t("transfer.receive")}</Button>}
      {rejected && !inbound && <Button onClick={() => setTask("resolve")}>{t("transfer.resolve")}</Button>}
      {remaining && <Button variant="secondary" onClick={() => setTask("discrepancy")}>{t("transfer.discrepancy")}</Button>}
      {rejected && <p className="w-full rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm font-medium text-[hsl(var(--warning))]">{t("transfer.rejectedHint")}</p>}
    </div>
    <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">{transfer.items.map(item => {
      const quantities = transfer.sentAt ? [
        ["transfer.dispatched", item.sentQuantity], ["transfer.received", item.receivedQuantity], ["transfer.sent", item.inTransitQuantity],
        ["transfer.rejected", item.rejectedQuantity], ["transfer.returned", item.returnedQuantity],
        ["transfer.missing", item.missingQuantity], ["transfer.damaged", item.damagedQuantity],
      ] as const : [["common.quantity", item.requestedQuantity]] as const;
      return <li key={item.id} className="grid min-w-0 grid-cols-1 items-center gap-3 p-3.5 sm:p-4 [@container(min-width:38rem)]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <bdi className="block text-base font-bold">{itemName(item, locale)}</bdi>
          <bdi className="text-sm text-muted-foreground">{stockCodes(item)}</bdi>
          <TransferUnitCost unit={item.unit} cost={item.unitCostSnapshot} rounded={item.costRounded} />
          {draft && !item.destinationMatched && <p className="mt-1 max-w-prose rounded-xl bg-[hsl(var(--destructive-soft))] px-2.5 py-1.5 text-sm font-medium text-destructive">{t("transfer.noMatch")}</p>}
        </div>
        <dl className="grid grid-cols-3 gap-2 rounded-xl bg-muted/40 p-2.5 [overflow-wrap:anywhere] sm:gap-4 [&>div:only-child]:col-span-full [&>div:only-child]:text-end">{quantities.map(([label, value], index) => (index < 3 || value > 0) &&
          <div key={label}><dt className="text-sm text-muted-foreground">{t(label)}</dt>
            <dd className="num font-bold"><bdi>{formatQuantity(value, item.unit, locale)}</bdi></dd>
          </div>)}</dl>
      </li>;
    })}</ul>
    <TransferHistory transfer={transfer} date={date} />
    {task && <TransferDecisionDialog action={task} {...edit} />}
  </>;
}

function TransferHistory({ transfer, date }: { transfer: InventoryTransfer; date: (iso: string) => string }) {
  const { locale, t } = useI18n();
  const events = [
    ...transfer.receipts.map(e => ({ at: e.receivedAt, id: e.id, note: e.note, lines: e.items,
      label: t("transfer.received"), source: false })),
    ...transfer.resolutions.map(e => ({ at: e.createdAt, id: e.id, note: e.reason, lines: [e],
      label: t(`transfer.${e.action}`), source: e.storeId === transfer.sourceStoreId })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!events.length) return null;
  const items = new Map(transfer.items.map(item => [item.id, item]));
  return <section className="mt-6">
    <h2 className="mb-2 text-lg font-bold">{t("transfer.history")}</h2>
    <ol className="divide-y rounded-2xl bg-card">{events.map(event => <li className="space-y-1 p-3.5 [overflow-wrap:anywhere] sm:px-4" key={event.id}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span><strong>{event.label}</strong> · <bdi>{branch(transfer, locale, event.source)}</bdi></span>
        <time className="text-sm text-muted-foreground" dateTime={event.at}>{date(event.at)}</time>
      </div>
      {event.lines.map(line => {
        const item = items.get(line.itemId);
        return item && <p key={item.id}><bdi>{stockLabel(itemName(item, locale), item)}</bdi> × <bdi>{formatQuantity(line.quantity, item.unit, locale)}</bdi></p>;
      })}
      {event.note && <bdi className="block text-muted-foreground">{event.note}</bdi>}
    </li>)}</ol>
  </section>;
}
