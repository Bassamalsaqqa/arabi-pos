import { useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ListFilter, ReceiptText, Search, X } from "lucide-react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { BusinessDates } from "@/components/BusinessDates";
import { toWesternDigits } from "@/utils/numbers";
import { isRangeValid, periodDates, type DateRange, type Period } from "@/utils/storeTime";
import { CsvExport } from "@/components/CsvExport";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useMoney } from "@/hooks/useMoney";
import { formatDate, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ReceiptFilters } from "@/types";
import { ReceiptActions } from "./components/ReceiptActions";
import { ReceiptList, type ReceiptAction } from "./components/ReceiptList";
import { receiptFilters } from "./receiptLinks";

export default function OrdersPage() {
  const [params, setParams] = useSearchParams();
  // Clearing a report link remounts History. Keep All dates for that entry only.
  return <History key={params.toString()} initial={receiptFilters(params)}
    clear={() => setParams({}, { replace: true, state: { allDates: true } })} />;
}

function History({ initial, clear }: { initial: ReceiptFilters; clear: () => void }) {
  const { t, locale } = useI18n();
  const { abilities, restricted } = useAuth();
  const { zone, day: today } = useBusinessDay();
  const money = useMoney();
  const { state } = useLocation();
  const searchInput = useRef<HTMLInputElement>(null);
  const linked = Object.keys(initial).length > 0;
  const partial = !!(initial.categoryId || initial.productId);
  const [period, setPeriod] = useState<Period>(
    initial.from && initial.to ? "custom" : linked || state?.allDates ? "all" : "today",
  );
  const [custom, setRange] = useState<DateRange>();
  const range = custom ?? { from: initial.from ?? today, to: initial.to ?? today };
  const [search, setSearch] = useState("");
  const [showFilters, toggle] = useState(false);
  const [status, setStatus] = useState(initial.status);
  const [method, setMethod] = useState(initial.method);
  const [selection, setSelection] = useState<ReceiptAction>();
  const [submitted, setSubmitted] = useState(false);
  const term = search.trim();
  const western = toWesternDigits(term);
  // Sale and refund sequences are padded to at least six digits.
  const complete = /^RF?-\d{6,}$/i.test(western);
  const query = complete ? western.toUpperCase() : term;
  const settled = useDebouncedValue(query);
  const searchReady = !query || complete || submitted || query === settled;
  const valid = period !== "custom" || isRangeValid(range);
  const waiting = period === "today" && !today;
  const dates = periodDates(period, today, range);
  const filters: ReceiptFilters = { ...initial, from: period === "all" ? undefined : dates.from,
    to: period === "all" ? undefined : dates.to, search: query, status, method };
  const list = useInfiniteQuery({
    // Leave the previous request immediately without caching each partial keystroke.
    queryKey: ["orders", "history", searchReady ? filters : null],
    queryFn: ({ pageParam, signal }) => api.orders.page(filters, pageParam, signal),
    initialPageParam: undefined as string | undefined, getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: !waiting && valid && searchReady, staleTime: 0,
  });
  const shift = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, staleTime: 0 });
  const sessionId = shift.isSuccess ? shift.data?.id : undefined;
  const rows = list.data?.pages.flatMap(page => page.rows) ?? [];
  const totals = list.data?.pages[0].control;
  const canExport = hasAbility(abilities, "reports.read");
  const canSell = !restricted && hasAbility(abilities, "pos.sell");
  const reset = () => {
    setStatus(undefined);
    setMethod(undefined);
    setSearch("");
    setSubmitted(false);
    setPeriod("all");
    toggle(false);
    if (linked) clear();
  };
  const filterLabels = [
    initial.kind && t(({ sale: "figures.sales", return: "reports.refunds", discount: "pos.discount", posted: "history.fromReport" } as const)[initial.kind]),
    method && t(`receipt.method.${method}`), status && t(`orders.status.${status}`),
  ].filter(Boolean);
  const hasSummary = !!(status || method || initial.kind || partial || initial.id ||
    initial.cashierId || initial.customerId || initial.sessionId);
  const filtered = hasSummary || !!query || period !== "all";
  // A visible filter summary already has its own reset.
  const emptyAction = hasSummary ? undefined
    : filtered ? <Button variant="outline" onClick={reset}>{t(query ? "history.clear" : "history.showAll")}</Button>
    : canSell && shift.isSuccess && <Button asChild>
      {sessionId ? <Link to="/pos">{t("history.openPos")}</Link> : <Link to="/cash-sessions">{t("session.open")}</Link>}
    </Button>;
  return <PageContainer>
    <PageHeader title={t("orders.title")} subtitle={linked && hasSummary && valid && !waiting && period !== "all"
      ? [formatDate(dates.from, locale), dates.to !== dates.from && formatDate(dates.to, locale)].filter(Boolean).join(" – ") : undefined}
      actions={canExport && <CsvExport choices={[{ label: t("orders.title"), download: () => api.orders.csv(filters) }]}
        disabled={!valid || !searchReady || list.isError || !rows.length || list.isFetching} />} />
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl sm:bg-card sm:p-4">
      <div className="relative min-w-0 flex-[1_1_14rem]">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input ref={searchInput} type="search" data-barcode="" value={search} autoComplete="off" maxLength={180}
          onChange={e => { setSearch(e.target.value); setSubmitted(false); }}
          onKeyDown={e => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            setSubmitted(true);
          }}
          placeholder={t("orders.searchHint")} aria-label={t("orders.searchPlaceholder")} className="h-12 bg-muted pe-3 ps-10 text-base" />
      </div>
      {(!linked || !hasSummary || showFilters) && <BusinessDates period={period}
        options={today || (initial.from && initial.to) ? ["today", "all", "custom"] : ["today", "all"]}
        range={range} onChange={setRange} onPeriod={setPeriod} />}
      <Button variant="ghost" className="min-h-12 bg-muted aria-expanded:bg-primary-soft aria-expanded:text-primary" onClick={() => toggle(!showFilters)} aria-expanded={showFilters}><ListFilter />{t("history.filters")}</Button>
      {showFilters && <div className="grid min-w-0 flex-1 basis-full grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
        <Select value={status ?? "any"} onValueChange={value => setStatus(value === "any" ? undefined : value as ReceiptFilters["status"])}>
          <SelectTrigger className="h-auto min-h-12 bg-muted [&>span]:line-clamp-none" aria-label={t("history.status")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">{t("history.status")} · {t("orders.filter.all")}</SelectItem>
            {(["completed","partially_refunded","refunded","voided"] as const).map(key =>
              <SelectItem key={key} value={key}>{t(`orders.status.${key}`)}</SelectItem>)}
          </SelectContent>
        </Select>
        {!partial && <Select value={method ?? "any"} onValueChange={value => setMethod(value === "any" ? undefined : value as ReceiptFilters["method"])}>
          <SelectTrigger className="h-auto min-h-12 bg-muted [&>span]:line-clamp-none" aria-label={t("history.method")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="any">{t("history.method")} · {t("orders.filter.all")}</SelectItem>
            {(["cash","card","store_credit","debt"] as const).map(key =>
              <SelectItem value={key} key={key}>{t(`receipt.method.${key}`)}</SelectItem>)}
          </SelectContent>
        </Select>}
      </div>}
      {hasSummary && <div className="flex basis-full flex-wrap items-center gap-x-3 text-sm">
        <span className="font-semibold">{filterLabels.join(" · ") || t("history.fromReport")}</span>
        <Button size="sm" variant="ghost" onClick={reset}><X />{t("history.clear")}</Button>
      </div>}
    </div>
    {shift.isError ? <QueryState query={shift} /> : canSell && rows.length > 0 && shift.isSuccess && !shift.data && <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 rounded-xl bg-[hsl(var(--arabi-honey))] px-4 py-2 font-medium text-[hsl(var(--arabi-warn))]">
      {t("history.needSession")}<Button asChild variant="link" className="text-current underline"><Link to="/cash-sessions">{t("session.open")}</Link></Button>
    </div>}
    {valid && (list.isPending || !searchReady || (list.isError && !list.isFetchNextPageError) ? <QueryState query={list} /> : !rows.length
      ? <EmptyState title={t(filtered ? "history.none" : "history.empty")} icon={<ReceiptText />} action={emptyAction} />
      : <>
        {canExport && totals && <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 px-1 font-medium text-muted-foreground">
          <span>{t("history.results", { count: totals.receipts })}</span>
          <span>{t("history.matched")} <bdi dir="ltr" className="num text-xl font-bold text-foreground">{money(totals.matchedAmount)}</bdi></span>
        </div>}
        <ReceiptList rows={rows} zone={zone} sessionId={sessionId} choose={setSelection}
          showMatch={!!method || partial || !!initial.kind} />
        {list.isFetchNextPageError && <p role="alert">{t("common.loadError")}</p>}
        {list.hasNextPage && <Button className="mt-4 w-full" variant="outline" disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}>{t(list.isFetchingNextPage ? "common.loading" : list.isFetchNextPageError ? "common.retry" : "history.more")}</Button>}
      </>)}
    {selection && (!restricted || selection.kind === "copy") && <ReceiptActions key={selection.id} selection={selection} sessionId={sessionId} onClose={refunded => {
      setSelection(undefined);
      // The loading dialog and the refund editor mount separately, without a Radix trigger.
      const id = selection.receiptId;
      if (id) requestAnimationFrame(() => {
        // A completed refund can remove Return even after the receipt closes.
        const trigger = !refunded && document.getElementById(id + "-return");
        const receipt = document.getElementById(id)?.closest("button");
        (trigger && !trigger.matches(":disabled") ? trigger : receipt ?? searchInput.current)?.focus();
      });
    }} />}
  </PageContainer>;
}
