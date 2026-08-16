import { useEffect, useRef, useState } from "react";
import { Download, FileUp, Printer, SlidersHorizontal } from "lucide-react";
import JsBarcode from "jsbarcode";
import { toast } from "sonner";
import { api } from "@/services/api";
import type { CatalogImportPreview, ProductBulkUpdate } from "@/services/api/products";
import type { Category, Product } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";
import { parseLocalizedNumber } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCsv, parseCatalogCsv, productsToCsv } from "../utils/catalogCsv";

interface CatalogToolsProps {
  products: Product[];
  categories: Category[];
  selected: Product[];
  onChanged: () => void;
}

export function CatalogTools({ products, categories, selected, onChanged }: CatalogToolsProps) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importRows, setImportRows] = useState<ReturnType<typeof parseCatalogCsv>>([]);
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importKey, setImportKey] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [labelsOpen, setLabelsOpen] = useState(false);

  const inspectFile = async (file?: File) => {
    if (!file) return;
    try {
      const rows = parseCatalogCsv(await file.text());
      const result = await api.products.previewImport(rows);
      setImportRows(rows);
      setPreview(result);
      setImportKey(createClientId());
      setImportOpen(true);
    } catch {
      toast.error(t("products.import.invalid"));
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => inspectFile(event.target.files?.[0])} />
        <Button variant="outline" onClick={() => fileRef.current?.click()}><FileUp className="h-4 w-4 me-2" />{t("products.import")}</Button>
        <Button variant="outline" onClick={() => downloadCsv(productsToCsv(products, categories), "catalog.csv")}><Download className="h-4 w-4 me-2" />{t("products.export")}</Button>
        <Button variant="outline" disabled={!selected.length} onClick={() => setLabelsOpen(true)}><Printer className="h-4 w-4 me-2" />{t("products.labels")}</Button>
        <Button variant="outline" disabled={!selected.length} onClick={() => setBulkOpen(true)}><SlidersHorizontal className="h-4 w-4 me-2" />{t("products.bulk")}</Button>
      </div>
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} preview={preview} onApply={async () => {
        await api.products.applyImport(importRows, importKey);
        setImportOpen(false);
        onChanged();
        toast.success(t("products.import.done"));
      }} />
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

function ImportDialog({ open, onClose, preview, onApply }: { open: boolean; onClose: () => void; preview: CatalogImportPreview | null; onApply: () => Promise<void> }) {
  const { t } = useI18n();
  return <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
    <DialogContent className="max-w-3xl">
      <DialogHeader><DialogTitle>{t("products.import.preview")}</DialogTitle></DialogHeader>
      {preview && <>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="surface-soft p-3"><strong className="num">{preview.summary.create}</strong><div className="text-xs">{t("products.import.create")}</div></div>
          <div className="surface-soft p-3"><strong className="num">{preview.summary.update}</strong><div className="text-xs">{t("products.import.update")}</div></div>
          <div className="surface-soft p-3"><strong className="num text-destructive">{preview.summary.invalid}</strong><div className="text-xs">{t("products.import.invalidRows")}</div></div>
        </div>
        <div className="max-h-72 overflow-auto border rounded-md">
          <table className="data-table"><thead><tr><th>{t("common.name")}</th><th>{t("common.status")}</th><th>{t("common.error")}</th></tr></thead>
            <tbody>{preview.rows.map((row) => <tr key={row.row}><td>{String(row.data.name ?? "")}</td><td>{row.action}</td><td className="text-xs text-destructive">{row.errors.join(", ")}</td></tr>)}</tbody>
          </table>
        </div>
      </>}
      <DialogFooter><Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button><Button disabled={!preview || preview.summary.invalid > 0} onClick={onApply}>{t("products.import.apply")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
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
