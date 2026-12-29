import { useId, useState } from "react";
import { Download, FileUp } from "lucide-react";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CatalogImportPreview, CatalogImportRow, ImportPolicy } from "@/services/api/products";
import { ApiError } from "@/services/http";
import type { Category } from "@/types";
import { catalogName } from "@/utils/catalog";
import { catalogColumns, catalogExample, decodeCatalog, downloadCsv, fields, inspectCsv, mapCatalogRows,
  type CatalogSheet, type Mapping } from "../utils/catalogCsv";
import { PreviewRows } from "./PreviewRows";

const fileErrors: Record<string, [string, string]> = {
  too_large: ["حجم الملف يتجاوز 4 ميغابايت.", "Choose a file up to 4 MB."],
  too_many: ["قسّم الملف إلى دفعات من 1000 صف أو أقل.", "Split the file into batches of up to 1,000 rows."],
  too_many_columns: ["استخدم 80 عموداً أو أقل.", "Use at most 80 columns."],
  width: ["عدد الخانات مختلف في الصف", "Wrong number of columns on row"],
  encoding: ["احفظ الملف بترميز UTF-8 ثم أعد المحاولة.", "Save as UTF-8 and try again."],
  duplicate: ["اختر اسماً مختلفاً لكل عمود.", "Choose a different name for each column."],
  missing_headers: ["اربط أعمدة الاسم والفئة وسعر البيع.", "Map name, category and price."],
};

type Selection = CatalogSheet & { encoding: string; filename: string };
type Batch = { rows: CatalogImportRow[]; preview: CatalogImportPreview };

export function CatalogImportDialog({ categories, onClose, onChanged }: {
  categories: Category[]; onClose: () => void; onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const fileId = useId();
  const [sheet, setSheet] = useState<Selection>();
  const [batch, setBatch] = useState<Batch>();
  const [policy, setPolicy] = useState<ImportPolicy>("create");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const network = useNetworkStatus();
  const success = () => {
    toast.success(t("products.import.done"));
    onChanged();
    onClose();
  };
  const failure = (reason: unknown) => {
    const [code, line] = reason instanceof Error ? reason.message.split(":") : [];
    const explanation = code && fileErrors[code]?.[ar ? 0 : 1];
    setError(explanation ? [explanation, line].filter(Boolean).join(" ") : t("products.import.invalid"));
  };
  const load = async (file: File) => {
    setError("");
    setSheet(undefined);
    setPending(true);
    setPolicy("create");
    try {
      if (file.size > 4 * 1024 * 1024) throw new Error("too_large");
      const { encoding, text } = decodeCatalog(new Uint8Array(await file.arrayBuffer()));
      setSheet({ ...inspectCsv(text), filename: file.name, encoding });
    } catch (reason) { failure(reason); }
    finally { setPending(false); }
  };
  const check = async () => {
    if (!sheet || pending) return;
    let rows: CatalogImportRow[];
    try { rows = mapCatalogRows(sheet); }
    catch (reason) { failure(reason); return; }
    setPending(true);
    setError("");
    try {
      if (network.status === "offline") await network.retry();
      const preview = await api.products.previewImport(rows, policy);
      if (preview.applied) { success(); return; }
      setBatch({ rows, preview });
    } catch { setError(t("common.loadError")); }
    finally { setPending(false); }
  };
  const apply = async () => {
    if (!batch?.preview.previewId || pending || batch.preview.summary.invalid) return;
    setPending(true);
    setError("");
    try {
      if (network.status === "offline") await network.retry();
      await api.products.applyImport(batch.rows, policy, batch.preview.previewId);
      success();
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 422) {
        setBatch(undefined);
        setError(ar ? "تغيّرت بيانات المنتجات أو أحد الرموز. راجع المعاينة مجدداً." : "Product details or codes changed. Preview the file again.");
      } else setError(ar ? "لم يتأكد الحفظ. أعد المحاولة بالملف نفسه." : "Save unconfirmed. Retry with this same file.");
    } finally { setPending(false); }
  };

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-w-2xl rounded-3xl [@media(max-height:32rem)]:gap-2 [@media(max-height:32rem)]:p-3 [@media(min-height:32rem)]:grid-rows-[auto_minmax(8rem,1fr)_auto]" aria-busy={pending}>
      <DialogHeader>
        <DialogTitle>{t(batch ? "products.import.preview" : "products.import")}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {sheet ? <>
            {batch && <><bdi>{sheet.filename}</bdi> · </>}
            <bdi>{sheet.encoding}</bdi> · {sheet.rows.length} {ar ? "صف" : sheet.rows.length === 1 ? "row" : "rows"}
          </> : ar ? "حتى 1000 منتج في الملف. استخدم فئات موجودة في هذا الفرع." : "Up to 1,000 products per file. Use categories from this branch."}
        </DialogDescription>
      </DialogHeader>
      <div className="scroll-soft min-w-0 space-y-3 p-1 [@media(min-height:32rem)]:overflow-y-auto">
        {batch ? <PreviewRows preview={batch.preview} categories={categories} /> : <>
          <div className="flex flex-wrap items-center gap-2.5 rounded-2xl bg-muted/45 p-3.5">
            <div className="flex w-full flex-wrap items-baseline gap-x-2 gap-y-1 text-sm [overflow-wrap:anywhere]">
              <span id={fileId + "-label"} className="font-semibold">{ar ? "ملف المنتجات" : "Product file"}</span>
              <span role="status" id={fileId + "-status"} className="text-muted-foreground">
                {sheet ? <bdi>{sheet.filename}</bdi> : pending ? t("common.loading") : ar ? "لم تختر ملفًا بعد" : "No file selected"}
              </span>
            </div>
            <label className="relative max-w-full">
              <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" disabled={pending} className="peer sr-only"
                aria-labelledby={fileId + "-label " + fileId + "-action"} aria-describedby={fileId + "-status"}
                onChange={e => { const file = e.target.files?.[0]; if (file) void load(file); e.target.value = ""; }} />
              <span id={fileId + "-action"} className={buttonVariants({ variant: "secondary",
                className: "min-h-11 cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:cursor-not-allowed peer-disabled:opacity-60",
              })}>
                <FileUp aria-hidden />{ar ? "اختر ملفًا" : "Choose file"}
              </span>
            </label>
            <Button variant="outline" className="min-h-11" onClick={() => {
              const category = categories.find(c => c.active);
              downloadCsv(catalogExample(category ? catalogName(category, locale) : ar ? "عام" : "General"), "products-example.csv");
            }}><Download />{ar ? "تنزيل نموذج" : "Download example"}</Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {ar ? "في Excel اختر «نص» لعمودي الباركود ورمز الصنف حتى تبقى الأصفار في البداية. اكتب السعر مثل 1.05 أو ١٫٠٥."
              : "In Excel, set barcode and SKU to Text to keep leading zeros. Enter prices like 1.05 or ١٫٠٥."}
          </p>
          {sheet && <>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-muted/40 px-3 font-medium">
              <input className="size-5 shrink-0 accent-primary" type="checkbox" disabled={pending} checked={policy === "update"}
                onChange={e => setPolicy(e.target.checked ? "update" : "create")} />
              {ar ? "تحديث المنتجات المطابقة بالرمز أيضاً" : "Also update products with matching codes"}
            </label>
            <p className="text-sm text-muted-foreground">{ar
              ? "الخانات الفارغة تُبقي البيانات كما هي. الكمية الافتتاحية للأصناف الجديدة فقط."
              : "Blank cells keep existing values. Opening quantities apply only to new products."}</p>
            <h3 className="text-base font-bold">{ar ? "طابق الأعمدة" : "Match columns"}</h3>
            <div className="divide-y rounded-2xl bg-muted/35 px-3">
              {sheet.headers.map((header, index) => (
                <label key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-2 py-2.5">
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
                    <bdi className="font-semibold">{header}</bdi>
                    <bdi className="mt-1 block truncate text-muted-foreground">{sheet.rows[0][index] || "—"}</bdi>
                  </span>
                  <NativeSelect disabled={pending}
                    aria-label={header} value={sheet.mapping[index]} onChange={event => {
                      const mapping: Mapping = [...sheet.mapping];
                      mapping[index] = event.target.value as Mapping[number];
                      setSheet({ ...sheet, mapping });
                      setError("");
                    }}>
                    <option value="">{ar ? "تجاهل" : "Skip"}</option>
                    {fields.map(f => <option key={f} value={f}>{catalogColumns[f][ar ? 0 : 1]}</option>)}
                  </NativeSelect>
                </label>
              ))}
            </div>
          </>}
        </>}
      </div>
      <div className="space-y-2">
        {error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => { if (batch) { setBatch(undefined); setError(""); } else onClose(); }}>
            {batch ? ar ? "تعديل الأعمدة" : "Edit columns" : t("common.cancel")}
          </Button>
          {batch ? <Button disabled={pending || !!batch.preview.summary.invalid || !batch.preview.previewId} onClick={apply}>
            {t(pending ? "common.loading" : error ? "common.retry" : "products.import.apply")}
          </Button> : <Button disabled={!sheet || pending} onClick={check}>{pending ? t("common.loading") : ar ? "معاينة" : "Preview"}</Button>}
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
