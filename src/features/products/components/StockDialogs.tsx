import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { useCsvFilename } from "@/hooks/useCsvFilename";
import { useMoney } from "@/hooks/useMoney";
import { downloadCsv } from "../utils/catalogCsv";
import { movementCsv } from "../utils/movementCsv";
import { useStore } from "@/app/StoreProvider";
import { QuantityInput } from "@/components/QuantityInput";
import { QueryState } from "@/components/QueryState";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { documentScope } from "@/services/preferences";
import type { Product, StockBalance, StockMovement, StockMovementReason } from "@/types";
import { catalogName } from "@/utils/catalog";
import { fitsUnit, formatQuantity, quantityDraft, readQuantityDraft } from "@/utils/numbers";
import { useCatalogSave } from "@/hooks/useCatalogSave";

const manual = ["restock", "correction", "damage", "waste"] as const;
const reasonKeys: Record<StockMovementReason, TranslationKey> = {
  restock: "products.adjust.reason.restock",
  correction: "products.adjust.reason.correction",
  damage: "products.adjust.reason.damage",
  waste: "products.adjust.reason.waste",
  return: "products.adjust.reason.return",
  sale: "products.adjust.reason.sale",
  purchase_receipt: "catalog.order",
  supplier_return: "catalog.vendor",
  transfer_out: "catalog.outbound",
  transfer_in: "catalog.inbound",
  transfer_return: "transfer.returned",
};

function movementKey(row: StockMovement): TranslationKey {
  if (row.referenceType === "opening" || row.referenceType === "catalog_import") return "catalog.opening";
  if (row.referenceType === "stock_count") return "catalog.count";
  return reasonKeys[row.reason] ?? "products.adjust.reason.correction";
}

interface Props {
  product: Product;
  onClose: () => void;
}

// A typed minus and the Decrease button express the same direction, never two negatives.
export function ChangeDirection({ label, text, decrease, onChange }: {
  label: string; text: string; decrease: boolean; onChange: (decrease: boolean, magnitude: string) => void;
}) {
  const { locale } = useI18n();
  const negative = decrease || text.startsWith("-");
  return <div role="group" aria-label={label} className="col-span-full grid grid-cols-2 gap-2">
    {[false, true].map(subtract => <Button key={String(subtract)} type="button" size="sm"
      variant={negative === subtract ? "default" : "outline"} aria-pressed={negative === subtract}
      onClick={() => onChange(subtract, text.replace(/^-/, ""))}>
      {subtract ? <Minus aria-hidden /> : <Plus aria-hidden />}
      {subtract ? (locale === "ar" ? "إنقاص" : "Decrease") : (locale === "ar" ? "زيادة" : "Increase")}
    </Button>)}
  </div>;
}

export function AdjustStockDialog({ product, expectedScanCode, onClose, onChanged }: Props & {
  expectedScanCode?: string;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [scope] = useState(documentScope);
  const [retry, setRetry] = useState(() => api.products.pendingAdjustment(product.id));
  const [scanChanged, setScanChanged] = useState(false);
  const original = retry === "unavailable" ? null : retry?.body;
  const scanCode = original ? original.expectedScanCode : expectedScanCode;
  const unit = original?.expectedSaleUnit ?? product.unit ?? "piece";
  const [reason, setReason] = useState<(typeof manual)[number]>(() => manual.find(key => key === original?.reason) ?? "restock");
  const [quantity, setQuantity] = useState(() => original
    ? quantityDraft(unit, reason === "correction" ? original.delta : Math.abs(original.delta)) : quantityDraft());
  const [note, setNote] = useState(original?.note ?? "");
  const [decrease, setDecrease] = useState(false);
  const correction = reason === "correction";
  const parsed = readQuantityDraft(quantity, correction);
  const subtract = reason === "damage" || reason === "waste" || (correction && decrease);
  const delta = subtract ? -Math.abs(parsed ?? 0) : parsed ?? 0;
  const current = product.stockQty ?? 0;
  const after = (Math.round(current * 1000) + Math.round(delta * 1000)) / 1000;
  // The current balance may already include this movement. Never apply it twice in the preview.
  const valid = !!delta && fitsUnit(delta, product.unit) && (!!retry || (after >= 0 && fitsUnit(after, product.unit)));
  const { submit, error, pending } = useCatalogSave(async () => {
    if (retry === "unavailable" || scope !== documentScope()) throw new Error("Session changed");
    try {
      return await api.products.adjustStock(product.id, original ?? {
        delta, reason, expectedSaleUnit: unit, note: note.trim() || undefined,
        ...(expectedScanCode && { expectedScanCode }),
      }, retry?.key);
    } catch (cause) {
      if (scope === documentScope()) {
        if (cause instanceof ApiError && cause.fields?.expectedScanCode) setScanChanged(true);
        void client.invalidateQueries({ queryKey: ["products"] });
        const saved = api.products.pendingAdjustment(product.id);
        setRetry(saved);
        if (saved && saved !== "unavailable") {
          const reason = manual.find(key => key === saved.body.reason) ?? "restock";
          setReason(reason);
          setDecrease(false);
          setQuantity(quantityDraft(unit, reason === "correction" ? saved.body.delta : Math.abs(saved.body.delta)));
          setNote(saved.body.note ?? "");
        }
      }
      throw cause;
    }
  }, onChanged);
  return <Dialog open onOpenChange={next => { if (!next && !pending) onClose(); }}>
    <DialogContent aria-busy={pending} className="max-w-xl rounded-3xl [overflow-wrap:anywhere]">
      <DialogHeader><DialogTitle>{t("products.adjustStock")}</DialogTitle>
        <bdi className="break-words font-semibold">{catalogName(product, locale)}</bdi>
        {scanCode && <bdi dir="ltr" className="text-sm text-muted-foreground">{scanCode}</bdi>}
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-muted/60 p-3.5 text-sm">
        <div>{t("products.stock.current")}<bdi className="mt-0.5 block text-xl font-bold tabular-nums">{formatQuantity(current, product.unit, locale)}</bdi></div>
        <div aria-live="polite">{t("products.stock.preview")}<bdi className="mt-0.5 block text-xl font-bold tabular-nums">{valid && !retry ? formatQuantity(after, product.unit, locale) : "—"}</bdi></div>
      </div>
      <fieldset disabled={pending || !!retry || scanChanged} className={`grid min-w-0 gap-3 text-sm font-medium ${correction ? "" : "sm:grid-cols-2"}`}>
        <label className="grid min-w-0 content-start gap-1">{t("products.adjust.reason")}
          <NativeSelect value={reason} onChange={event => {
            setReason(event.target.value as typeof reason);
            setDecrease(false);
            setQuantity({ ...quantity, text: "" });
          }}>
            {manual.map(key => <option value={key} key={key}>{t(reasonKeys[key])}</option>)}
          </NativeSelect></label>
        {correction && <ChangeDirection label={t("products.adjust.delta")} text={quantity.text} decrease={decrease}
          onChange={(subtract, text) => { setDecrease(subtract); setQuantity({ ...quantity, text }); }} />}
        <div className="grid min-w-0 gap-1">
          <QuantityInput showConversion id="adjust-quantity" autoFocus unit={unit} signed={correction}
            label={t(correction ? "products.adjust.delta" : "products.stockQty")} value={quantity} onValueChange={setQuantity} />
          {!retry && after < 0 && <span role="alert" className="text-destructive">{t("products.stock.negativeInvalid")}</span>}
          {!fitsUnit(delta, product.unit) && <span role="alert" className="text-destructive">{t("catalog.whole")}</span>}
        </div>
        <label className="col-span-full grid gap-1">{t("common.note")}<Input dir="auto" value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></label>
      </fieldset>
      {(retry || error) && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">
        {scanChanged ? (locale === "ar" ? "تغيّر المنتج المرتبط بالرمز. لم يتغيّر المخزون. أغلق النافذة وامسح الرمز من جديد."
          : "This code no longer identifies the product. Stock was not changed. Close and scan again.")
          : retry === "unavailable" ? t("tender.cannotSave") : retry ? t("catalog.noSave") : error}
      </p>}
      <DialogFooter className="flex-row [&>button]:w-auto">
        <Button variant="outline" onClick={onClose} disabled={pending}>{t(retry ? "common.close" : "common.cancel")}</Button>
        <Button disabled={pending || scanChanged || retry === "unavailable" || error === t("catalog.stale") || (!original && !valid)} className="flex-1 sm:flex-none" onClick={() => submit()}>{t(pending ? "common.loading" : retry ? "common.retry" : "common.save")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function HistoryDialog({ product, onClose }: Props) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const { user, tenant, selectedStore } = useAuth();
  const scoped = store && store.id === selectedStore?.id && product.storeId === store.id;
  const owner = user?.role === "owner" && scoped;
  const money = useMoney();
  const filename = useCsvFilename();
  const ar = locale === "ar";
  const query = useInfiniteQuery({
    queryKey: ["stockMovements", product.id, selectedStore?.id, user?.id, user?.role],
    enabled: !!scoped,
    staleTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const page = await api.products.movements(product.id, pageParam);
      if (page.some(row => row.storeId !== product.storeId || row.productId !== product.id)) {
        throw new Error("Stock history scope changed");
      }
      return page;
    },
    getNextPageParam: rows => rows.length === 50 ? rows[rows.length - 1].id : undefined,
  });
  const rows = scoped && (!query.isError || query.isFetchNextPageError) ? query.data?.pages.flat() : undefined;
  return <Dialog open onOpenChange={next => { if (!next) onClose(); }}>
    <DialogContent className="max-w-xl grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-3xl">
      <DialogHeader><DialogTitle>{t("products.history")}</DialogTitle>
        <bdi className="break-words font-semibold">{catalogName(product, locale)}</bdi></DialogHeader>
      <div className="scroll-soft min-h-0 overflow-y-auto px-1">
        {product.storeId === selectedStore?.id && <Balance product={product} />}
        {owner && rows?.length && query.isSuccess ? <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 basis-44 text-sm [overflow-wrap:anywhere]">
            <bdi>{catalogName(store, locale)}</bdi> · {query.hasNextPage
              ? (ar ? "الحركات المحمّلة فقط، تحقّق من وجود حركات أقدم" : "Loaded rows only, check for older movements")
              : (ar ? "كل حركات هذا الصنف في الفرع" : "All movements for this product at this branch")} ({rows.length})
          </p>
          <Button variant="secondary" className="min-h-11" disabled={query.isFetching || !tenant}
            onClick={() => downloadCsv(movementCsv(rows, store.currency, !!tenant?.isPractice, query.hasNextPage),
              filename(`movements-${store.id}-${product.id}${query.hasNextPage ? "-partial" : ""}.csv`))}>
            {ar ? "تنزيل CSV" : "Download CSV"}
          </Button>
        </div> : null}
        {query.isSuccess && rows?.length === 0 && <p className="py-8 text-center text-muted-foreground">{t("products.emptyHistory")}</p>}
        <ol className="divide-y">
          {rows?.map(row => <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,max-content)] items-start [overflow-wrap:anywhere] gap-x-2 gap-y-1 py-3">
            <span className="font-semibold">{t(movementKey(row))}</span>
            <bdi dir="ltr" className="font-semibold tabular-nums">{row.delta > 0 ? "+" : ""}{formatQuantity(row.delta, row.unit, locale)}</bdi>
            <span className="col-span-full flex flex-wrap justify-between gap-1 text-sm text-muted-foreground">
              <time dateTime={row.createdAt}>{formatDateTime(row.createdAt, locale, store?.settings?.localization.timezone)}</time>
              {row.balanceAfter != null && <span>{t("catalog.after")} <bdi className="font-medium text-foreground">{formatQuantity(row.balanceAfter, row.unit, locale)}</bdi></span>}
            </span>
            {row.referenceId && <span className="col-span-full text-sm text-muted-foreground">
              {ar ? "المرجع" : "Reference"} <bdi dir="ltr">{row.referenceId}</bdi>
            </span>}
            {owner && row.costBasis ? <span className="col-span-full text-sm">
              {ar ? "التكلفة المسجّلة" : "Recorded cost"} <bdi>{money(row.costBasis.amount)}</bdi> / <bdi>{formatQuantity(row.costBasis.quantity, row.unit, locale)}</bdi>
            </span> : (owner || (row.reason.startsWith("transfer_") && row.unitCostSnapshot !== undefined)) &&
              <span className="col-span-full min-w-0"><TransferUnitCost
                label={row.reason.startsWith("transfer_") ? undefined : ar ? "تكلفة الوحدة المسجّلة" : "Recorded unit cost"}
                unit={row.unit} cost={row.unitCostSnapshot ?? null} rounded={row.costRounded} /></span>}
            {row.createdByName && <bdi className="col-span-full text-sm text-muted-foreground">{row.createdByName}</bdi>}
            {row.note && <bdi className="col-span-full text-sm [overflow-wrap:anywhere]">{row.note}</bdi>}
          </li>)}
        </ol>
        {(query.isPending || query.isError) && <QueryState query={query.isFetchNextPageError ? { isError: true, refetch: () => query.fetchNextPage() } : query} />}
        {query.hasNextPage && !query.isError && <Button className="w-full" variant="outline" onClick={() => void query.fetchNextPage()} disabled={query.isFetching}>{t("figures.showMore")}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

const movementLabels: Record<keyof StockBalance["changes"], TranslationKey> = {
  opening: "catalog.opening", ...reasonKeys, count: "catalog.count",
};
const excluded = ["outgoing", "incoming", "broken", "lost", "returnedDamaged"] as const;

function Balance({ product }: { product: Product }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["stockMovements", product.id, "balance"], queryFn: () => api.products.balance(product.id), staleTime: 0,
  });
  const data = query.data;
  if (query.isError || !data) return <QueryState query={query} />;
  const review = data.unexplained !== 0 || data.missingSources !== 0;
  const display = (quantity: number) => formatQuantity(quantity, product.unit, locale);
  const changes = Object.keys(movementLabels) as Array<keyof StockBalance["changes"]>;
  const separate = excluded.filter(key => data[key] !== 0);
  const line = (key: TranslationKey, quantity: number, signed = false) =>
    <div className="flex flex-wrap justify-between gap-1" key={key}>
      <dt>{t(key)}</dt><dd className="num font-semibold"><bdi dir="ltr">{signed && quantity > 0 ? "+" : ""}{display(quantity)}</bdi></dd>
    </div>;
  return <div className={`mb-3 rounded-2xl px-3.5 pt-3 pb-2 tabular-nums [overflow-wrap:anywhere] ${review ? "bg-[hsl(var(--warning-soft))]" : "bg-[hsl(var(--success-soft))]"}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={`flex-1 basis-32 font-semibold ${review ? "text-[hsl(var(--warning))]" : "text-[hsl(var(--success))]"}`}>{t(review ? "catalog.unmatched" : "catalog.matched")}</span>
      <bdi className="num text-xl font-bold">{display(data.stockQty)}</bdi>
    </div>
    {review && <dl className="mt-1.5 font-medium">
      {data.unexplained !== 0 && line("catalog.delta", data.unexplained, true)}
      {data.missingSources > 0 && <div className="flex flex-wrap justify-between gap-1">
        <dt>{t("catalog.unlinked")}</dt><dd>{data.missingSources}</dd>
      </div>}
    </dl>}
    <div className="mt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-1 py-2 text-start font-semibold hover:bg-background/40 focus-visible:ring-2 focus-visible:ring-ring">
        <span>{t("catalog.reconcile")}</span>
        {open ? <Minus aria-hidden className="size-4 shrink-0" /> : <Plus aria-hidden className="size-4 shrink-0" />}
      </button>
      {open && <div className="rounded-xl bg-background/70 p-3">
        <dl className="space-y-1.5">
          {changes.map(key => data.changes[key] == null ? null : line(movementLabels[key], data.changes[key]!, true))}
          <div className="flex justify-between gap-1 border-t pt-2 font-bold">
            <dt>{t("catalog.net")}</dt><dd className="num"><bdi>{display(data.net)}</bdi></dd>
          </div>
        </dl>
        {!!separate.length && <div className="mt-3 border-t pt-2">
          <h3 className="mb-1.5 font-semibold">{t("catalog.excluded")}</h3>
          <dl className="space-y-1.5">{separate.map(key => line(`catalog.${key}`, data[key]))}</dl>
        </div>}
      </div>}
    </div>
  </div>;
}
