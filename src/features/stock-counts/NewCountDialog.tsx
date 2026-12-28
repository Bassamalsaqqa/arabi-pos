import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { searchKey } from "@/utils/searchKey";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CountInput, StockCount } from "@/types";
import { catalogName } from "@/utils/catalog";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { countError } from "./counts";

export function NewCountDialog({ onSaved, onClose }: { onSaved: (c: StockCount) => void; onClose: () => void }) {
  const { store } = useStore();
  const { locale, t } = useI18n();
  const [type, setType] = useState<StockCount["type"]>("full");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(30);
  const [ids, setIds] = useState<string[]>([]);
  const { day } = useBusinessDay();
  const query = useQuery({ queryKey: ["products", "stock-counts", store?.id], queryFn: () => api.products.list({ active: "active", till: true }), enabled: type === "cycle" });
  const needle = searchKey(search);
  const matching = query.data?.filter(p => p.trackStock && (!needle || searchKey([p.name, p.nameAr, p.sku, p.barcode].join(" ")).includes(needle))) ?? [];
  const start = useMutation({ mutationFn: (input: CountInput) => api.stockCounts.create(input), onSuccess: onSaved });
  const error = start.error;
  const rejected = error instanceof ApiError
    ? error.status >= 400 && error.status < 500 && error.status !== 408 && error.code !== "NON_JSON_RESPONSE"
    : error?.message === "Count in progress" || error?.message === "Check products";
  // Keep the exact submitted document until the server confirms or rejects it.
  const submitted = start.isPending || (start.isError && !rejected) ? start.variables : undefined;
  const title = submitted?.name ?? (day && t(`count.${type}`) + " · " + day);
  return <Dialog open onOpenChange={open => { if (!open && !start.isPending) onClose(); }}>
    <DialogContent className="max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden">
      <DialogHeader><DialogTitle>{t("count.new")}</DialogTitle></DialogHeader>
      <div className="scroll-soft min-h-0 overflow-y-auto p-1">
        <fieldset disabled={!!submitted} className="grid min-w-0 gap-3 text-sm font-medium sm:grid-cols-2">
          <label className="grid gap-1">{t("products.type")}
            <NativeSelect value={type} onChange={event => setType(event.target.value as StockCount["type"])}>
              <option value="full">{t("count.full")}</option><option value="cycle">{t("count.cycle")}</option>
            </NativeSelect>
          </label>
          <label className="grid gap-1">{t("count.title")}<Input dir="auto" placeholder={title} value={name} onChange={e => setName(e.target.value)} maxLength={160} /></label>
          <label className="col-span-full grid gap-1">{t("common.note")}<Input dir="auto" value={note} onChange={e => setNote(e.target.value)} maxLength={1000} /></label>
          {type === "cycle" && <div className="col-span-full min-w-0 space-y-2">
            <div aria-live="polite">{t("products.selected")} · {ids.length}</div>
            <Input data-barcode="" aria-label={t("catalog.search")} placeholder={t("catalog.searchHint")} value={search} onChange={e => { setSearch(e.target.value); setLimit(30); }} />
            {query.isError || query.isPending ? <QueryState query={query} /> :
              !matching.length && <p>{t("catalog.none")}</p>}
            {matching.slice(0, limit).map(p => <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 hover:bg-muted has-[:checked]:bg-primary-soft">
              <input type="checkbox" checked={ids.includes(p.id)} className="size-5 shrink-0 accent-primary" onChange={event =>
                setIds(event.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} />
              <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{catalogName(p, locale)}</bdi><bdi className="max-w-[45%] tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{p.sku || p.barcode}</bdi>
            </label>)}
            {matching.length > limit && <Button variant="ghost" onClick={() => setLimit(limit + 30)}>{t("figures.showMore")}</Button>}
          </div>}
        </fieldset>
      </div>
      <div className="space-y-2">
        {start.error && <p role="alert" className="text-sm text-destructive">{t(countError(start.error))}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={start.isPending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={start.isPending || (!name.trim() && !title) || (type === "cycle" && !ids.length)}
            onClick={() => start.mutate(submitted ?? { name: name.trim() || title, type, notes: note.trim() || undefined,
              productIds: type === "cycle" ? ids : undefined })}>
            {t(start.isPending ? "common.loading" : submitted ? "common.retry" : "count.start")}
          </Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
