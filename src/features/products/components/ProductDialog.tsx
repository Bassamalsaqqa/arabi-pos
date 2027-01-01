import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { CameraScan } from "@/components/CameraScan";
import { Money } from "@/components/Money";
import { QuantityInput } from "@/components/QuantityInput";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { Category, Product, ProductType, ProductUnit } from "@/types";
import { cn } from "@/lib/utils";
import { catalogImage, catalogName } from "@/utils/catalog";
import { fitsUnit, formatQuantity, quantityDraft, readQuantityDraft, toWesternDigits } from "@/utils/numbers";
import { costPreview } from "@/utils/purchases";
import { resolveScan } from "@/utils/resolveScan";
import { createClientId } from "@/utils/runtime";
import { PurchaseCost } from "./PurchaseCost";
import { useCatalogSave } from "@/hooks/useCatalogSave";
import { changeProductUnit, productChanges, productDraft, readProduct, types, units } from "../utils/productDraft";

interface Props {
  product?: Product;
  copyFrom?: Product;
  categories: Category[];
  products?: readonly Product[];
  canAdjust?: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const field = "grid min-w-0 content-start gap-1.5 text-sm font-medium";
const grid = "grid min-w-0 gap-3 sm:grid-cols-2";
const toggle = "flex min-h-11 cursor-pointer items-center justify-between gap-3 font-medium";
const sectionBtn = "flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-start text-base font-semibold hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring";

// A phone keyboard can cover the sheet while 100dvh stays unchanged.
// With little room or a long warning, scroll the entire form as in landscape.
function useProductSheet(hasNotice: boolean) {
  const dialog = useRef<HTMLDivElement>(null);
  const [scrollAll, setScrollAll] = useState(false);
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      const sheet = dialog.current;
      if (!sheet) return;
      const adjust = window.matchMedia("(max-width: 639px)").matches && view.scale === 1 && view.height < window.innerHeight;
      sheet.style.bottom = adjust ? Math.max(0, window.innerHeight - view.height - view.offsetTop) + "px" : "";
      sheet.style.maxHeight = adjust ? `calc(${view.height}px - 1rem)` : "";
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setScrollAll(adjust && (hasNotice || view.height < 20 * rem));
      const field = document.activeElement;
      if (adjust && field instanceof HTMLInputElement && sheet.contains(field)) field.scrollIntoView({ block: "nearest" });
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [hasNotice, scrollAll]);
  return { dialog, scrollAll };
}

export function ProductDialog(props: Props) {
  // An explicit reload replaces the whole editing session, including its original unit and retry state.
  const [reload, setReload] = useState<{ product: Product; version: number }>();
  return <ProductEditor key={reload?.version ?? 0} {...props} product={reload?.product ?? props.product}
    onReload={product => setReload({ product, version: (reload?.version ?? 0) + 1 })} />;
}

function ProductEditor({ product, copyFrom, products, canAdjust = true, categories, onClose, onChanged, onReload }: Props & { onReload: (product: Product) => void }) {
  const { locale, t } = useI18n();
  const client = useQueryClient();
  const [opened] = useState(() => product && { ...product, costBasis: product.costBasis && { ...product.costBasis } });
  const [copiedBasis] = useState(() => copyFrom?.costBasis && { ...copyFrom.costBasis });
  const [unitConflict, setUnitConflict] = useState(false);
  const [initial] = useState(() => {
    if (!copyFrom) return productDraft(product, locale);
    // Keep the useful defaults. A cancelled copy must create no rows and carry no sellable identity.
    return { ...productDraft(copyFrom, locale), primary: "", secondary: "", sku: "", barcode: "",
      active: true, soldOut: false, menuVisible: false };
  });
  const [draft, setDraft] = useState(initial);
  const groups = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const [badPhoto, setBadPhoto] = useState("");
  const [openOther, setOpenOther] = useState(false);
  const [openModifiers, setOpenModifiers] = useState(false);
  const [openMenu, setOpenMenu] = useState(false);
  const image = catalogImage(draft.imageUrl);
  const invalidPhoto = draft.imageUrl !== initial.imageUrl && !!draft.imageUrl.trim() && (!image || badPhoto === image);
  const refresh = useMutation({
    mutationFn: async () => {
      if (!opened) throw new Error("Product unavailable");
      const rows = await client.fetchQuery({
        queryKey: ["products", "catalog", opened.storeId], queryFn: () => api.products.list({ active: "all" }), staleTime: 0,
      });
      const latest = rows.find(row => row.id === opened.id && row.storeId === opened.storeId);
      if (!latest || !("cost" in latest)) throw new Error("Cost unavailable");
      return { ...latest, costBasis: latest.costBasis && { ...latest.costBasis } };
    },
    onSuccess: (latest, previousCost: string) => {
      if (unitConflict) return onReload(latest);
      if ((latest.unit ?? "piece") !== initial.unit) {
        setUnitConflict(true);
        return;
      }
      // Switching back must not write the previous unit's outdated, rounded cost.
      if (replaceBasis || (latest.costBasis && draft.unit !== initial.unit)) setDraft(old => old.cost === previousCost
        ? { ...old, cost: latest.cost?.toFixed(2) ?? "" } : old);
      resetError();
    },
  });
  // Only an explicit review changes the cost baseline. Keep every other original field and draft.
  const reviewed = refresh.data ?? opened;
  const exactCost = reviewed?.costBasis ?? opened?.costBasis ?? copiedBasis;
  const replaceBasis = !!exactCost && (!!copyFrom || draft.unit !== initial.unit);
  // A legacy fractional piece threshold must remain comparable while the operator corrects it.
  const before = readProduct({ ...initial, threshold: quantityDraft(initial.unit) }, locale);
  if (before && opened?.trackStock) before.lowStockThreshold = opened.lowStockThreshold ?? 0;
  const data = readProduct(draft, locale, replaceBasis);
  const patch = reviewed && data && before
    ? productChanges({ ...before, cost: reviewed.cost ?? undefined, costBasis: exactCost }, data) : {};
  const sameName = copyFrom && data && !data.barcode && !data.sku &&
    (["ar", "en"] as const).some(lang => catalogName(copyFrom, lang).trim().toLowerCase() === catalogName(data, lang).trim().toLowerCase());
  const conflict = useMemo(() => {
    if (!products) return;
    const codes = { barcode: draft.barcode, sku: draft.sku };
    for (const key of ["barcode", "sku"] as const) {
      if (!codes[key].trim() || codes[key] === initial[key]) continue;
      const match = resolveScan(products, codes[key]);
      if (match && (match === "ambiguous" || match.id !== opened?.id)) return { key, match };
    }
  }, [draft.barcode, draft.sku, initial, opened, products]);
  const tooLong = draft.barcode.trim().length > 80;
  const disabled = unitConflict || !data || !!sameName || !!conflict || tooLong || (reviewed && !Object.keys(patch).length) || invalidPhoto;
  const { submit, error, errorKey, pending, resetError } = useCatalogSave(async () => {
    if (!reviewed) return api.products.create(data!);
    const unitSensitive = "unit" in patch || "price" in patch || "cost" in patch
      || "lowStockThreshold" in patch || "trackStock" in patch;
    const request = {
      ...patch,
      ...(unitSensitive && { expectedSaleUnit: initial.unit }),
      ...("cost" in patch && { expectedCost: costPreview(reviewed) }),
    };
    try {
      return await api.products.update(reviewed.id, request);
    } catch (cause) {
      if (cause instanceof ApiError && cause.fields?.expectedSaleUnit) setUnitConflict(true);
      throw cause;
    }
  }, onChanged);
  const stale = errorKey === "catalog.costChanged";
  const { dialog, scrollAll } = useProductSheet(!!(conflict || error || unitConflict || refresh.data || copyFrom));
  const change = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => {
    if (error && !stale) resetError();
    setDraft(old => ({ ...old, [key]: value }));
  };
  const bind = (key: "primary" | "secondary" | "barcode" | "sku" | "imageUrl" | "description" | "descriptionAr" | "menuSortOrder") =>
    ({ value: draft[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(key, event.target.value) });
  const general = categories.find(item => item.active && item.name === "General");
  const category = <label className={field}>{t("common.category")}
    <NativeSelect value={draft.categoryId || general?.id || ""} onChange={event => change("categoryId", event.target.value)}>
      {!product && !general && <option value="">{t("catalog.general")}</option>}
      {categories.filter(c => c.active || c.id === draft.categoryId).map(c =>
        <option value={c.id} key={c.id} disabled={!c.active}>{catalogName(c, locale)}{!c.active && " · " + t("common.inactive")}</option>)}
    </NativeSelect>
  </label>;
  const costKey = replaceBasis ? "newUnitCost" : "cost";
  const cost = <div className={field}><label htmlFor="product-cost">{t("common.cost")}
    {" / " + t(`products.unit.${draft.unit}`)}</label>
    <AmountInput explainMoneyError id="product-cost" value={draft[costKey] ?? ""} onValueChange={v => change(costKey, v)}
      placeholder={replaceBasis ? undefined : "0.00"} disabled={draft[costKey] === null}
      aria-describedby={replaceBasis ? "product-cost-review" : undefined} aria-invalid={replaceBasis && draft.newUnitCost === ""} />
    {replaceBasis && <>
      <span id="product-cost-review">
        {copyFrom
          ? (locale === "ar" ? "أدخل تكلفة النسخة أو حدّد أنها غير معروفة." : "Enter the cost for the copy or mark it unknown.")
          : (locale === "ar" ? "أدخل تكلفة الوحدة الجديدة أو حدّد أنها غير معروفة." : "Enter the cost for the new unit or mark it unknown.")}
      </span>
      {!refresh.data && <span className="text-muted-foreground">
        {t("catalog.currentCost")} · <PurchaseCost product={{ unit: initial.unit, costBasis: exactCost }} />
      </span>}
      <label className={toggle}>{locale === "ar" ? "التكلفة غير معروفة" : "Cost unknown"}
        <Switch checked={draft.newUnitCost === null} onCheckedChange={v => change("newUnitCost", v ? null : "")} />
      </label>
    </>}
    {!replaceBasis && reviewed?.costBasis && data?.cost === reviewed.cost && <span className="text-sm text-muted-foreground">
      {t("purchase.net")} <PurchaseCost product={reviewed} />
    </span>}</div>;
  const unit = <label className={field}>{locale === "ar" ? "وحدة البيع" : "Sale unit"}
    <NativeSelect value={draft.unit} disabled={!!product?.stockQty} onChange={event => {
      if (error && !stale) resetError();
      setDraft(changeProductUnit(draft, event.target.value as ProductUnit));
    }}>
      {units.map(key => <option key={key} value={key}>{t(`products.unit.${key}`)}</option>)}
    </NativeSelect>
  </label>;
  const quantity = (key: "opening" | "threshold") => {
    const value = draft[key];
    const amount = readQuantityDraft(value);
    const missing = draft.reenter[key] && !value.text;
    const whole = amount != null && !fitsUnit(amount, draft.unit);
    const id = "product-" + key;
    return <div className={field}>
      <QuantityInput showConversion id={id} label={t(key === "opening" ? "catalog.opening" : "products.lowStockThreshold")}
        unit={draft.unit} value={value} onValueChange={v => change(key, v)} placeholder="0"
        aria-invalid={missing || whole} aria-describedby={missing || whole ? id + "-error" : undefined} />
      {(missing || whole) && <span role="alert" id={id + "-error"} className="text-destructive">
        {whole ? t("catalog.whole") : locale === "ar" ? "تغيّرت وحدة البيع. أدخل الكمية من جديد." : "Sale unit changed. Enter the quantity again."}
      </span>}
    </div>;
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent ref={dialog} aria-busy={pending} className={cn("max-w-2xl gap-3 rounded-3xl",
      !scrollAll && "[@media(min-height:32rem)]:grid-rows-[auto_minmax(0,1fr)_auto] [@media(min-height:32rem)]:overflow-hidden")}>
      <DialogHeader>
        <DialogTitle>{copyFrom ? <>{t("products.duplicate")} · <bdi>{catalogName(copyFrom, locale)}</bdi></>
          : t(product ? "common.edit" : "products.add")}</DialogTitle>
        {copyFrom && <p className="text-sm text-muted-foreground">{t("catalog.copyDraft")}</p>}
      </DialogHeader>
      <div className={cn("scroll-soft min-w-0 p-1 [&_input]:scroll-my-10", !scrollAll && "[@media(min-height:32rem)]:overflow-y-auto")}
        onFocusCapture={event => {
          // Leave the focused field and its conversion above the fixed action row.
          if (event.target instanceof HTMLInputElement) event.target.scrollIntoView?.({ block: "nearest" });
        }}>
        <fieldset className="min-w-0 space-y-3" disabled={pending || unitConflict}>
          {image && image !== badPhoto && <div className="flex justify-center rounded-2xl bg-muted/40 p-3">
            <img src={image} loading="lazy" key={image} alt="" referrerPolicy="no-referrer"
              className="size-24 rounded-xl object-contain" onError={() => setBadPhoto(image)} />
          </div>}
          <div className={grid}>
            <label className={field}>{t("common.name")}
              <Input autoFocus dir="auto" maxLength={160} autoComplete="off" {...bind("primary")} /></label>
            <div className={field}><label htmlFor="product-price">{t("common.price")}</label>
              <AmountInput explainMoneyError id="product-price" value={draft.price} onValueChange={v => change("price", v)} placeholder="0.00" /></div>
            <div className={field}>
              <label htmlFor="product-barcode">{t("products.barcode")}</label>
              <div className="flex min-w-0 items-center gap-2">
                <Input id="product-barcode" data-barcode="" dir="ltr" autoComplete="off" className="min-w-0 flex-1"
                  aria-invalid={tooLong || conflict?.key === "barcode"} {...bind("barcode")} />
                {products && <CameraScan disabled={pending || unitConflict} onScan={code => change("barcode", toWesternDigits(code.trim()))} />}
              </div>
              {tooLong && <span role="alert" className="text-destructive">{locale === "ar" ? "الحد الأقصى 80 حرفاً." : "Use up to 80 characters."}</span>}
            </div>
            {category}
          </div>
          {sameName && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{t("catalog.copyCode")}</p>}
          <div className="rounded-2xl bg-muted/50 px-3.5 py-1.5">
            <label className={toggle}>{t("products.trackStock")}
              <Switch checked={draft.trackStock} disabled={!!product?.trackStock && !!product.stockQty} onCheckedChange={v => change("trackStock", v)} /></label>
            {!!product?.stockQty && <p className="pb-2 text-sm text-muted-foreground">{product.trackStock ? t("catalog.trackingLock") :
              <>{t("catalog.trackingResume")} · <bdi>{formatQuantity(product.stockQty, product.unit, locale)}</bdi></>}</p>}
            {draft.trackStock && <div className="space-y-2 pb-3 pt-1">
              <div className={grid + " [overflow-wrap:anywhere]"}>
                {unit}
                {product || !canAdjust ? <div className={field}>{t(product ? "products.stock.current" : "catalog.opening")}
                  <bdi className="py-2 text-lg font-bold">{formatQuantity(product?.stockQty ?? 0, draft.unit, locale)}</bdi></div> : quantity("opening")}
                {cost}
                {quantity("threshold")}
              </div>
            </div>}
            {!draft.trackStock && exactCost && <div className={grid + " pb-3"}>{unit}{cost}</div>}
          </div>
          <div className="rounded-2xl bg-muted/40 p-2">
            <button type="button" aria-expanded={openOther} onClick={() => setOpenOther(v => !v)} className={sectionBtn}>
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("catalog.other")}</span>
                {!openOther && draft.soldOut && <StatusPill tone="warning">{t("products.soldOut")}</StatusPill>}
              </span>
              {openOther ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            </button>
            {openOther && <div className="space-y-3 px-2 pb-2 pt-2">
              <div className={grid}>
                <label className={field}>{t(locale === "ar" ? "catalog.english" : "catalog.arabic")}
                  <Input dir="auto" maxLength={160} {...bind("secondary")} /></label>
                <div className={field}>
                  <label htmlFor="product-sku">{t("products.sku")}</label>
                  <Input id="product-sku" dir="ltr" maxLength={80} aria-invalid={conflict?.key === "sku"} {...bind("sku")} />
                  {!draft.sku.trim() && !draft.barcode.trim() && <Button type="button" size="sm" variant="outline"
                    onClick={() => change("sku", "P-" + createClientId().replace(/-/g, "").slice(0, 12).toUpperCase())}>
                    {locale === "ar" ? "إنشاء رمز للملصق" : "Generate label code"}
                  </Button>}
                </div>
                {!draft.trackStock && !exactCost && <>{unit}{cost}</>}
                <label className={field}>{t("products.type")}
                  <NativeSelect value={draft.productType} onChange={event => change("productType", event.target.value as ProductType)}>
                    {types.map(key => <option key={key} value={key}>{t(`products.type.${key}`)}</option>)}
                  </NativeSelect></label>
              </div>
              <label className={toggle}>{t("products.soldOut")}
                <Switch checked={draft.soldOut} onCheckedChange={v => change("soldOut", v)} /></label>
            </div>}
          </div>
          {groups.isError ? <QueryState query={groups} /> : !!groups.data?.length && <div className="rounded-2xl bg-muted/40 p-2">
            <button type="button" aria-expanded={openModifiers} onClick={() => setOpenModifiers(v => !v)} className={sectionBtn}>
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("nav.modifiers")}</span>
                <StatusPill tone={draft.modifierGroupIds.length ? "primary" : "neutral"}>{draft.modifierGroupIds.length}</StatusPill>
              </span>
              {openModifiers ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            </button>
            {openModifiers && <div className="px-2 pb-2 pt-1">
              {groups.data.map(group => <label key={group.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-muted/60 [overflow-wrap:anywhere]">
                <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={draft.modifierGroupIds.includes(group.id)}
                  onChange={event => change("modifierGroupIds", event.target.checked ?
                    [...draft.modifierGroupIds, group.id] : draft.modifierGroupIds.filter(id => id !== group.id))} />
                <bdi>{catalogName(group, locale)}</bdi></label>)}
            </div>}
          </div>}
          <div className="rounded-2xl bg-muted/40 p-2">
            <button type="button" aria-expanded={openMenu} onClick={() => setOpenMenu(v => !v)} className={sectionBtn}>
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("catalog.menu")}</span>
                {!openMenu && draft.menuVisible && <StatusPill tone="info">{locale === "ar" ? "ظاهر" : "Visible"}</StatusPill>}
              </span>
              {openMenu ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            </button>
            {openMenu && <div className={grid + " px-2 pb-2 pt-2"}>
              <label className={field + " sm:col-span-2"}>{t("common.imageUrl")}
                <Input dir="ltr" placeholder="https://…" maxLength={500} {...bind("imageUrl")} aria-invalid={invalidPhoto} /></label>
              {image && image !== badPhoto && <img src={image} loading="lazy" key={image} alt="" referrerPolicy="no-referrer"
                className="size-24 rounded-xl object-contain sm:col-span-2" onError={() => setBadPhoto(image)} />}
              {invalidPhoto && <p role="alert" className="text-sm text-destructive sm:col-span-2">{t("catalog.photoFailed")}</p>}
              <label className={field}>{t("catalog.descAr")}<Textarea dir="rtl" maxLength={2000} {...bind("descriptionAr")} /></label>
              <label className={field}>{t("catalog.desc")}<Textarea dir="ltr" maxLength={2000} {...bind("description")} /></label>
              <label className={toggle}>{t("catalog.visible")}
                <Switch checked={draft.menuVisible} onCheckedChange={v => change("menuVisible", v)} /></label>
              <label className={field}>{t("catalog.position")}<Input dir="ltr" inputMode="numeric" maxLength={9}
                aria-invalid={!!draft.menuSortOrder && !/^-?[0-9٠-٩۰-۹]+$/.test(draft.menuSortOrder)} {...bind("menuSortOrder")} /></label>
            </div>}
          </div>
        </fieldset>
      </div>
      <div className="space-y-2">
        {conflict && <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
          {t(conflict.key === "sku" ? "products.sku" : "products.barcode")} · {t("catalog.duplicate")}
          {conflict.match !== "ambiguous" && <> <bdi>{catalogName(conflict.match, locale)}</bdi>
            {!conflict.match.active && " · " + t("common.inactive")}</>}
        </p>}
        {unitConflict ? <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">
          {refresh.isError && (locale === "ar" ? "تعذّر تحميل المنتج. " : "Couldn’t reload the product. ")}
          {locale === "ar" ? "تغيّرت وحدة البيع. أعد تحميل المنتج وأدخل تعديلاتك من جديد." :
            "The sale unit changed. Reload the product and re-enter your changes."}
        </p> : error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{stale && refresh.isError ? t("catalog.costUnavailable") : error}</p>}
        {(unitConflict || stale) && <Button variant="outline" disabled={refresh.isPending} onClick={() => refresh.mutate(reviewed?.cost?.toFixed(2) ?? "")}>
          {refresh.isPending ? t("common.loading") : unitConflict ? (locale === "ar" ? "إعادة تحميل المنتج" : "Reload product") : t("catalog.reviewCost")}
        </Button>}
        {!unitConflict && !stale && refresh.data && <div role="status" className="space-y-1 text-sm [overflow-wrap:anywhere]">
          <p>{t("catalog.currentCost")} · {refresh.data.costBasis ? <PurchaseCost product={refresh.data} /> :
            refresh.data.cost == null ? t("transfer.unknownCost") : <Money value={refresh.data.cost} />}</p>
          {"cost" in patch && <>
            <p>{t("catalog.draftCost")} · {patch.cost == null ? t("transfer.unknownCost") : <Money value={patch.cost} />}</p>
            {!replaceBasis && <Button variant="outline" disabled={pending} onClick={() => change("cost", refresh.data.cost?.toFixed(2) ?? "")}>
              {t("catalog.keepCost")}
            </Button>}
          </>}
        </div>}
        <DialogFooter className="flex-row [&>button]:w-auto">
          <Button variant="outline" onClick={onClose} disabled={pending}>{t("common.cancel")}</Button>
          <Button disabled={pending || stale || disabled} className="flex-1 sm:flex-none sm:min-w-32" onClick={() => submit()}>{t(pending ? "common.loading" : "common.save")}</Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
