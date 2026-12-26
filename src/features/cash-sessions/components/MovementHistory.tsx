import { useLayoutEffect, useRef } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CashDrawerEvent } from "@/types";
import { manualLabels } from "../movements";

export function MovementHistory({ id, manual, onClose }: { id: string; manual: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { selectedStore, user } = useAuth();
  const title = t(manual ? "drawer.manual" : "drawer.history");
  const client = useQueryClient();
  const queryKey = ["session", "movements", selectedStore?.id, user?.id, id, manual];
  const history = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) => api.cashSessions.eventPage(id, manual, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    maxPages: 3, staleTime: 0, gcTime: 0, retry: false,
  });
  const pages = history.data?.pages;
  const lastPage = useRef<HTMLDivElement>(null);
  const requested = useRef<string | null>(null);
  const params = history.data?.pageParams;
  useLayoutEffect(() => {
    if (requested.current && params?.[params.length - 1] === requested.current) {
      requested.current = null;
      lastPage.current?.focus({ preventScroll: true });
      lastPage.current?.scrollIntoView({ block: "start" });
    }
  }, [params]);
  const more = () => {
    requested.current = pages?.[pages.length - 1].nextCursor ?? null;
    void history.fetchNextPage({ cancelRefetch: false });
  };
  // Never leave a previously visible page on screen after access is lost.
  const retryMore = history.isFetchNextPageError && history.error instanceof ApiError &&
    (history.error.status === 0 || history.error.status >= 500);
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent className="grid-rows-[auto_minmax(5rem,1fr)]">
      <DialogHeader><DialogTitle className="leading-snug">{title}</DialogTitle></DialogHeader>
      {!pages || (history.isError && !retryMore) ? <QueryState query={history} /> :
        !pages[0].rows.length ? <p role="status" className="py-4 text-muted-foreground">{t(manual ? "drawer.emptyManual" : "common.empty")}</p> :
        <div className="scroll-soft min-w-0 overflow-y-auto" role="region" aria-label={title} tabIndex={0}>
          {!!params?.[0] && <Button variant="outline" className="w-full" disabled={history.isFetching}
            onClick={() => void client.resetQueries({ queryKey, exact: true })}>{t("figures.refresh")}</Button>}
          {pages.map((page, index) => <div key={page.rows[0]?.id ?? "empty"} tabIndex={-1}
            ref={index === pages.length - 1 ? lastPage : undefined} className="border-b focus-visible:outline-offset-[-2px]">
            <MovementRows events={page.rows} />
          </div>)}
          {retryMore && <p role="alert" className="py-2">{t("common.loadError")}</p>}
          {history.hasNextPage && <Button className="mt-2 w-full" variant="outline" disabled={history.isFetching} onClick={more}>
            {t(history.isFetching ? "common.loading" : retryMore ? "common.retry" : "figures.showMore")}
          </Button>}
        </div>}
    </DialogContent>
  </Dialog>;
}

export function MovementRows({ events }: { events: CashDrawerEvent[] }) {
  const { store } = useStore();
  const { t, locale } = useI18n();
  const money = useMoney();
  const labels = {
    opening_float: t("session.openingFloat"), sale: t("session.cashSales"), refund: t("ledger.returns"),
    void: locale === "ar" ? "إلغاء بيع" : "Voided sale", expense: t("expenses.title"),
    supplier_payment: t("ledger.paidToSuppliers"), supplier_payment_reversal: t("ledger.supplierPaymentCorrection"),
    collection: t("ledger.collection"), collection_reversal: t("ledger.collectionReturn"),
    collection_correction: t("collection.correction"),
    pay_in: t(manualLabels.pay_in), pay_out: t(manualLabels.pay_out),
    safe_drop: t(manualLabels.safe_drop), correction: t(manualLabels.correction),
  };
  return <ol className="min-w-0 divide-y text-sm [overflow-wrap:anywhere]">
    {events.map(e => <li key={e.id} className="space-y-1 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-semibold">
        <span>{labels[e.type]}</span>
        <bdi className="num text-base" dir="ltr">
          {e.type === "supplier_payment_reversal" && e.amount > 0 && "+"}{money(e.amount)}
        </bdi>
      </div>
      <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        <ReceiptDateTime iso={e.createdAt} timeZone={store?.settings?.localization.timezone} />
        {e.createdByName && <bdi>{e.createdByName}</bdi>}
        {e.approvedByUserId && <span>{t("drawer.approver")} <bdi>{e.approvedByName || e.approvedByUserId.slice(-8)}</bdi></span>}
      </div>
      {(e.reasonNote || (e.sourceType === "manual" && e.reasonCode)) &&
        <p dir="auto" className="whitespace-pre-wrap">{[e.sourceType === "manual" && e.reasonCode, e.reasonNote].filter(Boolean).join(" · ")}</p>}
    </li>)}
  </ol>;
}
