import { useInfiniteQuery } from "@tanstack/react-query";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ReportEntryType } from "@/types";
import type { DateRange } from "@/utils/storeTime";
import { ReportRow } from "./ReportRow";

export function EntriesDialog({
  type,
  from,
  to,
  zone,
  close,
}: DateRange & {
  type: ReportEntryType;
  zone?: string;
  close: () => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const { abilities } = useAuth();
  const title = t(
    (
      {
        expense: "figures.expenses",
        supplier: "figures.suppliers",
        collection: "figures.collections",
        cash_collection: "figures.cashCollection",
      } as const
    )[type],
  );
  const collection = type === "collection" || type === "cash_collection";
  const target =
    type === "supplier" && hasAbility(abilities, "bills.pay")
      ? "/supplier-bills?bill="
      : collection && hasAbility(abilities, "pos.sell")
        ? "/customer-debts?customer="
        : "";
  const reversal = t(
    type === "supplier"
      ? "ledger.supplierPaymentCorrection"
      : collection
        ? "ledger.collectionReturn"
        : "ledger.reversed",
  );
  const list = useInfiniteQuery({
    queryKey: ["reports", "entries", from, to, type],
    queryFn: ({ signal, pageParam }) =>
      api.reports.entries(from, to, type, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const entries = list.data?.pages.flatMap((p) => p.rows);
  const total =
    list.isSuccess && !list.hasNextPage && entries?.length
      ? entries.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100
      : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="rounded-3xl [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle className="leading-snug">{title}</DialogTitle>
          <DialogDescription>
            {formatDate(from, locale)}
            {to !== from && " – " + formatDate(to, locale)}
          </DialogDescription>
        </DialogHeader>
        {!entries || (list.isError && !list.isFetchNextPageError) ? (
          <QueryState query={list} />
        ) : !entries.length ? (
          <p className="py-4 text-sm text-muted-foreground">{t("figures.emptyEntries")}</p>
        ) : (
          <ul className="divide-y border-y">
            {entries.map((entry) => (
              <ReportRow
                key={entry.id}
                value={money(entry.amount)}
                valueTone={entry.amount < 0 ? "negative" : "default"}
                to={target ? target + encodeURIComponent(entry.documentId) : undefined}
                label={
                  <>
                    <bdi className="block font-semibold">{entry.label || title}</bdi>
                    <span className="block text-sm text-muted-foreground">
                      {entry.reversed &&
                        (entry.correction ? t("collection.correction") : reversal) + " · "}
                      {entry.method ? t(`expenses.method.${entry.method}`) : t("figures.unknown")}
                      {entry.reference && (
                        <>
                          {" "}
                          · <bdi>{entry.reference}</bdi>
                        </>
                      )}
                    </span>
                    {zone && (
                      <bdi className="text-sm text-muted-foreground">
                        {formatDateTime(entry.postedAt, locale, zone)}
                      </bdi>
                    )}
                  </>
                }
              />
            ))}
          </ul>
        )}
        {total !== null && (
          <p
            className="flex flex-wrap justify-between gap-x-2 rounded-xl bg-muted px-4 py-3 font-bold"
            role="status"
          >
            <span>
              {t("common.total")} ({entries?.length})
            </span>
            <bdi dir="ltr" className="money num">
              {money(total)}
            </bdi>
          </p>
        )}
        {list.isFetchNextPageError && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {t("common.loadError")}
          </p>
        )}
        {list.hasNextPage && (
          <Button
            variant="outline"
            className="min-h-11 rounded-xl font-semibold"
            disabled={list.isFetching}
            onClick={() => void list.fetchNextPage()}
          >
            {t(
              list.isFetching
                ? "common.loading"
                : list.isFetchNextPageError
                  ? "common.retry"
                  : "figures.showMore",
            )}
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
