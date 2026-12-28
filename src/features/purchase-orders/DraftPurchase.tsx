import { useDocumentSave } from "@/hooks/useDocumentSave";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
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
import type { Product, ProductUnit, PurchaseOrder } from "@/types";
import { catalogName, stockCodes, stockLabel } from "@/utils/catalog";
import { measuredUnit, quantityDraft, readMoney, type QuantityDraft } from "@/utils/numbers";
import { lineAmount, qtyUnits } from "@/utils/purchases";
import { countOf, productName, purchaseError } from "./purchase";

type Draft = { productId: string; quantity: QuantityDraft; unit: ProductUnit; unitCost: string };

function draft(product: Product, quantity = measuredUnit(product.unit) ? undefined : 1): Draft {
  return { productId: product.id, unit: product.unit ?? "piece", quantity: quantityDraft(product.unit, quantity), unitCost: product.cost?.toFixed(2) ?? "" };
}

export function DraftPurchase({ order, onSaved, onCancel }: {
  order?: PurchaseOrder; onSaved: (o: PurchaseOrder) => void; onCancel: () => void;
}) {
  const { locale, t } = useI18n();
  const money = useMoney();
  const [supplier, choose] = useState(order?.supplierId ?? "");
  const [adding, setAdding] = useState(false);
  const [suggested, setSuggested] = useState(false);
  const [note, setNote] = useState(order?.note ?? "");
  const [date, setDate] = useState(order?.expectedDate ?? "");
  const [lines, setLines] = useState<Draft[]>(() => order?.items.map(item => ({
    productId: item.productId, unit: item.unit, quantity: quantityDraft(item.unit, item.orderedQuantity), unitCost: item.estimatedUnitCost.toFixed(2),
  })) ?? []);
  const suppliers = useQuery({ queryKey: ["suppliers"], queryFn: api.supplierBills.listSuppliers });
  const catalog = useQuery({ queryKey: ["products", "purchase-orders"], queryFn: () => api.products.list({ active: "active" }) });
  const products = catalog.data ?? [];
  const byId = new Map(products.map(product => [product.id, product]));
  const selected = new Set(lines.map(line => line.productId));
  const low = products.filter(p => p.trackStock && p.active && !selected.has(p.id) && (p.stockQty ?? 0) <= (p.lowStockThreshold ?? 0));
  const changes = lines.map(line => {
    const product = byId.get(line.productId);
    const quantity = countOf(line.quantity, line.unit);
    const unitCost = readMoney(line.unitCost);
    return product?.trackStock && line.unit === (product.unit ?? "piece") && quantity && unitCost != null ? { productId: product.id, quantity, unitCost } : null;
  });
  const items = changes.flatMap(row => row ? [row] : []);
  const total = items.reduce((n, row) => n + lineAmount(row.quantity, row.unitCost), 0);
  const valid = !!supplier && !!lines.length && items.length === lines.length && total < 1e12 && lines.length <= 200;
  const save = useDocumentSave(() => {
      const data = { supplierId: supplier, expectedDate: date || undefined, note: note.trim() || undefined, items };
      return order ? api.purchaseOrders.update(order.id, { ...data, expectedRevision: order.revision }) : api.purchaseOrders.create(data);
    }, onSaved);
  function update(line: Draft, patch: Partial<Draft>) {
    setLines(rows => rows.map(row => row === line ? { ...row, ...patch } : row));
  }
  return <>
    <PageHeader title={order ? order.orderNumber : t("purchase.new")} divider={false} />
    <fieldset className="min-w-0 space-y-4" disabled={save.locked}>
      <div className="grid min-w-0 grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_12rem] sm:gap-3">
        <label className="grid min-w-0 gap-1 text-sm font-medium">{t("bills.supplier")}
          <NativeSelect value={supplier} onChange={e => choose(e.target.value)} disabled={!suppliers.isSuccess}>
            <option value="">{t("bills.supplierSelected")}</option>
            {suppliers.data?.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        </label>
        <Button variant="secondary" className="whitespace-normal" onClick={() => setAdding(true)}><Plus />{t("suppliers.add")}</Button>
      </div>
      {suppliers.isError && <QueryState query={suppliers} />}
      {catalog.isSuccess ? <div className="grid grid-cols-1 items-start gap-2 sm:gap-3 sm:has-[>button]:grid-cols-[minmax(0,1fr)_12rem]">
        <StockPicker products={products} chosen={[...selected]} onPick={p => setLines(rows => [...rows, draft(p)])} />
        {low.length > 0 && lines.length < 200 && <Button variant="secondary" className="whitespace-normal" onClick={() => {
          setSuggested(true);
          setLines(rows => [...rows, ...low.slice(0, 200 - rows.length).map(p =>
            draft(p, Math.max(1, (qtyUnits(p.lowStockThreshold ?? 0) - qtyUnits(p.stockQty ?? 0)) / 1000)))]);
        }}>
          {t("stock.reorder")} ({Math.min(200 - lines.length, low.length)})
        </Button>}
      </div> : <QueryState query={catalog} />}
      {suggested && !!lines.length && <p role="status" className="text-sm">{t("stock.reorderHint")}</p>}
      {!lines.length ? <p className="text-sm text-muted-foreground">{t("purchase.addHint")}</p> :
        <ul className="divide-y rounded-2xl bg-card [container-type:inline-size]">{lines.map((line, index) => {
          const product = byId.get(line.productId);
          const item = changes[index];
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
              </div>
              <Button size="icon" variant="ghost" className="shrink-0" aria-label={t("stock.remove") + " " + label} onClick={() => setLines(rows => rows.filter(row => row !== line))}><X /></Button>
            </div>
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-2 text-sm">
              <QuantityInput unit={unit} value={line.quantity} onValueChange={quantity => update(line, { quantity })}
                label={t("common.quantity")} nameDetail={label} aria-invalid={invalid} />
              <label className="grid min-w-0 gap-1 font-medium">{costLabel}
                <AmountInput value={line.unitCost} onValueChange={unitCost => update(line, { unitCost })} aria-label={costLabel + " " + label} />
              </label>
            </div>
            {((!product?.trackStock || line.unit !== (product.unit ?? "piece")) && catalog.isSuccess) ? <p role="alert" className="text-sm text-destructive">{t("purchase.changedProduct")}</p> :
              invalid ? <span role="alert" className="text-sm text-destructive">{t(measuredUnit(unit) ? "purchase.invalid" : "catalog.whole")}</span>
              : <bdi className="num text-end font-semibold">{item ? money(lineAmount(item.quantity, item.unitCost) / 100) : "—"}</bdi>}
          </li>;
        })}</ul>}
      <details open={!!order?.expectedDate || !!order?.note} className="min-w-0">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">{t("purchase.optional")}</summary>
        <div className="grid min-w-0 grid-cols-1 gap-3 text-sm font-medium sm:grid-cols-[14rem_minmax(0,1fr)]">
          <label className="grid min-w-0 gap-1">{t("purchase.expect")}<Input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
          <label className="grid min-w-0 gap-1">{t("common.note")}<Input dir="auto" maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label>
        </div>
      </details>
    </fieldset>
    <DocumentBar label={t("purchase.save")} disabled={!valid} busy={save.isPending} onConfirm={() => save.mutate()} onCancel={onCancel}
      error={save.error ? t(purchaseError(save.error)) : total >= 1e12 ? t("purchase.invalid") : undefined}>
      <span className="text-sm">{t("purchase.estimate")}</span>
      <bdi className="num text-xl font-bold">{items.length === lines.length && total < 1e12 ? money(total / 100) : "—"}</bdi>
    </DocumentBar>
    {adding && <SupplierEditor onClose={() => setAdding(false)} onSave={s => choose(s.id)} />}
  </>;
}
