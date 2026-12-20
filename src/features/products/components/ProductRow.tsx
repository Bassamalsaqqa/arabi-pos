import { Archive, ArchiveRestore, Boxes, Copy, Ellipsis, History, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Money } from "@/components/Money";
import { StatusPill } from "@/components/StatusPill";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Category, Product } from "@/types";
import { catalogImage, catalogName, categoryColor } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { useCatalogSave } from "@/hooks/useCatalogSave";

export type ProductAction = "edit" | "adjust" | "history" | "archive" | "restore" | "duplicate";
interface Props {
  product: Product;
  category?: Category;
  selected: boolean;
  onSelect: () => void;
  act: (action: ProductAction) => void;
}

export function ProductRow({ product: p, category, selected, onSelect, act }: Props) {
  const { t, locale, dir } = useI18n();
  const name = catalogName(p, locale);
  const photo = catalogImage(p.imageUrl);
  const qty = p.stockQty ?? 0;
  const low = qty <= (p.lowStockThreshold ?? 0);
  const stock = p.trackStock ?
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <bdi className="font-semibold tabular-nums">{formatQuantity(qty, p.unit, locale)}</bdi>
      {low && <StatusPill tone={qty > 0 ? "warning" : "danger"}>{t(qty > 0 ? "products.stock.low" : "products.stock.out")}</StatusPill>}
    </span> : qty ? <span className="grid text-sm text-muted-foreground">
      <bdi className="font-semibold tabular-nums text-foreground">{formatQuantity(qty, p.unit, locale)}</bdi>
      {t("catalog.trackingResume")}</span> : <span className="text-sm text-muted-foreground">{t("products.stock.notTracked")}</span>;

  return <li className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)_auto_44px] items-center gap-y-1 py-2 pe-1 hover:bg-muted/40 has-[:checked]:bg-primary-soft sm:pe-3 lg:grid-cols-[44px_minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(8rem,1fr)_44px] lg:gap-x-3">
    {p.active ? <label className="grid min-h-11 cursor-pointer place-items-center">
      <input className="size-5 accent-primary" type="checkbox" aria-label={name} checked={selected} onChange={onSelect} />
    </label> : <span />}
    <button className="col-span-2 flex min-h-12 min-w-0 items-center gap-3 rounded-lg text-start hover:text-primary focus-visible:ring-2 focus-visible:ring-ring lg:col-span-1"
      onClick={() => act("edit")}>
      {photo && <img key={photo} loading="lazy" decoding="async" alt="" className="size-11 shrink-0 rounded-lg object-cover"
        referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} src={photo} />}
      <span className="grid min-w-0 gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <bdi className="font-semibold leading-snug [overflow-wrap:anywhere]">{name}</bdi>
          {!p.active ? <StatusPill tone="neutral">{t("common.inactive")}</StatusPill> :
            p.soldOut && <StatusPill tone="warning">{t("products.soldOut")}</StatusPill>}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {category && <span className="inline-flex items-center gap-1.5"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: categoryColor(category.color) }} />
            <bdi>{catalogName(category, locale)}</bdi></span>}
          {p.sku && <bdi className="tabular-nums">{p.sku}</bdi>}
          {p.barcode && p.barcode !== p.sku && <bdi className="tabular-nums">{p.barcode}</bdi>}
        </span>
      </span>
    </button>
    <div className="col-span-2 col-start-1 row-start-2 min-w-0 ps-3 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:ps-0">
      <Money value={p.price} variant="strong" />
      {p.unit && p.unit !== "piece" && <span className="ms-1 text-sm text-muted-foreground">/ {t(`products.unit.${p.unit}`)}</span>}
      {p.cost != null && <div className="hidden text-sm text-muted-foreground lg:block">{t("common.cost")} <Money value={p.cost} /></div>}
    </div>
    <div className="col-span-2 col-start-3 row-start-2 max-w-40 justify-self-end lg:col-span-1 lg:col-start-4 lg:row-start-1 lg:max-w-none lg:justify-self-start">
      {p.active && p.trackStock ?
        <Button variant="ghost" className="h-auto max-w-full gap-2 px-2 text-base" aria-label={t("products.adjustStock") + " " + name + " " + formatQuantity(qty, p.unit, locale)} onClick={() => act("adjust")}>
          <Boxes className="text-muted-foreground" />{stock}</Button> : stock}
    </div>
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild><Button className="col-start-4 row-start-1 lg:col-start-5" size="icon" variant="ghost" aria-label={t("common.actions") + " " + name}><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 [&_[role=menuitem]]:min-h-11">
        <DropdownMenuItem onSelect={() => act("edit")}><Pencil />{t("common.edit")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => act("history")}><History />{t("products.history")}</DropdownMenuItem>
        {p.active && <DropdownMenuItem onSelect={() => act("duplicate")}><Copy />{t("products.duplicate")}</DropdownMenuItem>}
        <DropdownMenuSeparator />
        {p.active ? <DropdownMenuItem onSelect={() => act("archive")}><Archive />{t("products.archive")}</DropdownMenuItem> :
          <DropdownMenuItem onSelect={() => act("restore")}><ArchiveRestore />{t("products.restore")}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  </li>;
}

export function ConfirmProductAction({ action, product, onChanged, onClose }: {
  action: "archive" | "restore" | "duplicate";
  product: Product;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { pending, submit, error } = useCatalogSave(() => api.products[action](product.id), onChanged);
  return <Dialog open onOpenChange={open => { if (!pending && !open) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t(`products.${action}`)} · <bdi>{catalogName(product, locale)}</bdi></DialogTitle>
        {action === "archive" && <DialogDescription>{t("catalog.hide")}</DialogDescription>}</DialogHeader>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
        <Button disabled={pending} onClick={() => submit()}>{t(pending ? "common.loading" : `products.${action}`)}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
