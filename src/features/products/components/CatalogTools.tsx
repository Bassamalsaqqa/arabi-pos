import { lazy, Suspense, useState } from "react";
import { Download, FileUp, Printer, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCsvFilename } from "@/hooks/useCsvFilename";
import { useI18n } from "@/i18n/I18nProvider";
import type { Category, Product } from "@/types";
import { downloadCsv, productsToCsv } from "../utils/catalogCsv";
import { CatalogImportDialog } from "./CatalogImportDialog";
import { BulkDialog } from "./BulkDialog";

const LabelsDialog = lazy(() => import("./LabelsDialog"));

interface CatalogToolsProps {
  products: Product[];
  categories: Category[];
  selected: Product[];
  onChanged: () => void;
}

export function CatalogTools({ products, categories, selected, onChanged }: CatalogToolsProps) {
  const { t } = useI18n();
  const csvFilename = useCsvFilename();
  const [dialog, setDialog] = useState<"import" | "bulk" | "labels">();
  const close = () => setDialog(undefined);
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-2 [&>button]:whitespace-normal">
      {selected.length ? <>
        <Button variant="secondary" size="sm" onClick={() => setDialog("labels")}><Printer />{t("products.labels")}</Button>
        <Button size="sm" onClick={() => setDialog("bulk")}><SlidersHorizontal />{t("products.bulk")}</Button>
      </> : <>
        <Button size="sm" variant="secondary" className="px-2" aria-label={t("products.import")} title={t("products.import")} onClick={() => setDialog("import")}>
          <FileUp className="hidden sm:block" /><span className="hidden sm:inline">{t("products.import")}</span>
          <span className="sm:hidden">{t("file.import")}</span>
        </Button>
        {!!products.length && <Button size="sm" variant="secondary" className="max-sm:px-2" aria-label={t("products.export")} title={t("products.export")}
          onClick={() => downloadCsv(productsToCsv(products, categories), csvFilename("catalog.csv"))}>
          <Download className="hidden sm:block" /><span className="hidden sm:inline">{t("products.export")}</span>
          <span className="sm:hidden">{t("file.export")}</span>
        </Button>}
      </>}
    </div>
    {dialog === "import" && <CatalogImportDialog categories={categories} onClose={close} onChanged={onChanged} />}
    {dialog === "bulk" && <BulkDialog selected={selected} onClose={close} onChanged={() => { close(); onChanged(); }} />}
    {dialog === "labels" && <Suspense fallback={<span role="status">{t("common.loading")}</span>}>
      <LabelsDialog products={selected} onClose={close} />
    </Suspense>}
  </>;
}
