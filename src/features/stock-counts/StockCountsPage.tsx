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
      <Button size="lg" onClick={() => setAdding(true)}><Plus />{t("count.new")}</Button>} />
    {(history.isPending || history.isError) && <QueryState query={history} />}
    {rows?.length === 0 ? <EmptyState title={t(adjust ? "count.empty" : "count.none")} icon={<ClipboardList />} /> :
      <ul className="surface-panel divide-y">
        {rows?.map(count => <li key={count.id}>
          <button className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-2 p-4 text-start hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[1fr_auto_auto_auto] sm:gap-5"
            onClick={() => select(count.id)}>
            <bdi className="font-semibold [overflow-wrap:anywhere]">{count.name}</bdi>
            <CountStatus status={count.status} />
            <time className="text-sm text-muted-foreground" dateTime={count.createdAt}>{formatDateTime(count.createdAt, locale, store?.settings?.localization.timezone)}</time>
            <bdi className="text-end text-sm tabular-nums">{count.countedLines} / {count.totalLines}</bdi>
          </button>
        </li>)}
      </ul>}
    {history.hasNextPage && <Button variant="outline" className="mt-4 w-full" onClick={() => void history.fetchNextPage()} disabled={history.isFetching}>{t("figures.showMore")}</Button>}
    {adding && <NewCountDialog onSaved={saved} onClose={() => setAdding(false)} />}
  </PageContainer>;
}
