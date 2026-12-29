import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Check, EyeOff, FolderOpen, Minus, Pencil, Plus } from "lucide-react";
import { PageHeader, PageContainer, EmptyState } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useCatalogSave } from "@/hooks/useCatalogSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Category } from "@/types";
import { catalogName, categoryColor, localizedFields, nameDraft } from "@/utils/catalog";
import { toWesternDigits } from "@/utils/numbers";

export default function CategoriesPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["categories"], queryFn: api.categories.list });
  const [edit, setEdit] = useState<Category | "add">();
  const [archive, setArchive] = useState<Category>();
  const [moving, setMoving] = useState<string>();
  const [moveError, setMoveError] = useState("");
  const changed = () => {
    void qc.invalidateQueries({ queryKey: ["categories"] });
    void qc.invalidateQueries({ queryKey: ["products"] });
    setEdit(undefined);
    setArchive(undefined);
  };
  const categories = query.data ?? [];
  const reorder = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    const current = categories[index];
    const neighbor = categories[target];
    if (!current || !neighbor || moving) return;
    setMoving(current.id);
    setMoveError("");
    const currentOrder = current.sortOrder === neighbor.sortOrder ? neighbor.sortOrder + delta : neighbor.sortOrder;
    const neighborOrder = current.sortOrder === neighbor.sortOrder ? neighbor.sortOrder : current.sortOrder;
    try {
      await api.categories.update(current.id, { sortOrder: currentOrder });
      if (neighborOrder !== neighbor.sortOrder) {
        await api.categories.update(neighbor.id, { sortOrder: neighborOrder });
      }
      changed();
    } catch {
      void qc.invalidateQueries({ queryKey: ["categories"] });
      setMoveError(t("catalog.saveFailed"));
    } finally {
      setMoving(undefined);
    }
  };
  return <PageContainer>
    <PageHeader title={t("categories.title")} divider={false}
      actions={<Button size="lg" disabled={!query.data} onClick={() => setEdit("add")}><Plus />{t("categories.add")}</Button>} />
    {(query.isPending || query.isError) && <QueryState query={query} />}
    {moveError && <p role="alert" className="mb-3 rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm font-medium text-destructive">{moveError}</p>}
    {query.data && !categories.length && <EmptyState icon={<FolderOpen className="size-8" />} title={t("categories.first")}
      action={<Button size="lg" onClick={() => setEdit("add")}><Plus />{t("categories.add")}</Button>} />}
    {!!categories.length && <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,25rem),1fr))] gap-3">
      {categories.map((category, index) => <CategoryRow key={category.id} category={category}
        canReorder={categories.length > 1} isFirst={index === 0} isLast={index === categories.length - 1}
        moving={!!moving} onMove={delta => void reorder(index, delta)} onRestore={changed}
        onEdit={() => setEdit(category)} onArchive={() => setArchive(category)} />)}
    </ul>}
    {edit && <CategoryDialog initial={edit === "add" ? undefined : edit} position={Math.max(0, ...categories.map(c => c.sortOrder)) + 1}
      onClose={() => setEdit(undefined)} onChanged={changed} />}
    {archive && <ArchiveDialog category={archive} name={catalogName(archive, locale)} onClose={() => setArchive(undefined)} onChanged={changed} />}
  </PageContainer>;
}

function CategoryRow({ category, canReorder, isFirst, isLast, moving, onMove, onEdit, onArchive, onRestore }: {
  category: Category; canReorder: boolean; isFirst: boolean; isLast: boolean; moving: boolean;
  onMove: (delta: -1 | 1) => void; onEdit: () => void; onArchive: () => void; onRestore: () => void;
}) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const name = catalogName(category, locale);
  const secondary = nameDraft(category, locale).secondary.trim();
  const restore = useCatalogSave(() => api.categories.update(category.id, { active: true }), onRestore);
  return <li className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl bg-card p-3 transition-colors hover:bg-primary-soft/50 focus-within:bg-primary-soft/50 sm:gap-3 sm:px-4">
    <button className="group flex min-h-12 min-w-0 flex-1 basis-40 items-center gap-3 rounded-xl text-start focus-visible:ring-2 focus-visible:ring-ring sm:gap-3.5"
      onClick={onEdit}>
      <span className="sr-only">{t("common.edit")} </span>
      <span className="size-3.5 shrink-0 rounded-full ring-2 ring-background" style={{ backgroundColor: categoryColor(category.color) }} />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <bdi className="text-base font-bold leading-snug group-hover:text-primary [overflow-wrap:anywhere]">{name}</bdi>
          {!category.active && <StatusPill tone="neutral">{t("common.inactive")}</StatusPill>}
          {category.active && category.menuVisible === false && <StatusPill tone="neutral" icon={<EyeOff aria-hidden />}>
            {ar ? "مخفي من القائمة" : "Hidden on menu"}
          </StatusPill>}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {secondary && secondary !== name && <bdi>{secondary}</bdi>}
          <span>{t("categories.order")} <bdi dir="ltr" className="tabular-nums font-medium">{category.sortOrder}</bdi></span>
        </span>
      </span>
      <Pencil aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
    <div className="ms-auto flex flex-wrap items-center gap-1">
      {canReorder && <>
        <Button size="icon" variant="ghost" className="min-h-11 min-w-11 text-muted-foreground" disabled={moving || isFirst}
          aria-label={(ar ? "تحريك للأعلى " : "Move up ") + name} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden />
        </Button>
        <Button size="icon" variant="ghost" className="min-h-11 min-w-11 text-muted-foreground" disabled={moving || isLast}
          aria-label={(ar ? "تحريك للأسفل " : "Move down ") + name} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden />
        </Button>
      </>}
      {category.active ?
        <Button size="sm" variant="ghost" className="min-h-11 text-muted-foreground" aria-label={t("products.archive") + " " + name} onClick={onArchive}>
          <Archive aria-hidden />{t("products.archive")}</Button> :
        <Button size="sm" variant="secondary" className="min-h-11" disabled={restore.pending} aria-label={t("products.restore") + " " + name} onClick={() => restore.submit()}>
          <ArchiveRestore aria-hidden />{t("products.restore")}</Button>}
    </div>
    {restore.error && <p role="alert" className="w-full rounded-lg bg-[hsl(var(--destructive-soft))] px-2.5 py-1.5 text-sm text-destructive">{restore.error}</p>}
  </li>;
}

type Actions = { onClose: () => void; onChanged: () => void };

function ArchiveDialog({ category, name, onClose, onChanged }: Actions & { category: Category; name: string }) {
  const { t } = useI18n();
  const { submit, error, pending } = useCatalogSave(() => api.categories.update(category.id, { active: false }), onChanged);
  return <Dialog open onOpenChange={v => { if (!v && !pending) onClose(); }}>
    <DialogContent className="rounded-3xl">
      <DialogHeader>
        <DialogTitle>{t("products.archive")} · <bdi>{name}</bdi></DialogTitle>
        <DialogDescription>{t("categories.hide")}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{error === t("catalog.choose") || error === t("catalog.saveFailed") ? t("categories.linked") : error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
        <Button disabled={pending} onClick={() => submit()}>{t("products.archive")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CategoryDialog({ initial, position, onClose, onChanged }: Actions & { initial?: Category; position: number }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const colors = useQuery({ queryKey: ["categories", "colors"], queryFn: api.categories.listColors });
  const [name, setName] = useState(() => nameDraft(initial, locale));
  const [color, setColor] = useState(initial?.color);
  const [sort, setSort] = useState(String(initial?.sortOrder ?? position));
  const [visible, setVisible] = useState(initial?.menuVisible ?? true);
  const [menuOrder, setMenuOrder] = useState(String(initial?.menuSortOrder ?? 0));
  const [showMore, setShowMore] = useState(false);
  const choices = [...new Set([...(initial?.color ? [initial.color] : []), ...colors.data ?? []])];
  const valid = name.primary.trim() && [sort, menuOrder].every(s => /^-?\d{1,9}$/.test(s));
  const { submit, pending, error } = useCatalogSave(() => {
    const data = { ...localizedFields(name, locale), color, sortOrder: Number(sort), menuVisible: visible, menuSortOrder: Number(menuOrder) };
    return initial ? api.categories.update(initial.id, data) : api.categories.create({ ...data, active: true });
  }, onChanged);
  const previewLabel = name.primary.trim() || (ar ? "اسم القسم" : "Category name");
  return <Dialog open onOpenChange={v => { if (!v && !pending) onClose(); }}>
    <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-3xl">
      <DialogHeader><DialogTitle>{t(initial ? "common.edit" : "categories.add")}</DialogTitle></DialogHeader>
      <div className="scroll-soft min-h-0 overflow-y-auto p-1">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-muted/50 px-3.5 py-2.5">
          <span className="text-sm font-medium text-muted-foreground">{ar ? "معاينة في شريط البيع" : "Preview in till strip"}</span>
          <span className="inline-flex max-w-full items-center gap-2 rounded-xl bg-card px-3.5 py-2 text-base font-bold text-foreground shadow-sm">
            <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: categoryColor(color) }} />
            <bdi className="[overflow-wrap:anywhere]">{previewLabel}</bdi>
          </span>
        </div>
        <fieldset disabled={pending} className="grid min-w-0 gap-3.5 text-sm font-medium sm:grid-cols-[minmax(0,1fr)_8.5rem]">
          <label className="grid gap-1.5">{t("common.name")}
            <Input autoFocus dir="auto" maxLength={120} value={name.primary} onChange={event => setName({ ...name, primary: event.target.value })} /></label>
          <label className="grid min-w-0 gap-1.5">{t("categories.order")}
            <Input dir="ltr" inputMode="numeric" maxLength={9} value={sort} onChange={event => setSort(toWesternDigits(event.target.value))} /></label>
          <p className="col-span-full text-sm font-normal text-muted-foreground">{t("categories.hint")}</p>
          <fieldset className="col-span-full min-w-0 space-y-1.5"><legend>{t("common.color")}</legend>
            <div className="flex flex-wrap gap-1">
              {choices.map((value, index) => <button type="button" key={value} className="grid size-11 place-items-center rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t("common.color") + " " + (index + 1)} aria-pressed={color === value} onClick={() => setColor(value)}>
                <span className="grid size-8 place-items-center rounded-full" style={{ backgroundColor: categoryColor(value) }}>
                  {color === value && <Check aria-hidden className="size-5 rounded-full bg-card p-0.5 text-foreground" />}
                </span></button>)}
            </div>
          </fieldset>
          <div className="col-span-full rounded-2xl bg-muted/40 p-2">
            <button type="button" aria-expanded={showMore} onClick={() => setShowMore(open => !open)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-start text-base font-semibold hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("catalog.other")}</span>
                {!showMore && !visible && <StatusPill tone="neutral">{ar ? "مخفي" : "Hidden"}</StatusPill>}
              </span>
              {showMore ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            </button>
            {showMore && <div className="grid gap-3 px-2 pb-2 pt-2">
              <label className="grid gap-1.5">{t(locale === "ar" ? "catalog.english" : "catalog.arabic")}
                <Input maxLength={120} dir="auto" value={name.secondary} onChange={event => setName({ ...name, secondary: event.target.value })} /></label>
              <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3">{t("catalog.visible")}<Switch checked={visible} onCheckedChange={setVisible} /></label>
              <label className="grid gap-1.5">{t("categories.menuOrder")}
                <Input inputMode="numeric" dir="ltr" maxLength={9} value={menuOrder} onChange={event => setMenuOrder(toWesternDigits(event.target.value))} /></label>
            </div>}
          </div>
        </fieldset>
      </div>
      <div className="space-y-2">
      {error && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{error}</p>}
      <DialogFooter className="flex-row [&>button]:w-auto">
        <Button variant="outline" onClick={onClose} disabled={pending}>{t("common.cancel")}</Button>
        <Button className="flex-1 sm:flex-none" disabled={pending || !valid} onClick={() => submit()}>{t(pending ? "common.loading" : "common.save")}</Button>
      </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
