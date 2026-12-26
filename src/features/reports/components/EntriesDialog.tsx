import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ReportEntryType } from "@/types";
import type { DateRange } from "@/utils/storeTime";

export function EntriesDialog({ type, from, to, zone, close }: DateRange & {
  type: ReportEntryType;
  zone?: string;
  close: () => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const title = t(({
    expense: "figures.expenses", supplier: "figures.suppliers",
    collection: "figures.collections", cash_collection: "figures.cashCollection",
  } as const)[type]);
  const collection = type === "collection" || type === "cash_collection";
  const target = type === "supplier" ? "/supplier-bills?bill=" : collection ? "/customer-debts?customer=" : "";
  const reversal = t(type === "supplier" ? "ledger.supplierPaymentCorrection"
    : collection ? "ledger.collectionReturn" : "ledger.reversed");
  const list = useInfiniteQuery({
    queryKey: ["reports", "entries", from, to, type],
    queryFn: ({ signal, pageParam }) => api.reports.entries(from, to, type, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const entries = list.data?.pages.flatMap(p => p.rows);
  const total = list.isSuccess && !list.hasNextPage && entries?.length
    ? entries.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100 : null;
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="leading-snug">{title}</DialogTitle>
        <DialogDescription>{formatDate(from, locale)}{to !== from && " – " + formatDate(to, locale)}</DialogDescription>
      </DialogHeader>
      {!entries || (list.isError && !list.isFetchNextPageError) ? <QueryState query={list} /> :
        !entries.length ? <p className="text-muted-foreground">{t("figures.emptyEntries")}</p> :
        <ul className="divide-y border-y">
          {entries.map(entry => {
            const row = <>
              <span className="min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">
                <bdi className="block font-medium">{entry.label || title}</bdi>
                <span className="block text-sm text-muted-foreground">
                  {entry.reversed && (entry.correction ? t("collection.correction") : reversal) + " · "}
                  {entry.method ? t(`expenses.method.${entry.method}`) : t("figures.unknown")}
                  {entry.reference && <> · <bdi>{entry.reference}</bdi></>}
                </span>
                <bdi className="text-sm text-muted-foreground">{formatDateTime(entry.postedAt, locale, zone)}</bdi>
              </span>
              <bdi className="num ms-auto font-semibold">{money(entry.amount)}</bdi>
              {target && <ChevronRight aria-hidden className="size-4 rtl:rotate-180" />}
            </>;
            const layout = "flex flex-wrap items-center gap-x-2 py-3";
            return <li key={entry.id}>{target ? <Link className={layout + " hover:text-primary"} to={target + encodeURIComponent(entry.documentId)}>
              {row}
            </Link> : <div className={layout}>{row}</div>}</li>;
          })}
        </ul>}
      {total !== null && <p className="flex flex-wrap justify-between gap-x-2 font-semibold" role="status">
        <span>{t("common.total")} ({entries?.length})</span><bdi className="num">{money(total)}</bdi>
      </p>}
      {list.isFetchNextPageError && <p role="alert">{t("common.loadError")}</p>}
      {list.hasNextPage && <Button variant="outline" disabled={list.isFetching} onClick={() => void list.fetchNextPage()}>
        {t(list.isFetching ? "common.loading" : list.isFetchNextPageError ? "common.retry" : "figures.showMore")}
      </Button>}
    </DialogContent>
  </Dialog>;
}
