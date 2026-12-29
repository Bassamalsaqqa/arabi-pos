import { useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Plus } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { CountStatus } from "./CountRow";
import { Button } from "@/components/ui/button";
import { useRecordParam } from "@/hooks/useRecordParam";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { StockCount } from "@/types";
import { CountSheet } from "./CountSheet";
import { NewCountDialog } from "./NewCountDialog";

export default function StockCountsPage() {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const { abilities, selectedStore, register } = useAuth();
  const [id, select] = useRecordParam("count");
  const [adding, setAdding] = useState(false);
  const client = useQueryClient();
  const adjust = abilities.includes("*") || abilities.includes("inventory.adjust");
  const pending = adjust && api.stockCounts.pendingCreate();
  const root = ["stock-counts", selectedStore?.id];
  const history = useInfiniteQuery({
    queryKey: [...root, "summary"], queryFn: ({ pageParam }) => api.stockCounts.page(pageParam),
    initialPageParam: undefined as string | undefined, getNextPageParam: result => result.nextCursor ?? undefined,
    enabled: !id,
  });
  const query = useQuery({
    queryKey: [...root, id], queryFn: () => api.stockCounts.get(id!), enabled: !!id,
    refetchOnWindowFocus: false,
  });
  const saved = (count: StockCount) => {
    client.setQueryData([...root, count.id], count);
    void client.invalidateQueries({ queryKey: [...root, "summary"] });
    setAdding(false);
    if (id !== count.id) select(count.id);
  };
  const rows = history.data?.pages.flatMap(page => page.rows);
  if (id) return <PageContainer>
    {query.data ?
      <CountSheet key={JSON.stringify([id, query.data.status, register?.id])} count={query.data} canAdjust={adjust} onSaved={saved} onClose={() => select()}
        refresh={async () => { await query.refetch({ throwOnError: true }); }} /> :
      <>
        <Button variant="ghost" onClick={() => select()}>{t("count.back")}</Button>
        <QueryState query={query} />
      </>}
  </PageContainer>;
  return <PageContainer>
    <PageHeader title={t("nav.stockCounts")} divider={false} actions={adjust &&
      <Button size="lg" onClick={() => setAdding(true)}>{!pending && <Plus />}{t(pending ? "count.recover" : "count.new")}</Button>} />
    {(history.isPending || history.isError) && <QueryState query={history} />}
    {rows?.length === 0 ? <EmptyState title={t(adjust ? "count.empty" : "count.none")} icon={<ClipboardList className="size-8" />}
      action={adjust ? <Button size="lg" onClick={() => setAdding(true)}>{!pending && <Plus />}{t(pending ? "count.recover" : "count.new")}</Button> : undefined} /> :
      <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
        {rows?.map(count => {
          const pct = count.totalLines > 0 ? Math.min(100, Math.round((count.countedLines / count.totalLines) * 100)) : 0;
          return <li key={count.id}>
            <button className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,42%)] items-center gap-x-3 gap-y-2 p-3.5 text-start [overflow-wrap:anywhere] transition-colors first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring sm:p-4 [@container(min-width:42rem)]:grid-cols-[minmax(0,1fr)_8rem_12rem_8rem] [@container(min-width:42rem)]:gap-4"
              onClick={() => select(count.id)}>
              <bdi className="text-base font-bold [overflow-wrap:anywhere]">{count.name}</bdi>
              <span className="justify-self-end [@container(min-width:42rem)]:justify-self-start"><CountStatus status={count.status} /></span>
              <time className="text-sm text-muted-foreground" dateTime={count.createdAt}>{formatDateTime(count.createdAt, locale, store?.settings?.localization.timezone)}</time>
              <span className="justify-self-end space-y-1 text-end">
                <bdi dir="ltr" className="block font-bold tabular-nums">{count.countedLines} / {count.totalLines}</bdi>
                {count.totalLines > 0 && <span aria-hidden className="block h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                  <span className={`block h-full rounded-full ${pct === 100 ? "bg-[hsl(var(--success))]" : "bg-primary"}`} style={{ width: `${pct}%` }} />
                </span>}
              </span>
            </button>
          </li>;
        })}
      </ul>}
    {history.hasNextPage && <Button variant="outline" className="mt-4 w-full" onClick={() => void history.fetchNextPage()} disabled={history.isFetching}>{t("figures.showMore")}</Button>}
    {adding && <NewCountDialog key={register?.id} onSaved={saved} onClose={() => setAdding(false)} />}
  </PageContainer>;
}
