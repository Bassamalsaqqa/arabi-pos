import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { PageHeader } from "@/components/PageHeader";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { searchKey } from "@/utils/searchKey";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import type { StockCount } from "@/types";
import { stockLabel } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { blank, countError, countPage, type Drafts, hasEdit, indexCount, itemName, needsCount } from "./counts";
import type { DraftBuffer } from "./draftStorage";
import { CountRow, CountStatus } from "./CountRow";
import { useCountDrafts } from "./useCountDrafts";
import { useCountProducts } from "./useCountProducts";
import { CountScanner } from "./CountScanner";
import { CountDraftNotice } from "./CountDraftNotice";
import "./worksheet.css";

type Action = "submit" | "cancel" | "approve" | "reopen";

type SheetProps = {
  count: StockCount; canAdjust: boolean; onSaved: (c: StockCount) => void; onClose: () => void; refresh: () => Promise<void>;
};

export function CountSheet(props: SheetProps) {
  // Reset filters, scanner and dialogs between rounds. Keep the latest local
  // edits even if storage was full when the worksheet changed state.
  const [fallback, setFallback] = useState<Drafts>();
  return <Worksheet key={props.count.status + props.count.reviewVersion} {...props} buffer={{ fallback, setFallback }} />;
}

function Worksheet({ count, canAdjust, onSaved, onClose, refresh, buffer }: SheetProps & { buffer: DraftBuffer }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const network = useNetworkStatus();
  const [confirm, setConfirm] = useState<Exclude<Action, "submit">>();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [first, setFirst] = useState("");
  const [focusTarget, setFocusTarget] = useState<{ id: string; select?: boolean }>();
  const [limit, setLimit] = useState(40);
  const [refreshing, setRefreshing] = useState(false);
  const scanner = useRef<HTMLInputElement>(null);
  const editing = count.status === "counting";
  const products = useCountProducts(count.storeId, editing);
  const sync = async () => {
    await Promise.all([refresh(), editing && products.refetch({ throwOnError: true })]);
  };
  const edits = useCountDrafts(count, onSaved, sync, buffer);
  const { save, drafts, dirty, conflict, clear, draftCount } = edits;
  const resetSave = save.reset;
  const searchLabel = locale === "ar" ? "ابحث عن صنف" : "Find an item";
  const reviewing = count.status === "review";
  const action = useMutation({
    mutationFn: async (next: Action) => {
      if (dirty && next !== "reopen") throw new Error("Resolve count drafts first");
      if (network.status === "offline") await network.retry();
      if (!edits.inScope()) throw new Error("Session changed");
      const result = await api.stockCounts.transition(count.id, next, count.reviewVersion);
      if (!edits.inScope()) throw new Error("Session changed");
      return result;
    },
    onSuccess: result => {
      onSaved(result);
      setConfirm(undefined);
      setFilter("all");
      setFirst("");
      setSearch("");
      if (result.status === "approved") {
        for (const key of ["products", "stockMovements", "report", "reports"]) void client.invalidateQueries({ queryKey: [key] });
      }
    },
  });
  const busy = save.isPending || action.isPending || refreshing;
  const reload = () => {
    setRefreshing(true);
    void sync().then(() => { save.reset(); action.reset(); })
      .catch(() => toast.error(t("common.loadError"))).finally(() => setRefreshing(false));
  };
  const { rows: index, codes, errors, missing, changedCount } = useMemo(() => indexCount(count.items), [count.items]);
  const needle = searchKey(search);
  const filtered = !needle && filter === "all" ? index : index.filter(({ item, terms }) => (!needle || terms.includes(needle)) &&
    (filter === "all" || (filter === "pending" ? needsCount(item) : filter === "dirty" ? hasEdit(item, drafts[item.id]) : item.variance)));
  const rows = countPage(filtered, first, limit);
  const doneCount = count.items.length - missing;
  const progressPct = count.totalLines > 0 ? Math.min(100, Math.round((doneCount / count.totalLines) * 100)) : 0;

  const next = editing && count.items.length > 1 && !conflict && !edits.pending
    ? edits.invalid ?? count.items.find(item => item.available && needsCount(item) && blank(drafts[item.id])) : undefined;
  // Focus as the row becomes available. A later frame can steal the next scan or keystroke.
  useLayoutEffect(() => {
    if (!focusTarget) return;
    const target = document.getElementById(focusTarget.id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    if (target instanceof HTMLInputElement && focusTarget.select) target.select();
  }, [focusTarget]);
  // The last scan moves to the first row. Keep the scanner and its result together.
  useLayoutEffect(() => {
    if (first && scanner.current === document.activeElement) {
      scanner.current?.scrollIntoView({ block: "start" });
    }
  }, [first, drafts]);
  const reveal = useCallback((id: string, recount: boolean) => {
    setFilter("all");
    setSearch("");
    setFirst(id);
    setFocusTarget({ id: (recount ? "recount-" : "count-") + id });
  }, []);
  const recount = useCallback((id: string) => {
    clear([id]);
    resetSave();
    reveal(id, false);
  }, [clear, resetSave, reveal]);
  const focusScanner = useCallback(() => {
    const input = scanner.current;
    if (!input || document.querySelector('[role="dialog"]')) return;
    // A deliberate tap restores the keyboard for manual searches.
    if (window.matchMedia("(pointer: coarse)").matches) input.inputMode = "none";
    input.focus({ preventScroll: true });
    input.select();
  }, []);
  const returnToScan = useCallback(() => {
    focusScanner();
    scanner.current?.scrollIntoView({ block: "start" });
  }, [focusScanner]);
  const onSearch = (value: string) => { setSearch(value); setLimit(40); };
  const filterSelect = <NativeSelect className="min-h-11" aria-label={t("common.status")} value={filter}
    onChange={event => { setFilter(event.target.value); setLimit(40); }}>
    <option value="all">{t("common.all")}</option>
    {editing && <option value="pending">{t("count.onlyPending")}</option>}
    {(editing || dirty) && <option value="dirty">{editing ? t("count.waiting") : locale === "ar" ? "مسوداتك" : "Your drafts"}</option>}
    <option value="delta">{t("count.onlyChanged")}</option>
  </NativeSelect>;
  const status = <CountStatus status={count.status} />;
  const error = editing && save.error && !conflict ? save.error : !confirm && action.error;
  return <>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <Button size="sm" variant="ghost" onClick={onClose} disabled={busy}><ArrowRight className="ltr:rotate-180" />{t("count.back")}</Button>
      <div className="flex min-w-0 flex-wrap items-center gap-1">{status}
        <Button size="icon" variant="ghost" disabled={busy} onClick={reload} aria-label={t("count.refresh")}><RefreshCw /></Button></div>
    </div>
    <PageHeader title={count.name} divider={false}
      actions={next?.available && <Button variant="secondary" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => reveal(next.id, false)}>
        {edits.invalid ? (locale === "ar" ? "راجع الكمية" : "Check quantity")
          : (locale === "ar" ? "الصنف التالي للجرد" : "Next uncounted item")}
      </Button>}
      subtitle={t("count.progress", { done: doneCount, all: count.totalLines }) +
      " · " + t("count.onlyChanged") + " " + changedCount} />
    <div className="mb-3 space-y-2 rounded-2xl bg-card p-3.5">
      {count.totalLines > 0 && <div aria-hidden className="h-2 w-full overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full transition-[width] ${progressPct === 100 ? "bg-[hsl(var(--success))]" : "bg-primary"}`} style={{ width: `${progressPct}%` }} />
      </div>}
      <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
        <StatusPill tone={missing === 0 ? "success" : "neutral"}>{t("count.onlyPending")} · {missing}</StatusPill>
        <StatusPill tone={changedCount > 0 ? "warning" : "neutral"}>{t("count.onlyChanged")} · {changedCount}</StatusPill>
        {editing && draftCount > 0 && <StatusPill tone="warning">{t("count.waiting")} · {draftCount}</StatusPill>}
      </div>
    </div>
    {count.notes && <p className="mb-3 rounded-xl bg-muted/50 px-3.5 py-2.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{count.notes}</p>}
    {buffer.fallback && <p role="alert" className="mb-3 rounded-xl bg-[hsl(var(--destructive-soft))] p-3 text-destructive">
      {locale === "ar" ? "تعذّر حفظ المسودات على هذا الجهاز. دوّن الكميات قبل مغادرة الصفحة أو إعادة تحميلها."
        : "Could not store drafts on this device. Note the quantities before leaving or reloading this page."}
    </p>}
    {!editing && dirty && <CountDraftNotice draftCount={draftCount} reviewing={reviewing} canAdjust={canAdjust}
      pending={edits.pending} busy={busy} onDiscard={() => { clear(); setFilter("all"); }} />}
    {editing ? <CountScanner scanner={scanner} focus={focusScanner} search={search} onSearch={onSearch} hasResults={!!rows.length} products={products} codes={codes}
      edits={edits} busy={busy} onMatch={(id, manual) => {
        setFirst(id);
        setFilter("all");
        if (manual) setFocusTarget({ id: "count-" + id, select: true });
      }}>{filterSelect}</CountScanner> :
      count.items.length > 5 && <div className="mb-3 grid min-w-0 gap-2 rounded-2xl bg-card p-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <div className="relative min-w-0">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-3 size-5 text-muted-foreground" />
          <Input className="min-h-11 ps-10 md:text-base" disabled={busy} value={search} autoComplete="off"
            aria-label={searchLabel} placeholder={searchLabel} onChange={e => onSearch(e.target.value)} />
        </div>
        {filterSelect}
      </div>}
    <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">
      {rows.map(({ item }) => <CountRow key={item.id} row={item} draft={drafts[item.id]}
        busy={busy} status={count.status} onChange={edits.update} onRecount={recount} onEntered={returnToScan} />)}
      {!rows.length && <li className="p-6 text-center text-muted-foreground">{t("catalog.none")}</li>}
    </ul>
    {filtered.length > limit && <Button className="mt-3 w-full" variant="outline" onClick={() => setLimit(n => n + 40)}>{t("figures.showMore")}</Button>}
    {(editing || (reviewing && canAdjust)) && <div className="count-actions sticky bottom-0 z-10 max-h-[42dvh] overflow-y-auto mt-4 grid gap-2 border-t bg-background py-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))]">
      {editing && edits.newer.length > 0 && <div role="alert" className="max-h-20 overflow-y-auto text-sm text-warning [overflow-wrap:anywhere]">
        {count.items.map(item => edits.newer.includes(item.id) && item.countedQuantity != null &&
          <p key={item.id}><bdi>{stockLabel(itemName(item, locale), item)}</bdi> · {t("count.newer")} <bdi>{formatQuantity(item.countedQuantity, item.unit, locale)}</bdi></p>)}
      </div>}
      {editing && conflict && <Button variant="outline" disabled={busy} className="whitespace-normal" onClick={() => reveal(conflict.id, true)}>
        {t("count.showConflict")}
      </Button>}
      {error ? <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(countError(error))}</p> :
        editing && !busy && edits.pending && <p role="alert" className="rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm text-[hsl(var(--warning))]">{t("catalog.noSave")}</p>}
      <div className={cn(
        "count-buttons flex flex-wrap items-center justify-end gap-2",
        editing && dirty && "max-sm:grid max-sm:grid-cols-3 max-sm:items-stretch max-sm:[&>button]:whitespace-normal max-sm:[&>button]:px-1 max-sm:[&>button]:[overflow-wrap:anywhere]",
      )}>
        {canAdjust && !dirty && <Button size="sm" variant="ghost" className="me-auto" disabled={busy}
          onClick={() => { action.reset(); setConfirm("cancel"); }}>{t("count.cancel")}</Button>}
        {editing && <>
          {dirty && <Button variant="ghost" size="sm" disabled={busy || edits.pending} onClick={() => { edits.clear(); save.reset(); setFilter("all"); }}>{t("count.discard")}</Button>}
          <Button variant={dirty ? "outline" : "default"} disabled={busy || dirty || !!missing || errors} onClick={() => action.mutate("submit")}>{t("count.submit")}</Button>
          {dirty && <Button disabled={!edits.valid || busy} onClick={() => save.mutate()}><Check className="hidden sm:block" />{t(save.isPending ? "common.loading" : "count.save")}</Button>}
        </>}
        {reviewing && canAdjust && <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { action.reset(); setConfirm("reopen"); }}>{t("count.reopen")}</Button>
          <Button disabled={busy || dirty || errors} onClick={() => { action.reset(); setConfirm("approve"); }}><Check />{t("count.approve")}</Button>
        </>}
      </div>
    </div>}
    {confirm && <Dialog open onOpenChange={v => { if (!v && !action.isPending) { setConfirm(undefined); action.reset(); } }}>
      <DialogContent className="rounded-3xl" aria-busy={action.isPending}>
        <DialogHeader>
          <DialogTitle>{t(`count.${confirm}`)} · <bdi>{count.name}</bdi></DialogTitle>
          <DialogDescription>{t(confirm === "approve" ? "count.final" : confirm === "reopen" ? "count.reopenHint" : "count.cancelHint")}</DialogDescription>
        </DialogHeader>
        <p className="rounded-xl bg-muted/50 px-3 py-2 text-sm font-semibold tabular-nums">{t("count.onlyChanged")} · {changedCount}</p>
        {action.error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(countError(action.error))}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => { setConfirm(undefined); action.reset(); }}>{t("common.close")}</Button>
          <Button variant={confirm === "cancel" ? "destructive" : "default"} disabled={busy} onClick={() => action.mutate(confirm)}>
            {t(`count.${confirm}`)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
