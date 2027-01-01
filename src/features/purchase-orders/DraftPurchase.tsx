import { runtimeConfig } from "@/config/env";
import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { AmountInput } from "@/components/AmountInput";
import { QuickProduct } from "@/components/QuickProduct";
import { QuantityInput } from "@/components/QuantityInput";
import { DocumentBar } from "@/components/DocumentBar";
import { PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StockPicker } from "@/components/StockPicker";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Input } from "@/components/ui/input";
import { SupplierEditor } from "@/features/supplier-bills/components/SupplierEditor";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Product, PurchaseOrder } from "@/types";
import { catalogName, stockCodes, stockLabel } from "@/utils/catalog";
import { measuredUnit, quantityDraft } from "@/utils/numbers";
import { draftNeedsQuote, lineAmount, qtyUnits } from "@/utils/purchases";
import { codeKey, resolveScan } from "@/utils/resolveScan";
import { readDelivery, useCheckpoint } from "./scanRecovery";
import { RecoveryNotice, ScanIssues } from "./ScanIssues";
import { outcome, rejected, resolveIssue, useScanDraft, type ScanIssue } from "./scanIssues";
import { countOf, productName, purchaseError } from "./purchase";
import { currentProduct, draftItem, draftLine, scanDraft, undoDraftScan, type DraftLine, type PurchaseDraft } from "./purchaseDraft";
import { SupplierCostHint } from "./SupplierCostHint";
import { usePurchaseCatalog } from "./usePurchaseCatalog";
import { returnToScanner, useQuantityFocus } from "@/hooks/useQuantityFocus";

type Props = {
  direct?: boolean;
  order?: PurchaseOrder; onSaved: (o: PurchaseOrder, reviewedItemIds?: string[]) => void; onCancel: () => void; review?: boolean;
};

export function DraftPurchase(props: Props) {
  const [version, reset] = useState(0);
  return <Form key={version} {...props} reset={() => reset(version + 1)} />;
}

function Form({ order, onSaved, onCancel, review, direct, reset }: Props & { reset: () => void }) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const { abilities, restricted, selectedStore } = useAuth();
  const canCreate = !!selectedStore && !restricted && hasAbility(abilities ?? [], "catalog.write");
  const scanner = useRef<HTMLInputElement>(null);
  const [recovery] = useState(() => readDelivery(direct));
  const { saved } = recovery;
  const [each, setEach] = useState(saved?.each ?? false);
  const [registration, setRegistration] = useState<{ code: string; issue?: ScanIssue }>();
  const registerCode = registration?.code;
  useLayoutEffect(() => {
    if (each && !registerCode) scanner.current?.focus();
  }, [each, registerCode]);
  const quantityFocus = useQuantityFocus();
  const money = useMoney();
  const [supplier, choose] = useState(saved?.supplier ?? order?.supplierId ?? "");
  const [adding, setAdding] = useState(false);
  const [suggested, setSuggested] = useState(false);
  const [note, setNote] = useState(saved?.note ?? order?.note ?? "");
  const [date, setDate] = useState(saved?.date ?? order?.expectedDate ?? "");
  const [showOptional, setShowOptional] = useState(Boolean(date || note));
  const [{ lines, last, issues }, setDraft] = useScanDraft<PurchaseDraft>(() => ({ issues: saved?.issues, lines: saved?.lines ?? order?.items.map(item => ({
    productId: item.productId, unit: item.unit, quantity: quantityDraft(item.unit, item.orderedQuantity), estimate: item.estimatedUnitCost,
  })) ?? [] }));
  const checkpoint = useCheckpoint(recovery, { issues, lines, each, supplier, date, note });
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: api.supplierBills.listSuppliers });
  const { catalog, products, byId, costText, remember, ownsCodes } = usePurchaseCatalog();
  const lastLine = last && lines.find(line => line.productId === last.productId);
  const lastProduct = lastLine && byId.get(lastLine.productId);
  const changedEstimate = (line: DraftLine) => direct && line.unitCost === undefined && line.estimate != null &&
    byId.get(line.productId)?.cost !== line.estimate;
  const costs = lines.map(line => changedEstimate(line) ? "" : costText(line.productId, line.unitCost, line.estimate));
  const selected = new Set(lines.map(line => line.productId));
  const low = products.filter(p => p.trackStock && p.active && !selected.has(p.id) && (p.stockQty ?? 0) <= (p.lowStockThreshold ?? 0));
  const changes = lines.map((line, i) => {
    const product = byId.get(line.productId);
    return currentProduct(line, product) && ownsCodes(line.productId, line.scannedCodes) ? draftItem(line, costs[i]) : null;
  });
  const items = changes.flatMap(row => row ? [row] : []);
  const total = items.reduce((n, row) => n + lineAmount(row.quantity, row.unitCost), 0);
  const supplierValid = !!supplier && (!saved || !!suppliers.data?.some(row => row.id === supplier));
  const durable = direct && runtimeConfig.apiMode === "remote";
  const valid = (!durable || !!recovery.key) && !checkpoint.unreadable && !issues?.length && catalog.isSuccess && !catalog.isFetching &&
    supplierValid && !!lines.length && items.length === lines.length && total < 1e12 && lines.length <= 200;
  const [submitted, setSubmitted] = useState<{ costs: string[]; items: typeof items; total: number }>();
  const save = useDocumentSave(async () => {
    if (!checkpoint.prepare()) throw new Error("Count changed");
    setSubmitted({ costs, items, total });
    const data = { supplierId: supplier, expectedDate: date || undefined, note: note.trim() || undefined, items };
    const saved = order ? await api.purchaseOrders.update(order.id, { ...data, expectedRevision: order.revision }) :
      durable ? await checkpoint.create(data, api.purchaseOrders.create) : await api.purchaseOrders.create(data);
    // A replay may return a later version. Carry only the lines just entered on this revision into Send.
    const entered = new Map((checkpoint.command?.body.items ?? items).filter(item => item.supplierCostEntered).map(item => [item.productId, item.unitCost]));
    const reviewed = entered.size && saved.revision === (order?.revision ?? 0) + 1
      ? saved.items.filter(item => entered.get(item.productId) === item.estimatedUnitCost).map(item => item.id) : undefined;
    return { saved, reviewed };
  }, ({ saved, reviewed }) => { if (!durable) checkpoint.clear(); onSaved(saved, reviewed); }, durable ? "checkpoint" : "memory");
  // Display the original command even if the catalog changed while the tab was closed.
  const pending = checkpoint.command?.body.items;
  const retryOnly = !!pending || save.retryOnly;
  const frozen = save.isPending || retryOnly || checkpoint.conflict;
  const locked = pending ? {
    items: pending, costs: pending.map(item => item.unitCost.toFixed(2)),
    total: pending.reduce((n, item) => n + lineAmount(item.quantity, item.unitCost), 0),
  } : save.locked ? submitted : undefined;
  function pick(product: Product, code?: string, locate = false) {
    if (code) setDraft(state => scanDraft(state, product, code, each));
    else setDraft(state => state.lines.some(row => row.productId === product.id) ? state
      : { ...state, lines: [...state.lines, draftLine(product)], last: undefined });
    if (each ? measuredUnit(product.unit) : direct || locate) quantityFocus.focus(product.id);
  }
  function process(code: string, retry?: ScanIssue, created?: Product) {
    const mode = retry?.mode ?? (each ? "each" : "enter");
    const product = created ?? resolveScan(products, code);
    const reason = setDraft(state => {
      if (!product || product === "ambiguous" || !product.active || !product.trackStock) {
        return rejected(state, code, !product ? "unknown" : product === "ambiguous" ? "ambiguous"
          : !product.active ? "inactive" : "untracked", mode);
      }
      return scanDraft(state, product, codeKey(code), mode !== "enter");
    }, retry);
    const measured = !!product && product !== "ambiguous" && measuredUnit(product.unit);
    if (!reason && product && product !== "ambiguous") {
      if (mode === "enter" || measured) quantityFocus.focus(product.id);
      else if (retry) scanner.current?.focus();
    }
    return { reason, result: outcome(reason, measured, mode) };
  }
  function registered(product: Product) {
    setRegistration(undefined);
    if (!registerCode || !canCreate || frozen || product.storeId !== selectedStore?.id) return;
    if (!product.active || !product.trackStock) {
      toast.error(t("purchase.changedProduct"));
      return;
    }
    remember(product);
    if (registration?.issue) process(registerCode, registration.issue, product);
    else pick(product, registerCode, true);
  }
  function update(line: DraftLine, patch?: { quantity?: DraftLine["quantity"]; unitCost?: string }) {
    setDraft(state => ({
      ...state,
      lines: patch ? state.lines.map(row => row.productId === line.productId ? { ...row, ...patch } : row)
        : state.lines.filter(row => row.productId !== line.productId),
      // Undoing a first scan removes its row. Never let it erase a cost entered afterwards.
      last: state.last?.productId === line.productId && (!patch || patch.quantity || !state.last.undo?.previous) ? undefined : state.last,
    }));
  }
  const reviewCodes = (summary = false) => <ScanIssues issues={issues} summary={summary}
    canRegister={code => canCreate && lines.length < 200 && !resolveScan(products, code)}
    register={issue => setRegistration({ code: issue.code, issue })}
    retry={(issue, code) => process(code, issue).reason}
    leaveOut={issue => { setDraft(state => resolveIssue(state, issue, true)); scanner.current?.focus(); }} />;
  const feedback = <>
    {each && last && lastLine && lastProduct && <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-1.5">
      <p role="status" aria-atomic="true" className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
        <span className="block">{ar ? "آخر صنف" : "Last item"} · <bdi className="font-semibold">{stockLabel(catalogName(lastProduct, locale), lastProduct)}</bdi></span>
        {measuredUnit(lastLine.unit) ? t("count.weigh") : <>{t("common.quantity")} · <bdi className="font-semibold">{lastLine.quantity.text} {t(`products.unit.${lastLine.unit}`)}</bdi></>}
      </p>
      {!measuredUnit(lastLine.unit) && <Button type="button" variant="secondary" size="sm" disabled={frozen}
        onClick={() => { pick(lastProduct, last.code); scanner.current?.focus(); }}><bdi dir="ltr">+1</bdi></Button>}
      {last.undo && <Button type="button" variant="outline" size="sm" disabled={frozen} onClick={() => {
        setDraft(undoDraftScan);
        scanner.current?.focus();
      }}><Undo2 className="rtl:-scale-x-100" />{ar ? "تراجع" : "Undo"}</Button>}
    </div>}
  </>;
  return <>
    <PageHeader title={direct ? t("purchase.direct") : order?.orderNumber ?? t("purchase.new")} subtitle={direct ? t("purchase.deliveryHint") : undefined} divider={false} />
    {recovery.slot && recovery.unreadable && recovery.reserved === undefined ?
      <p role="alert" className="text-destructive">{ar
        ? "تعذّرت قراءة طلب الاستلام. راجع طلبات الشراء مع المسؤول قبل إدخال أي بضاعة مرة أخرى."
        : "Cannot read the pending delivery. Check purchase orders with a manager before entering goods again."}</p>
      : <RecoveryNotice {...checkpoint} reset={reset} locked={frozen} />}
    {durable && !recovery.key && <p role="alert">{t("ledger.entryUnavailable")}</p>}
    {pending && !save.isPending && !checkpoint.conflict && <p role="status">{ar ? "لم يتأكّد الاستلام. أعد المحاولة بنفس العدّ الأصلي." :
      "Delivery not confirmed. Try again with the original count."}</p>}
    <fieldset className="min-w-0 space-y-4" disabled={frozen || checkpoint.unreadable}>
      <div className="space-y-3 rounded-2xl bg-card p-3.5 sm:p-4">
        <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_12rem] sm:gap-3">
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">{t("bills.supplier")}
            <NativeSelect value={supplier} onChange={e => choose(e.target.value)} disabled={!suppliers.isSuccess}>
              <option value="">{t("bills.supplierSelected")}</option>
              {suppliers.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </label>
          <Button variant="secondary" className="min-h-11 whitespace-normal" onClick={() => setAdding(true)}><Plus />{t("suppliers.add")}</Button>
        </div>
        {saved && supplier && suppliers.isSuccess && !supplierValid && <p role="alert" className="text-destructive">{t("bills.supplierSelected")}</p>}
        {suppliers.isError && <QueryState query={suppliers} />}
        {direct && catalog.isSuccess && <div role="group" aria-label={ar ? "طريقة الاستلام" : "Receiving mode"} className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {[false, true].map(value => <Button type="button" variant="choice" size="sm" key={String(value)} aria-pressed={each === value}
            className="whitespace-normal px-2" onClick={() => {
              setEach(value);
              if (scanner.current) {
                scanner.current.inputMode = value ? "none" : "text";
                scanner.current.focus();
                scanner.current.select();
              }
            }}>{value ? (ar ? "امسح كل قطعة" : "Scan each item") : (ar ? "امسح ثم أدخل الكمية" : "Scan then enter quantity")}</Button>)}
        </div>}
        {catalog.isSuccess ? <div className="grid grid-cols-1 items-start gap-2 sm:gap-3 sm:has-[>button]:grid-cols-[minmax(0,1fr)_12rem]">
          <StockPicker products={products} chosen={[...selected]} limit={200} onPick={pick} onRepeat={(product, code) => pick(product, code, true)}
            onCode={direct ? code => process(code).result : undefined}
            cameraFeedback={direct ? <>{reviewCodes(true)}{feedback}</> : undefined}
            continuous={each} inputRef={scanner}
            disabled={checkpoint.unreadable || frozen || !!registerCode || adding}
            onRegister={canCreate && lines.length < 200 ? code => setRegistration({ code }) : undefined}>
            {reviewCodes()}{feedback}
          </StockPicker>
          {!direct && low.length > 0 && lines.length < 200 && <Button variant="secondary" className="min-h-11 whitespace-normal" onClick={() => {
            setSuggested(true);
            setDraft(state => ({ ...state, lines: [...state.lines, ...low.slice(0, 200 - state.lines.length).map(p =>
              draftLine(p, Math.max(1, (qtyUnits(p.lowStockThreshold ?? 0) - qtyUnits(p.stockQty ?? 0)) / 1000)))] }));
          }}>
            {t("stock.reorder")} ({Math.min(200 - lines.length, low.length)})
          </Button>}
        </div> : <QueryState query={catalog} />}
        {suggested && !!lines.length && <p role="status" className="rounded-xl bg-[hsl(var(--info-soft))] px-3 py-2 text-sm text-[hsl(var(--info))]">{t("stock.reorderHint")}</p>}
      </div>
      {!lines.length ? <p className="text-sm text-muted-foreground">{t("purchase.addHint")}</p> :
        <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">{lines.map((line, index) => {
          const product = byId.get(line.productId);
          const review = !locked && product && (changedEstimate(line) || draftNeedsQuote(product, line.estimate) || line.estimate == null);
          const item = locked?.items[index] ?? changes[index];
          const source = product ?? order?.items.find(i => i.productId === line.productId);
          const name = source && ("productName" in source ? productName(source, locale) : catalogName(source, locale));
          const label = stockLabel(name ?? "", source);
          const unit = line.unit;
          const costLabel = t("purchase.cost") + (measuredUnit(unit) ? " / " + t(`products.unit.${unit}`) : "");
          const invalid = !!line.quantity.text && !countOf(line.quantity, unit);
          return <li key={line.productId} className="grid min-w-0 grid-cols-1 items-center gap-2 p-3 [overflow-wrap:anywhere] sm:gap-4 sm:px-4 [@container(min-width:46rem)]:grid-cols-[minmax(0,1fr)_22rem_9rem]">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <bdi className="block font-semibold">{name}</bdi>
                <span className="text-sm text-muted-foreground">{t(`products.unit.${unit}`)} <bdi>{stockCodes(source)}</bdi></span>
                {review && <SupplierCostHint product={product} id={"basis-" + line.productId} />}
              </div>
              <Button size="icon" variant="ghost" className="shrink-0" aria-label={t("stock.remove") + " " + label} onClick={() => update(line)}><X /></Button>
            </div>
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-2 text-sm">
              <QuantityInput id={quantityFocus.id(line.productId)} onKeyDown={returnToScanner} unit={unit} value={line.quantity} onValueChange={quantity => update(line, { quantity })}
                label={t("common.quantity")} nameDetail={label} aria-invalid={invalid} />
              <label className="grid min-w-0 gap-1 font-medium">{costLabel}
                <AmountInput onKeyDown={returnToScanner} value={locked?.costs[index] ?? costs[index]} required aria-describedby={review ? "basis-" + line.productId : undefined}
                  onValueChange={unitCost => update(line, { unitCost })} aria-label={costLabel + " " + label} />
              </label>
            </div>
            {((!currentProduct(line, product) || !ownsCodes(line.productId, line.scannedCodes)) && catalog.isSuccess) ? <p role="alert" className="text-sm text-destructive">{t("purchase.changedProduct")}</p> :
              invalid ? <span role="alert" className="text-sm text-destructive">{t(measuredUnit(unit) ? "purchase.invalid" : "catalog.whole")}</span>
              : <bdi className="num text-end font-semibold">{item ? money(lineAmount(item.quantity, item.unitCost) / 100) : "—"}</bdi>}
          </li>;
        })}</ul>}
      <div className="min-w-0 rounded-2xl bg-card p-2">
        <button type="button" aria-expanded={showOptional} onClick={() => setShowOptional(open => !open)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-base font-semibold hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
          <span>{t("purchase.optional")}</span>
          {showOptional ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
        </button>
        {showOptional && <div className="grid min-w-0 grid-cols-1 gap-3 px-2.5 pb-2.5 pt-2 text-sm font-medium sm:grid-cols-[14rem_minmax(0,1fr)]">
          <label className="grid min-w-0 gap-1.5">{t("purchase.expect")}<Input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
          <label className="grid min-w-0 gap-1.5">{t("common.note")}<Input dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label>
        </div>}
      </div>
    </fieldset>
    <DocumentBar label={t(durable && retryOnly ? "common.retry" : direct ? "purchase.checkDelivery" : "purchase.save")} disabled={checkpoint.conflict || (!retryOnly && !valid)} busy={save.isPending} onConfirm={() => (retryOnly || checkpoint.prepare()) && save.mutate(undefined, {
      onError: error => { if (purchaseError(error) === "purchase.costChanged" || items.some(item => item.scannedCodes)) void catalog.refetch(); },
    })} onCancel={() => { if (retryOnly || checkpoint.conflict || checkpoint.unreadable || checkpoint.prepare()) onCancel(); }}
      error={save.error ? t(purchaseError(save.error)) : total >= 1e12 ? t("purchase.invalid") : review ? t("purchase.reviewDraft") : undefined}>
      <span className="text-sm">{t("purchase.estimate")}</span>
      <bdi className="num text-xl font-bold">{locked || (items.length === lines.length && total < 1e12) ? money((locked?.total ?? total) / 100) : "—"}</bdi>
    </DocumentBar>
    {adding && <SupplierEditor onClose={() => setAdding(false)} onSave={s => choose(s.id)} />}
    {canCreate && registerCode && <QuickProduct code={registerCode} onCreated={registered} onClose={() => setRegistration(undefined)} />}
  </>;
}
