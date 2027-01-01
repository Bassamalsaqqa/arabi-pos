import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { prorate } from "@/features/pos/utils/refundPreview";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { api } from "@/services/api";
import type { ProductBulkUpdate } from "@/services/api/products";
import type { Product } from "@/types";
import { catalogName } from "@/utils/catalog";
import { readMoney } from "@/utils/numbers";
import { useCatalogSave } from "@/hooks/useCatalogSave";
import { costPreview, minor } from "@/utils/purchases";
import { PurchaseCost } from "./PurchaseCost";
import { ChangeDirection } from "./StockDialogs";

type Operation = ProductBulkUpdate["operation"];
const names: Record<Operation, TranslationKey> = {
  set_price: "products.bulk.setPrice", set_cost: "products.bulk.setCost",
  adjust_price_percent: "products.bulk.pricePercent", adjust_cost_percent: "products.bulk.costPercent",
  set_sold_out: "products.soldOut",
};

export function BulkDialog({ selected, onClose, onChanged }: {
  selected: Product[]; onClose: () => void; onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const client = useQueryClient();
  const [products] = useState(selected);
  const [operation, setOperation] = useState<Operation>("set_price");
  const [draft, setDraft] = useState("");
  const [decrease, setDecrease] = useState(false);
  const percent = operation.startsWith("adjust");
  const price = operation.includes("price");
  const availability = operation === "set_sold_out";
  const parsed = readMoney(draft, percent);
  const amount = percent && decrease && parsed != null ? -Math.abs(parsed) : parsed;
  const value = availability ? (draft ? draft === "true" : null) : amount;
  const noChange = percent && value === 0;
  const expectedValues: NonNullable<ProductBulkUpdate["expectedValues"]> = {};
  const encode = (value: boolean | number | null) => value == null ? "—" : typeof value === "boolean"
    ? t(value ? "products.soldOut" : "products.available") : money(value / 100);
  let validation = percent && amount != null && (amount < -100 || amount > 10000) ? t("catalog.range") : "";
  const preview = products.map(product => {
    const current = price ? product.price : product.cost;
    const before = availability ? !!product.soldOut : current == null ? null : minor(current);
    const expected = availability || price ? before : costPreview(product);
    const basis = typeof expected === "object" ? expected : null;
    expectedValues[product.id] = expected;
    let after: number | boolean | null = value;
    if (typeof value === "number") {
      const cents = minor(value);
      after = cents;
      if (percent) {
        if (before == null) validation = t("catalog.missingCost");
        // Apply basis points to the receipt ratio before rounding once to cents.
        after = typeof before === "number" && !validation
          ? prorate(basis?.amountCents ?? before, 10000 + cents, basis ? 10 * basis.quantityUnits : 10000) : null;
      }
      if (after != null && after > 999999999999) validation = t("catalog.excess");
    }
    const original = basis ? <PurchaseCost product={product} /> : <bdi>{encode(before)}</bdi>;
    return { product, original, after };
  });
  const { submit, pending, error, resetError } = useCatalogSave(async () => {
    const expectedSaleUnits = Object.fromEntries(products.map(p => [p.id, p.unit ?? "piece"]));
    const shared = { productIds: products.map(p => p.id), expectedValues, expectedSaleUnits };
    try {
      return await api.products.bulkUpdate(operation === "set_sold_out"
        ? { ...shared, operation, value: draft === "true" } : { ...shared, operation, value: amount! });
    } catch (reason) {
      void client.invalidateQueries({ queryKey: ["products"] });
      throw reason;
    }
  }, onChanged);
  const columns = "grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 py-3 text-sm tabular-nums [overflow-wrap:anywhere] sm:text-base [&>:last-child]:text-end";
  return <Dialog open onOpenChange={next => { if (!next && !pending) onClose(); }}>
    <DialogContent className="max-w-xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-3xl" aria-busy={pending}>
      <DialogHeader><DialogTitle>{t("products.bulk")} · {products.length}</DialogTitle></DialogHeader>
      <div className="scroll-soft min-h-0 space-y-3 overflow-y-auto p-1">
        <fieldset disabled={pending} className={`grid min-w-0 gap-3 text-sm font-medium ${percent ? "" : "sm:grid-cols-2"}`}>
          <label className="grid min-w-0 content-start gap-1.5">{t("common.actions")}
            <NativeSelect value={operation} onChange={event => {
              setOperation(event.target.value as Operation);
              setDecrease(false);
              setDraft("");
              resetError();
            }}>
              {Object.entries(names).map(([op, key]) => <option value={op} key={op}>{t(key)}</option>)}
            </NativeSelect>
          </label>
          {percent && <ChangeDirection label={t("catalog.percent")} text={draft} decrease={decrease}
            onChange={(subtract, text) => { setDecrease(subtract); setDraft(text); }} />}
          {availability ? <label className="grid gap-1.5">{t("common.status")}
            <NativeSelect value={draft} onChange={event => setDraft(event.target.value)}>
              <option value="" disabled>—</option>
              <option value="true">{t("products.soldOut")}</option>
              <option value="false">{t("products.available")}</option>
            </NativeSelect>
          </label> : <div className="grid content-start gap-1.5">
            <label htmlFor="bulk-value">{t(percent ? "catalog.percent" : price ? "common.price" : "common.cost")}</label>
            <AmountInput explainMoneyError id="bulk-value" signed={percent} value={draft} onValueChange={setDraft} />
          </div>}
        </fieldset>
        <div className="divide-y rounded-2xl bg-muted/40 px-3">
          <div className={columns + " font-semibold text-muted-foreground"}><span>{t("common.name")}</span>
            <span>{t("catalog.before")}</span><span>{t("catalog.new")}</span></div>
          {preview.map(({ product, original, after }) => <div key={product.id} className={columns}>
            <span className="font-medium"><bdi>{catalogName(product, locale)}</bdi>
              {!availability && <span className="block text-sm text-muted-foreground">{t(`products.unit.${product.unit ?? "piece"}`)}</span>}
            </span>{original}
            <span className="font-bold">{noChange ? original : <bdi>{validation ? "—" : encode(after)}</bdi>}</span>
          </div>)}
        </div>
      </div>
      <div className="space-y-2">
        {(error || validation) && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{error || validation}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={pending || noChange || !!validation || value == null || error === t("catalog.stale")} onClick={() => submit()}>
            {t(pending ? "common.loading" : "common.save")}</Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
