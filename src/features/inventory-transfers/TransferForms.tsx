import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ScanBarcode, Trash2 } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { QuantityInput } from "@/components/QuantityInput";
import { DocumentBar } from "@/components/DocumentBar";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { CameraScan } from "@/components/CameraScan";
import { returnToScanner, useQuantityFocus } from "@/hooks/useQuantityFocus";
import { scanEvent } from "@/hooks/useScannerGuard";
import { codeKey, matchesCode, resolveScan } from "@/utils/resolveScan";
import { StockPicker } from "@/components/StockPicker";
import { TransferUnitCost } from "@/components/TransferUnitCost";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { InventoryTransfer, Product, ProductUnit, Store } from "@/types";
import { catalogName, stockCodes, stockLabel } from "@/utils/catalog";
import { formatQuantity, measuredUnit, quantityDraft, remainingQuantityDraft, type QuantityDraft } from "@/utils/numbers";
import { branch, itemName, transferError, validateUnits, type EditTransfer } from "./transfer";

type Draft = Omit<EditTransfer, "transfer"> & { transfer?: InventoryTransfer; stores: Store[] };
type DraftLine = { id: string; label: string; draft: QuantityDraft; unit: ProductUnit; scannedCodes: string[] };

function scanCodes(...codes: (string | undefined)[]) {
  return [...new Set(codes.map(codeKey).filter(Boolean))];
}

export function DraftTransfer({ transfer, stores, onCancel, onSaved }: Draft) {
  const { locale, t } = useI18n();
  const { selectedStore } = useAuth();
  const focus = useQuantityFocus();
  const products = useQuery({
    queryKey: ["products", "transfers", selectedStore?.id], queryFn: () => api.products.list({ active: "active" }),
  });
  const [destination, setDestination] = useState(transfer?.destinationStoreId ?? "");
  const [note, setNote] = useState(transfer?.note ?? "");
  const [lines, setLines] = useState<DraftLine[]>(() => transfer?.items.map(item => ({
    id: item.sourceProductId, label: stockLabel(itemName(item, locale), item), draft: quantityDraft(item.unit, item.requestedQuantity), unit: item.unit,
    // Reopening a saved draft must not replace the reviewed identifiers with the latest catalog.
    scannedCodes: scanCodes(item.sku, item.barcode),
  })) ?? []);
  function pick(product: Product, code?: string) {
    setLines(list => {
      const previous = list.find(line => line.id === product.id);
      if (previous) return list.map(line => line === previous ? { ...line, scannedCodes: scanCodes(...line.scannedCodes, code) } : line);
      return [...list, {
        id: product.id, label: catalogName(product, locale), unit: product.unit ?? "piece",
        draft: quantityDraft(product.unit, measuredUnit(product.unit) ? undefined : 1), scannedCodes: scanCodes(code),
      }];
    });
  }
  function repeat(product: Product, code?: string) {
    pick(product, code);
    focus.focus(product.id);
  }
  const lookup = new Map(products.data?.map(product => [product.id, product]));
  const rows = lines.map(line => {
    const product = lookup.get(line.id);
    const available = product?.trackStock ? product.stockQty ?? 0 : 0;
    const changed = !product?.active || !product.trackStock || line.unit !== (product.unit ?? "piece")
      || line.scannedCodes.some(code => !matchesCode(product, code));
    const quantity = changed ? null : validateUnits(line.draft, available, line.unit);
    return { ...line, product, available, changed, quantity, name: product ? catalogName(product, locale) : line.label };
  });
  const items = rows.flatMap(row => row.quantity ? [{
    productId: row.id, quantity: row.quantity, expectedSaleUnit: row.unit,
    ...(row.scannedCodes.length > 0 && { scannedCodes: row.scannedCodes }),
  }] : []);
  const valid = items.length > 0 && items.length === rows.length && stores.some(s => s.id === destination);
  const [submitted, setSubmitted] = useState<typeof rows>();
  const save = useDocumentSave(() => {
    setSubmitted(rows);
    const data = { destinationStoreId: destination, note: note.trim() || undefined, items };
    return transfer ? api.inventoryTransfers.update(transfer.id, { ...data, expectedRevision: transfer.revision }) : api.inventoryTransfers.create(data);
  }, onSaved);
  // The saved request and its displayed identifiers must stay together during a reconnect.
  const displayed = save.locked && submitted ? submitted : rows;
  const saveError = save.error && transferError(save.error);
  const showRowError = !save.locked && rows.some(row => row.changed);
  return <>
    <PageHeader title={transfer?.transferNumber ?? t("transfer.new")} divider={false} />
    <fieldset disabled={save.locked} className="min-w-0 space-y-4">
      <div className="space-y-3 rounded-2xl bg-card p-3.5 sm:p-4">
        <div className="grid grid-cols-1 gap-3 text-sm font-medium sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5">{t("transfer.destination")}
            <NativeSelect value={destination} onChange={e => setDestination(e.target.value)}>
              <option value="">{t("transfer.choose")}</option>
              {stores.map(store => <option key={store.id} value={store.id}>{catalogName(store, locale)}</option>)}
            </NativeSelect>
          </label>
          <label className="grid min-w-0 gap-1.5">{t("common.note")}<Input dir="auto" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></label>
        </div>
        {!stores.length && <p role="status" className="rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm text-[hsl(var(--warning))]">{t("transfer.branches")}</p>}
        {products.isPending || products.isError ? <QueryState query={products} /> :
          rows.length < 200 ? <StockPicker products={products.data} disabled={save.locked} limit={200} onRepeat={repeat} chosen={lines.map(line => line.id)}
            onPick={pick} />
            : <p role="status" className="rounded-xl bg-[hsl(var(--warning-soft))] px-3 py-2 text-sm text-[hsl(var(--warning))]">{t("transfer.max")}</p>}
      </div>
      {(products.isSuccess || save.locked) && <ul className="divide-y rounded-2xl bg-card">{displayed.map(row => <li key={row.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_44px] items-center gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_12rem_44px] sm:px-4">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <bdi className="block text-base font-bold">{row.name}</bdi>
          <bdi className="block text-sm text-muted-foreground">{stockCodes(row.product)}</bdi>
          <span className="text-sm text-muted-foreground">{t("transfer.available")} <bdi>{formatQuantity(row.available, row.product?.unit, locale)}</bdi></span>
          <TransferUnitCost unit={row.product?.unit} cost={row.product?.cost ?? null} rounded={!!row.product?.costBasis} />
        </div>
        <QuantityInput id={focus.id(row.id)} onKeyDown={returnToScanner} unit={row.unit} wrapperClassName="col-span-full text-sm sm:col-span-1" value={row.draft}
          label={t("common.quantity")} nameDetail={stockLabel(row.name, row.product)}
          onValueChange={draft => setLines(list => list.map(line => line.id === row.id ? { ...line, draft } : line))} aria-invalid={!!row.draft.text && !row.quantity} />
        <Button size="icon" variant="ghost" className="col-start-2 row-start-1 min-h-11 min-w-11 sm:col-start-3" aria-label={t("stock.remove") + " " + stockLabel(row.name, row.product)}
          onClick={() => { setLines(list => list.filter(line => line.id !== row.id)); save.reset(); }}><Trash2 /></Button>
        {!save.locked && (row.changed || (!!row.draft.text && !row.quantity)) && <p role="alert" className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">
          {t(row.changed ? "pos.rescan" : "transfer.invalid")}
        </p>}
      </li>)}</ul>}
    </fieldset>
    <DocumentBar onCancel={onCancel} label={t("purchase.save")} disabled={!save.retryOnly && (!valid || products.isError)}
      busy={save.isPending} onConfirm={() => save.mutate(undefined, {
        onError: error => { if (transferError(error) === "pos.rescan") void products.refetch(); },
      })} error={saveError && !(saveError === "pos.rescan" && showRowError) ? t(saveError) : undefined} />
  </>;
}

export function ReceiveTransfer({ transfer, onSaved, onCancel }: EditTransfer) {
  const { t, locale } = useI18n();
  const focus = useQuantityFocus();
  const scanner = useRef<HTMLInputElement>(null);
  const [scanIssue, setScanIssue] = useState("");
  const [amounts, setAmounts] = useState<Record<string, QuantityDraft>>({});
  const [note, setNote] = useState("");
  const rows = transfer.items.filter(item => item.receivableQuantity > 0).map(item => {
    const draft = amounts[item.id] ?? remainingQuantityDraft(item.unit, item.receivableQuantity);
    return { item, name: itemName(item, locale), draft, quantity: draft.text ? validateUnits(draft, item.receivableQuantity, item.unit) : 0 };
  });
  const items = rows.flatMap(row => row.quantity ? [{ itemId: row.item.id, quantity: row.quantity }] : []);
  const save = useDocumentSave(() => api.inventoryTransfers.receive(transfer.id, {
    expectedRevision: transfer.revision, items, note: note.trim() || undefined,
  }), onSaved);
  const ar = locale === "ar";
  const scanLabel = ar ? "امسح الباركود أو أدخل الرمز" : "Scan or enter a code";
  function locate(code: string) {
    const field = scanner.current;
    if (!field || save.locked || !code.trim()) return;
    field.value = "";
    // Resolve against the entire dispatch, including completed lines. Never enter a quantity from a scan.
    const item = resolveScan(transfer.items, code);
    if (!item || item === "ambiguous" || item.receivableQuantity <= 0) {
      setScanIssue(item === "ambiguous" ? t("count.several") :
        ar ? "الرمز ليس ضمن الأصناف المتبقية." : "This code is not on a remaining line.");
      field.focus();
      return;
    }
    setScanIssue("");
    focus.focus(item.id);
  }
  useLayoutEffect(() => {
    const field = scanner.current;
    const receive = (event: Event) => locate((event as CustomEvent<string>).detail);
    field?.addEventListener(scanEvent, receive);
    return () => field?.removeEventListener(scanEvent, receive);
  });
  return <>
    <PageHeader title={t("transfer.receive")} subtitle={<><bdi>{branch(transfer, locale)}</bdi> · <bdi>{transfer.transferNumber}</bdi></>} divider={false} />
    <fieldset className="min-w-0 space-y-4" disabled={save.locked}>
      <div className="grid gap-3 rounded-2xl bg-card p-3.5 sm:grid-cols-2 sm:p-4">
        <div className="rounded-xl bg-muted/45 px-3 py-2">
          <span className="block text-sm text-muted-foreground">{ar ? "الفرع المرسِل" : "From branch"}</span>
          <bdi className="text-base font-bold [overflow-wrap:anywhere]">{branch(transfer, locale, true)}</bdi>
        </div>
        <div className="rounded-xl bg-muted/45 px-3 py-2">
          <span className="block text-sm text-muted-foreground">{ar ? "الفرع المستلِم" : "To branch"}</span>
          <bdi className="text-base font-bold [overflow-wrap:anywhere]">{branch(transfer, locale, false)}</bdi>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex-1 text-sm text-muted-foreground">{t("transfer.counted")}</p>
        <Button variant="secondary" className="min-h-11 whitespace-normal" onClick={() => setAmounts(Object.fromEntries(rows.map(({ item, draft }) => [item.id, quantityDraft(item.unit, item.receivableQuantity, draft.small)])))}>
          {t("purchase.fill")}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <ScanBarcode aria-hidden className="pointer-events-none absolute start-3 top-3 size-5 text-muted-foreground" />
          <Input type="search" ref={scanner} data-barcode="" autoComplete="off" className="ps-10" disabled={save.locked}
            aria-label={scanLabel} placeholder={scanLabel} onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.shiftKey || event.repeat || !event.currentTarget.value.trim()) return;
              if (event.key === "Enter" || event.key === "Tab") {
                event.preventDefault();
                locate(event.currentTarget.value);
              }
            }} />
        </div>
        <CameraScan disabled={save.locked} onScan={locate} />
      </div>
      {scanIssue && <p role="alert" className="text-destructive">{scanIssue}</p>}
      <ul className="divide-y rounded-2xl bg-card">
        {rows.map(({ item, draft, name, quantity }) => <li key={item.id} className="grid grid-cols-1 items-center gap-3 p-3.5 sm:grid-cols-[minmax(0,1fr)_12rem] sm:px-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <bdi className="block text-base font-bold">{name}</bdi>
            <bdi className="block text-sm text-muted-foreground">{stockCodes(item)}</bdi>
            <span className="text-sm text-muted-foreground">{t("transfer.remaining")} <bdi>{formatQuantity(item.receivableQuantity, item.unit, locale)}</bdi></span>
            <TransferUnitCost unit={item.unit} cost={item.unitCostSnapshot} rounded={item.costRounded} />
          </div>
          <QuantityInput id={focus.id(item.id)} onKeyDown={returnToScanner} unit={item.unit} wrapperClassName="text-sm" placeholder="0" value={draft}
            label={t("transfer.received")} nameDetail={stockLabel(name, item)}
            onValueChange={value => setAmounts(current => ({ ...current, [item.id]: value }))} aria-invalid={quantity == null} />
          {quantity == null && <p role="alert" className="col-span-full rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t("transfer.invalid")}</p>}
        </li>)}
      </ul>
      <label className="grid gap-1.5 rounded-2xl bg-card p-3.5 text-sm font-medium sm:p-4">{t("common.note")}<Input dir="auto" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></label>
    </fieldset>
    <DocumentBar onCancel={onCancel} label={t("purchase.receiving")} disabled={!items.length || rows.some(row => row.quantity == null)}
      busy={save.isPending} onConfirm={() => save.mutate()} error={save.error ? t(transferError(save.error)) : undefined} />
  </>;
}
