import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Check, Pencil, Plus } from "lucide-react";
import { PageHeader, PageContainer, EmptyState } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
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
  const changed = () => {
    void qc.invalidateQueries({ queryKey: ["categories"] });
    void qc.invalidateQueries({ queryKey: ["products"] });
    setEdit(undefined);
    setArchive(undefined);
  };
  const categories = query.data ?? [];
  return <PageContainer>
    <PageHeader title={t("categories.title")} divider={false}
      actions={<Button size="lg" disabled={!query.data} onClick={() => setEdit("add")}><Plus />{t("categories.add")}</Button>} />
    {(query.isPending || query.isError) && <QueryState query={query} />}
    {query.data && !categories.length && <EmptyState title={t("categories.first")} />}
    {!!categories.length && <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,25rem),1fr))] gap-2 sm:gap-3">
      {categories.map(category => <CategoryRow key={category.id} category={category} onRestore={changed}
        onEdit={() => setEdit(category)} onArchive={() => setArchive(category)} />)}
    </ul>}
    {edit && <CategoryDialog initial={edit === "add" ? undefined : edit} position={Math.max(0, ...categories.map(c => c.sortOrder)) + 1}
      onClose={() => setEdit(undefined)} onChanged={changed} />}
    {archive && <ArchiveDialog category={archive} name={catalogName(archive, locale)} onClose={() => setArchive(undefined)} onChanged={changed} />}
  </PageContainer>;
}

function CategoryRow({ category, onEdit, onArchive, onRestore }: {
  category: Category; onEdit: () => void; onArchive: () => void; onRestore: () => void;
}) {
  const { t, locale } = useI18n();
  const name = catalogName(category, locale);
  const restore = useCatalogSave(() => api.categories.update(category.id, { active: true }), onRestore);
  return <li className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl bg-card p-3 focus-within:bg-primary-soft hover:bg-primary-soft sm:gap-3 sm:px-4">
    <button className="group flex min-h-12 min-w-0 flex-1 basis-28 items-center gap-2 rounded-lg text-start focus-visible:ring-2 focus-visible:ring-ring sm:gap-4"
      onClick={onEdit}>
      <span className="sr-only">{t("common.edit")} </span>
      <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: categoryColor(category.color) }} />
      <span className="min-w-0 flex-1"><bdi className="font-semibold group-hover:text-primary [overflow-wrap:anywhere]">{name}</bdi>
        <span className="block text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {t("categories.order")} <bdi dir="ltr" className="tabular-nums">{category.sortOrder}</bdi>
          {!category.active && <> · {t("common.inactive")}</>}
        </span>
      </span>
      <Pencil aria-hidden className="size-4 shrink-0 text-muted-foreground sm:mx-2" />
    </button>
    {category.active ?
      <Button size="sm" variant="ghost" className="ms-auto text-muted-foreground" aria-label={t("products.archive") + " " + name} onClick={onArchive}>
        <Archive aria-hidden />{t("products.archive")}</Button> :
      <Button size="sm" variant="secondary" className="ms-auto" disabled={restore.pending} aria-label={t("products.restore") + " " + name} onClick={() => restore.submit()}>
        <ArchiveRestore />{t("products.restore")}</Button>}
    {restore.error && <p role="alert" className="w-full text-sm text-destructive">{restore.error}</p>}
  </li>;
}

type Actions = { onClose: () => void; onChanged: () => void };

function ArchiveDialog({ category, name, onClose, onChanged }: Actions & { category: Category; name: string }) {
  const { t } = useI18n();
  const { submit, error, pending } = useCatalogSave(() => api.categories.update(category.id, { active: false }), onChanged);
  return <Dialog open onOpenChange={v => { if (!v && !pending) onClose(); }}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t("products.archive")} · <bdi>{name}</bdi></DialogTitle>
        <DialogDescription>{t("categories.hide")}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error === t("catalog.choose") || error === t("catalog.saveFailed") ? t("categories.linked") : error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>{t("common.cancel")}</Button>
        <Button disabled={pending} onClick={() => submit()}>{t("products.archive")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function CategoryDialog({ initial, position, onClose, onChanged }: Actions & { initial?: Category; position: number }) {
  const { t, locale } = useI18n();
  const colors = useQuery({ queryKey: ["categories", "colors"], queryFn: api.categories.listColors });
  const [name, setName] = useState(() => nameDraft(initial, locale));
  const [color, setColor] = useState(initial?.color);
  const [sort, setSort] = useState(String(initial?.sortOrder ?? position));
  const [visible, setVisible] = useState(initial?.menuVisible ?? true);
  const [menuOrder, setMenuOrder] = useState(String(initial?.menuSortOrder ?? 0));
  const choices = [...new Set([...(initial?.color ? [initial.color] : []), ...colors.data ?? []])];
  const valid = name.primary.trim() && [sort, menuOrder].every(s => /^-?\d{1,9}$/.test(s));
  const { submit, pending, error } = useCatalogSave(() => {
    const data = { ...localizedFields(name, locale), color, sortOrder: Number(sort), menuVisible: visible, menuSortOrder: Number(menuOrder) };
    return initial ? api.categories.update(initial.id, data) : api.categories.create({ ...data, active: true });
  }, onChanged);
  return <Dialog open onOpenChange={v => { if (!v && !pending) onClose(); }}>
    <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden">
      <DialogHeader><DialogTitle>{t(initial ? "common.edit" : "categories.add")}</DialogTitle></DialogHeader>
      <div className="min-h-0 overflow-y-auto p-1">
        <fieldset disabled={pending} className="grid min-w-0 gap-3 text-sm font-medium sm:grid-cols-[minmax(0,1fr)_8rem]">
          <label className="grid gap-1">{t("common.name")}
            <Input autoFocus dir="auto" maxLength={120} value={name.primary} onChange={event => setName({ ...name, primary: event.target.value })} /></label>
          <label className="grid min-w-0 gap-1">{t("categories.order")}
            <Input dir="ltr" inputMode="numeric" maxLength={9} value={sort} onChange={event => setSort(toWesternDigits(event.target.value))} /></label>
          <p className="col-span-full text-muted-foreground">{t("categories.hint")}</p>
          <fieldset className="col-span-full min-w-0"><legend>{t("common.color")}</legend>
            <div className="flex flex-wrap">
              {choices.map((value, index) => <button key={value} className="grid size-11 place-items-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t("common.color") + " " + (index + 1)} aria-pressed={color === value} onClick={() => setColor(value)}>
                <span className="grid size-8 place-items-center rounded-full" style={{ backgroundColor: categoryColor(value) }}>
                  {color === value && <Check className="size-5 rounded-full bg-card p-0.5 text-foreground" />}
                </span></button>)}
            </div>
          </fieldset>
          <details className="col-span-full">
            <summary className="cursor-pointer py-3 text-base font-semibold">{t("catalog.other")}</summary>
            <label className="grid gap-1">{t(locale === "ar" ? "catalog.english" : "catalog.arabic")}
              <Input maxLength={120} dir="auto" value={name.secondary} onChange={event => setName({ ...name, secondary: event.target.value })} /></label>
            <label className="flex min-h-12 items-center justify-between">{t("catalog.visible")}<Switch checked={visible} onCheckedChange={setVisible} /></label>
            <label className="grid gap-1">{t("categories.menuOrder")}
              <Input inputMode="numeric" dir="ltr" maxLength={9} value={menuOrder} onChange={event => setMenuOrder(toWesternDigits(event.target.value))} /></label>
          </details>
        </fieldset>
      </div>
      <div className="space-y-2">
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter className="flex-row [&>button]:w-auto">
        <Button variant="outline" onClick={onClose} disabled={pending}>{t("common.cancel")}</Button>
        <Button className="flex-1 sm:flex-none" disabled={pending || !valid} onClick={() => submit()}>{t(pending ? "common.loading" : "common.save")}</Button>
      </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
