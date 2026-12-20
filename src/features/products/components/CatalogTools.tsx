import { useEffect, useRef, useState } from "react";
import { Download, FileUp, Printer, SlidersHorizontal } from "lucide-react";
import JsBarcode from "jsbarcode";
import { toast } from "sonner";
import { api } from "@/services/api";
import type { ProductBulkUpdate } from "@/services/api/products";
import type { Category, Product } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";
import { parseLocalizedNumber } from "@/utils/numbers";
import { CatalogImportDialog } from "./CatalogImportDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCsv, productsToCsv } from "../utils/catalogCsv";

interface CatalogToolsProps {
  products: Product[];
  categories: Category[];
  selected: Product[];
  onChanged: () => void;
}

export function CatalogTools({ products, categories, selected, onChanged }: CatalogToolsProps) {
  const { t } = useI18n();
  const [importOpen, setImportOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => setImportOpen(true)}><FileUp className="h-4 w-4 me-2" />{t("products.import")}</Button>
        <Button variant="outline" onClick={() => downloadCsv(productsToCsv(products, categories), "catalog.csv")}><Download className="h-4 w-4 me-2" />{t("products.export")}</Button>
        <Button variant="outline" disabled={!selected.length} onClick={() => setLabelsOpen(true)}><Printer className="h-4 w-4 me-2" />{t("products.labels")}</Button>
        <Button variant="outline" disabled={!selected.length} onClick={() => setBulkOpen(true)}><SlidersHorizontal className="h-4 w-4 me-2" />{t("products.bulk")}</Button>
      </div>
      {importOpen && <CatalogImportDialog categories={categories} onClose={() => setImportOpen(false)} onChanged={onChanged} />}
      <BulkDialog open={bulkOpen} onClose={() => setBulkOpen(false)} productIds={selected.map((product) => product.id)} onApply={async (input) => {
        await api.products.bulkUpdate(input);
        setBulkOpen(false);
        onChanged();
        toast.success(t("common.save"));
      }} />
      <LabelsDialog open={labelsOpen} onClose={() => setLabelsOpen(false)} products={selected} />
    </>
  );
}

function BulkDialog({ open, onClose, productIds, onApply }: { open: boolean; onClose: () => void; productIds: string[]; onApply: (input: ProductBulkUpdate) => Promise<void> }) {
  const { t } = useI18n();
  const [operation, setOperation] = useState<ProductBulkUpdate["operation"]>("set_price");
  const [value, setValue] = useState("");
  const submit = () => onApply(operation === "set_sold_out"
    ? { productIds, operation, value: value === "true" }
    : { productIds, operation, value: parseLocalizedNumber(value) });
  return <Dialog open={open} onOpenChange={(next) => !next && onClose()}><DialogContent>
    <DialogHeader><DialogTitle>{t("products.bulk")}</DialogTitle></DialogHeader>
    <div className="space-y-3">
      <div className="text-sm text-muted-foreground">{t("products.selected")}: <span className="num">{productIds.length}</span></div>
      <Label>{t("common.actions")}</Label>
      <Select value={operation} onValueChange={(next) => { setOperation(next as ProductBulkUpdate["operation"]); setValue(""); }}>
        <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
          <SelectItem value="set_price">{t("products.bulk.setPrice")}</SelectItem><SelectItem value="set_cost">{t("products.bulk.setCost")}</SelectItem>
          <SelectItem value="adjust_price_percent">{t("products.bulk.pricePercent")}</SelectItem><SelectItem value="adjust_cost_percent">{t("products.bulk.costPercent")}</SelectItem>
          <SelectItem value="set_sold_out">{t("products.soldOut")}</SelectItem>
        </SelectContent>
      </Select>
      {operation === "set_sold_out" ? <Select value={value} onValueChange={setValue}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="true">{t("products.soldOut")}</SelectItem><SelectItem value="false">{t("products.available")}</SelectItem></SelectContent></Select>
        : <Input value={value} onChange={(event) => setValue(event.target.value)} inputMode="decimal" className="num text-end" />}
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button disabled={value === ""} onClick={submit}>{t("common.save")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function LabelsDialog({ open, onClose, products }: { open: boolean; onClose: () => void; products: Product[] }) {
  const { t } = useI18n();
  const printable = products.filter((product) => product.barcode);
  return <Dialog open={open} onOpenChange={(next) => !next && onClose()}><DialogContent className="max-w-3xl">
    <DialogHeader><DialogTitle>{t("products.labels")}</DialogTitle></DialogHeader>
    <div id="catalog-label-sheet" className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[60vh] overflow-auto">
      {printable.map((product) => <div key={product.id} className="border p-3 text-center break-inside-avoid bg-white text-black">
        <div className="font-semibold truncate">{product.name}</div>
        <BarcodeSvg value={product.barcode!} />
      </div>)}
      {!printable.length && <div className="col-span-full text-center text-muted-foreground p-8">{t("products.labels.noBarcode")}</div>}
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>{t("common.close")}</Button><Button disabled={!printable.length} onClick={() => window.print()}>{t("products.labels.print")}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function BarcodeSvg({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, value, { format: "CODE128", displayValue: true, height: 44, width: 1.5, margin: 4, fontSize: 12 });
    } catch {
      ref.current.replaceChildren();
    }
  }, [value]);
  return <svg ref={ref} className="w-full max-h-16 my-1" aria-label={value} />;
}
