import { memo } from "react";
import { Archive, ArchiveRestore, Boxes, Copy, Ellipsis, History, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProductThumbnail } from "@/components/ProductThumbnail";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Money } from "@/components/Money";
import { StatusPill } from "@/components/StatusPill";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Category, Product } from "@/types";
import { catalogImage, catalogName, categoryColor, stockLabel } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { PurchaseCost } from "./PurchaseCost";
import { useCatalogSave } from "@/hooks/useCatalogSave";

export type ProductAction = "edit" | "adjust" | "history" | "archive" | "restore" | "duplicate";
interface Props {
  product: Product;
  category?: Category;
  selected: boolean;
  canAdjust?: boolean;
  onSelect: (id: string, add: boolean) => void;
  openDialog: (dialog: { action: ProductAction; product: Product }) => void;
}

export const ProductRow = memo(function ProductRow({ product: p, category, selected, canAdjust, onSelect, openDialog }: Props) {
  const { locale } = useI18n();
  const name = catalogName(p, locale);
  const label = stockLabel(name, p);
  return <li className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-y-2 py-2.5 pe-1.5 first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/40 has-[:checked]:bg-primary-soft sm:pe-3 [@container(min-width:40rem)]:grid-cols-[44px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.2fr)_44px] [@container(min-width:40rem)]:gap-x-3">
    {p.active ? <label className="grid min-h-11 cursor-pointer place-items-center">
      <input className="size-5 accent-primary" type="checkbox" aria-label={label} checked={selected} onChange={event => onSelect(p.id, event.target.checked)} />
    </label> : <span />}
    <ProductDetails product={p} category={category} name={name} label={label} canAdjust={canAdjust} openDialog={openDialog} />
  </li>;
});

type DetailsProps = Pick<Props, "product" | "category" | "canAdjust" | "openDialog"> & { name: string; label: string };

const ProductDetails = memo(function ProductDetails({ product: p, category, name, label, canAdjust = true, openDialog }: DetailsProps) {
  const act = (action: ProductAction) => openDialog({ action, product: p });
  const { t, locale, dir } = useI18n();
  const photo = catalogImage(p.imageUrl);
  const qty = p.stockQty ?? 0;
  const low = qty <= (p.lowStockThreshold ?? 0);
  const stockQuantity = <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
    <bdi className="font-semibold tabular-nums text-foreground">{formatQuantity(qty, p.unit, locale)}</bdi>
    {(p.unit === "box" || p.unit === "piece") &&
      <span className="text-sm font-normal text-muted-foreground">· {t(`products.unit.${p.unit}`)}</span>}
  </span>;
  const stock = p.trackStock ?
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      {stockQuantity}
      {low && <StatusPill tone={qty > 0 ? "warning" : "danger"}>{t(qty > 0 ? "products.stock.low" : "products.stock.out")}</StatusPill>}
    </span> : qty ? <span className="grid text-sm text-muted-foreground">
      {stockQuantity}
      {t("catalog.trackingResume")}</span> : <span className="text-sm text-muted-foreground">{t("products.stock.notTracked")}</span>;

  return <>
    <button className="flex min-h-12 min-w-0 items-center gap-3 rounded-xl text-start hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => act("edit")}>
      {photo && <ProductThumbnail key={photo} src={photo} className="size-12 shrink-0 rounded-xl bg-muted/40 object-cover" />}
      <span className="grid min-w-0 gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <bdi className="text-base font-bold leading-snug [overflow-wrap:anywhere]">{name}</bdi>
          {!p.active ? <StatusPill tone="neutral">{t("common.inactive")}</StatusPill> :
            p.soldOut && <StatusPill tone="warning">{t("products.soldOut")}</StatusPill>}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {category && <span className="inline-flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: categoryColor(category.color) }} />
            <bdi>{catalogName(category, locale)}</bdi></span>}
          {p.sku && <bdi className="tabular-nums">{p.sku}</bdi>}
          {p.barcode && p.barcode !== p.sku && <bdi className="tabular-nums">{p.barcode}</bdi>}
        </span>
      </span>
    </button>
    <div className="col-span-full row-start-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 ps-3 pe-1.5 [overflow-wrap:anywhere] [@container(min-width:40rem)]:contents">
      <div className="min-w-0">
        <Money value={p.price} variant="strong" />
        {p.unit && p.unit !== "piece" && <span className="ms-1 text-sm text-muted-foreground">/ {t(`products.unit.${p.unit}`)}</span>}
        {p.cost != null && <div className="text-sm text-muted-foreground [@container(min-width:40rem)]:block">{t("common.cost")} {p.costBasis ? <PurchaseCost product={p} /> : <Money value={p.cost} />}</div>}
      </div>
      <div className="min-w-0 max-w-full">
        {canAdjust && p.active && p.trackStock ?
          <Button variant="ghost" className="h-auto min-h-11 max-w-full flex-wrap justify-start gap-x-2 gap-y-1 whitespace-normal rounded-xl bg-muted/45 px-2.5 py-1.5 text-base hover:bg-primary-soft" onClick={() => act("adjust")}>
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
              <Boxes aria-hidden className="size-4" />{t("products.adjustStock")}<span className="sr-only"> {label}</span>
            </span>
            {stock}
          </Button> : stock}
      </div>
    </div>
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild><Button className="col-start-3 row-start-1 min-h-11 min-w-11 [@container(min-width:40rem)]:col-start-5" size="icon" variant="ghost" aria-label={t("common.actions") + " " + label}><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 [&_[role=menuitem]]:min-h-11">
        <DropdownMenuItem onSelect={() => act("edit")}><Pencil />{t("common.edit")}</DropdownMenuItem>
        {canAdjust && <DropdownMenuItem onSelect={() => act("history")}><History />{t("products.history")}</DropdownMenuItem>}
        {p.active && <DropdownMenuItem onSelect={() => act("duplicate")}><Copy />{t("products.duplicate")}</DropdownMenuItem>}
        <DropdownMenuSeparator />
        {p.active ? <DropdownMenuItem onSelect={() => act("archive")}><Archive />{t("products.archive")}</DropdownMenuItem> :
          <DropdownMenuItem onSelect={() => act("restore")}><ArchiveRestore />{t("products.restore")}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
});

export function ConfirmProductAction({ action, product, onChanged, onClose }: {
  action: "archive" | "restore";
  product: Product;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { pending, submit, error } = useCatalogSave(() => api.products[action](product.id), onChanged);
  return <Dialog open onOpenChange={open => { if (!pending && !open) onClose(); }}>
    <DialogContent className="rounded-3xl">
      <DialogHeader><DialogTitle>{t(`products.${action}`)} · <bdi>{catalogName(product, locale)}</bdi></DialogTitle>
        {action === "archive" && <DialogDescription>{t("catalog.hide")}</DialogDescription>}</DialogHeader>
      {error && <p className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
        <Button disabled={pending} onClick={() => submit()}>{t(pending ? "common.loading" : `products.${action}`)}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
