import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { searchKey } from "@/utils/searchKey";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CountStartDraft, StockCount } from "@/types";
import { catalogName } from "@/utils/catalog";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { countError } from "./counts";

export function NewCountDialog({ onSaved, onClose }: { onSaved: (c: StockCount) => void; onClose: () => void }) {
  const { store } = useStore();
  const client = useQueryClient();
  const { locale, t } = useI18n();
  const [attempt, setAttempt] = useState(api.stockCounts.pendingCreate);
  const saved = attempt === "unavailable" ? null : attempt;
  const draft = saved?.body;
  const [type, setType] = useState<StockCount["type"]>(draft?.type ?? "full");
  const [name, setName] = useState(draft?.automaticTitle ? "" : draft?.name ?? "");
  const [note, setNote] = useState(draft?.notes ?? "");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(30);
  const [ids, setIds] = useState<string[]>(draft?.productIds ?? []);
  const { day } = useBusinessDay();
  const query = useQuery({ queryKey: ["products", "stock-counts", store?.id], queryFn: () => api.products.list({ active: "active", till: true }), enabled: type === "cycle" });
  const needle = searchKey(search);
  const tracked = useMemo(() => query.data?.filter(p => p.trackStock) ?? [], [query.data]);
  const searching = !!needle;
  const keys = useMemo(() => searching
    ? tracked.map(p => searchKey([p.name, p.nameAr, p.sku, p.barcode].join(" ")))
    : null, [tracked, searching]);
  const matching = useMemo(() => keys
    ? tracked.filter((_, index) => keys[index].includes(needle))
    : tracked, [tracked, keys, needle]);
  const selected = useMemo(() => new Set(ids), [ids]);
  const start = useMutation({
    mutationFn: (input: CountStartDraft) => saved ? api.stockCounts.create(saved.body, saved.key) : api.stockCounts.create(input),
    onSuccess: onSaved,
    onError: (error, input) => {
      const current = api.stockCounts.pendingCreate();
      // Another tab can confirm or replace this attempt while the dialog is open.
      const rejected = error instanceof ApiError && error.status === 422 && error.code === "validation_failed"
        && !error.fields?.idempotencyKey && (error.fields?.overlap || error.fields?.productIds);
      const replaced = current && current !== "unavailable" && (JSON.stringify(current.body) !== JSON.stringify(input)
        || (saved && saved.key !== current.key));
      if (replaced || (saved && !current && !rejected)) {
        void client.invalidateQueries({ queryKey: ["stock-counts"] });
        return onClose();
      }
      setAttempt(current);
    },
  });
  const submitted = start.isPending ? start.variables : draft;
  const title = submitted?.name ?? (day && t(`count.${type}`) + " · " + day);
  const message = attempt === "unavailable" ? "ledger.entryUnavailable" : saved ? "count.unconfirmed"
    : start.error ? countError(start.error) : null;
  return <Dialog open onOpenChange={open => { if (!open && !start.isPending) onClose(); }}>
    <DialogContent className="max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-3xl">
      <DialogHeader><DialogTitle>{t(attempt ? "count.recover" : "count.new")}</DialogTitle></DialogHeader>
      <div className="scroll-soft min-h-0 overflow-y-auto p-1">
        <fieldset disabled={start.isPending || !!attempt} className="grid min-w-0 gap-3.5 text-sm font-medium sm:grid-cols-2">
          <label className="grid gap-1.5">{t("products.type")}
            <NativeSelect value={type} onChange={event => setType(event.target.value as StockCount["type"])}>
              <option value="full">{t("count.full")}</option><option value="cycle">{t("count.cycle")}</option>
            </NativeSelect>
          </label>
          <label className="grid gap-1.5">{t("count.title")}<Input dir="auto" placeholder={title} value={name} onChange={e => setName(e.target.value)} maxLength={160} /></label>
          <label className="col-span-full grid gap-1.5">{t("common.note")}<Input dir="auto" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
          {type === "cycle" && <div className="col-span-full min-w-0 space-y-2 rounded-2xl bg-muted/40 p-3">
            <div aria-live="polite" className="flex items-center justify-between gap-2">
              <span>{t("products.selected")}</span>
              <StatusPill tone={ids.length ? "primary" : "neutral"}>{ids.length}</StatusPill>
            </div>
            <Input data-barcode="" aria-label={t("catalog.search")} placeholder={t("catalog.searchHint")} value={search} onChange={e => { setSearch(e.target.value); setLimit(30); }} />
            {query.isError || query.isPending ? <QueryState query={query} /> :
              !matching.length && <p className="py-2 text-center text-muted-foreground">{t("catalog.none")}</p>}
            <div className="space-y-1">{matching.slice(0, limit).map(p => <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1 hover:bg-background/60 has-[:checked]:bg-primary-soft">
              <input type="checkbox" checked={selected.has(p.id)} className="size-5 shrink-0 accent-primary" onChange={event =>
                setIds(event.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />
              <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{catalogName(p, locale)}</bdi><bdi className="max-w-[45%] tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{p.sku || p.barcode}</bdi>
            </label>)}</div>
            {matching.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 30)}>{t("figures.showMore")}</Button>}
          </div>}
        </fieldset>
      </div>
      <div className="space-y-2">
        {message && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t(message)}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={start.isPending} onClick={onClose}>{t(attempt ? "common.close" : "common.cancel")}</Button>
          <Button disabled={start.isPending || attempt === "unavailable" || (!name.trim() && !title) || (type === "cycle" && !ids.length)}
            onClick={() => start.mutate(submitted ?? { name: name.trim() || title, type, notes: note.trim() || undefined,
              productIds: type === "cycle" ? ids : undefined, automaticTitle: !name.trim() })}>
            {t(start.isPending ? "common.loading" : submitted ? "common.retry" : "count.start")}
          </Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
