import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import type { Category } from "@/types";
import type { CatalogImportPreview } from "@/services/api/products";
import { formatQuantity } from "@/utils/numbers";
import { catalogName } from "@/utils/catalog";
import { PurchaseCost } from "./PurchaseCost";

const messages: Record<string, [string, string]> = {
  name_required: ["اكتب اسماً حتى 160 حرفاً.", "Use a name up to 160 characters."],
  category_not_found: ["اختر فئة نشطة من هذا الفرع.", "Choose an active category from this branch."],
  category_ambiguous: ["أكثر من فئة بهذا الاسم. ميّز اسم الفئة.", "More than one category has this name. Rename one first."],
  price_invalid: ["أدخل سعر البيع مثل 1.05.", "Enter a price like 1.05."],
  cost_invalid: ["أدخل تكلفة موجبة أو صفراً بمنزلتين عشريتين.", "Use a nonnegative cost with up to two decimals."],
  cost_basis_invalid: ["أدخل تكلفة الوحدة فقط، أو اتركها فارغة وأدخل إجمالي التكلفة وكمية الشراء. تأكّد من الكمية واستخدم منزلتين عشريتين للمبلغ كحد أقصى.", "Enter unit cost alone, or leave it blank and enter a positive total cost and purchase quantity. Check the unit and use up to two decimals for money."],
  cost_basis_conflict: ["تكلفة الشراء تختلف عن المسجّلة. اترك إجمالي التكلفة وكمية الشراء فارغين للحفاظ على التكلفة الحالية.", "Purchase cost differs from this product. Clear total cost and purchase quantity to keep the current cost."],
  lowStockThreshold_invalid: ["تحقق من حد التنبيه ووحدة القياس.", "Check the low stock threshold against the unit."],
  openingQty_invalid: ["تحقق من الكمية ووحدة القياس.", "Check the opening quantity against the unit."],
  opening_existing: ["استخدم الجرد لتصحيح مخزون منتج موجود.", "Use a stock count to correct existing stock."],
  opening_tracking: ["فعّل تتبع المخزون للكمية الافتتاحية.", "Enable tracking to add opening stock."],
  boolean_invalid: ["استخدم نعم أو لا فقط.", "Use yes or no."],
  code_invalid: ["استخدم رمزاً حتى 80 حرفاً.", "Use a code up to 80 characters."],
  unit_invalid: ["الوحدات المتاحة piece، box، kg، liter.", "Use piece, box, kg or liter."],
  productType_invalid: ["اختر retail_item أو prepared_item أو service.", "Choose retail_item, prepared_item or service."],
  edit_tracking_separately: ["غيّر الوحدة أو التتبع أو الأرشفة من صفحة المنتج.", "Change tracking, unit or archive status on the product page."],
  archived_product: ["الرمز لمنتج مؤرشف. راجعه قبل الاستيراد.", "This code belongs to an archived product. Review it first."],
  existing_product: ["الرمز موجود. اختر تحديث المنتجات إذا كان هذا مقصوداً.", "This code exists. Enable updates if intended."],
  duplicate_target: ["أبقِ صفاً واحداً لكل منتج.", "Keep only one row for each product."],
  code_duplicate_in_file: ["الرمز مكرر في الملف.", "A code is repeated in the file."],
  codes_match_different_products: ["الرمزان يخصان منتجين مختلفين.", "The codes identify different products."],
  name_needs_code: ["منتج بنفس الاسم والفئة. أضف رمزاً فريداً.", "This name and category already exist. Add a unique code."],
};

export function PreviewRows({ preview, categories }: { preview: CatalogImportPreview; categories: Category[] }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const [onlyErrors, setOnlyErrors] = useState(!!preview.summary.invalid);
  const [limit, setLimit] = useState(50);
  const rows = onlyErrors ? preview.rows.filter(row => row.errors.length) : preview.rows;
  return <>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 font-medium tabular-nums">
      <div className="rounded-xl bg-[hsl(var(--success-soft))] px-3 py-2 text-[hsl(var(--success))]">
        <span className="text-sm">{t("products.import.create")}</span> <b className="ms-1 text-lg">{preview.summary.create}</b>
      </div>
      <div className="rounded-xl bg-primary-soft px-3 py-2 text-primary">
        <span className="text-sm">{t("products.import.update")}</span> <b className="ms-1 text-lg">{preview.summary.update}</b>
      </div>
      <div className={`rounded-xl px-3 py-2 ${preview.summary.invalid ? "bg-[hsl(var(--destructive-soft))] text-destructive" : "bg-muted/60 text-muted-foreground"}`}>
        <span className="text-sm">{t("products.import.invalidRows")}</span> <b className="ms-1 text-lg">{preview.summary.invalid}</b>
      </div>
    </div>
    {!!preview.summary.invalid && <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl bg-muted/40 px-3 font-medium">
      <input type="checkbox" className="size-5 accent-primary" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)} />
      {ar ? "عرض الصفوف التي تحتاج تصحيحاً فقط" : "Show only rows needing correction"}
    </label>}
    <ol className="divide-y rounded-2xl bg-muted/35 px-3">
      {rows.slice(0, limit).map(({ data, previous, errors, action, row }) => {
        const category = categories.find(c => c.id === data.categoryId);
        return <li key={row} className="space-y-1 py-3 text-sm [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>{ar ? "صف" : "Row"} {row} · <bdi className="text-base font-semibold">{ar && data.nameAr || data.name || "—"}</bdi></span>
            {action !== "invalid" && <span>{t(action === "update" ? "products.import.update" : "products.import.create")}</span>}
          </div>
          <p className="text-muted-foreground">
            {category && catalogName(category, locale)} <bdi>{[data.sku, data.barcode].filter(Boolean).join(" · ")}</bdi>
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
            {(["price", "cost"] as const).map(key => {
              if (key === "cost" && data.costBasis && !previous) {
                return <span key={key}>{ar ? "التكلفة" : "Cost"} · <PurchaseCost product={data} /></span>;
              }
              if (data[key] == null) return null;
              if (key === "cost" && previous?.costBasis) {
                return <Fragment key={key}>
                  <span>{t("catalog.currentCost")} · <PurchaseCost product={previous} /></span>
                  {data.cost !== previous.cost && <span>{t("catalog.draftCost")} · <strong><bdi>{money(data[key])}</bdi></strong></span>}
                </Fragment>;
              }
              return <span key={key}>{ar ? key === "price" ? "السعر" : "التكلفة" : key === "price" ? "Price" : "Cost"}{" "}
                {previous?.[key] != null && data[key] !== previous[key] && <><del><bdi>{money(previous[key])}</bdi></del> </>}
                <strong><bdi>{money(data[key])}</bdi></strong>
              </span>;
            })}
            {data.openingQty != null && <span>{ar ? "الافتتاحي" : "Opening"} <bdi>{formatQuantity(data.openingQty, data.unit, locale)}</bdi></span>}
          </div>
          {errors.map(code => <p key={code} className="text-destructive">{messages[code]?.[ar ? 0 : 1] ?? t("products.import.invalid")}</p>)}
        </li>;
      })}
    </ol>
    {rows.length > limit && <Button variant="outline" onClick={() => setLimit(limit + 50)}>{ar ? "صفوف أخرى" : "More rows"}</Button>}
  </>;
}
