import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, PageContainer, PageHeader } from "@/components/PageHeader";
import { Money } from "@/components/Money";
import { QueryState } from "@/components/QueryState";
import { useCatalogSave } from "@/hooks/useCatalogSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ModifierGroup } from "@/types";
import { catalogName } from "@/utils/catalog";
import { minimum, maximum } from "@/utils/modifierLimits";
import { GroupDialog } from "./GroupDialog";

export default function ModifiersPage() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const [edit, setEdit] = useState<ModifierGroup | "add">();
  const [remove, setRemove] = useState<ModifierGroup>();
  const changed = () => {
    void client.invalidateQueries({ queryKey: ["modifierGroups"] });
    setEdit(undefined);
    setRemove(undefined);
  };
  const deletion = useCatalogSave(() => api.modifiers.removeGroup(remove!.id), changed);
  return <PageContainer>
    <PageHeader title={t("modifiers.title")} divider={false} actions={
      <Button size="lg" disabled={!query.data} onClick={() => setEdit("add")}><Plus />{t("modifiers.add")}</Button>
    } />
    {(query.isPending || query.isError) && <QueryState query={query} />}
    {query.data?.length === 0 && <EmptyState title={t("modifiers.first")} />}
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,23rem),1fr))] items-start gap-4">
      {query.data?.map(group => {
        const name = catalogName(group, locale);
        const min = minimum(group);
        const max = Math.min(group.options.length, maximum(group));
        return <article className="min-w-0 rounded-2xl bg-card p-3 sm:p-4" key={group.id}>
          <div className="flex items-center gap-2 pb-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold [overflow-wrap:anywhere]"><bdi>{name}</bdi></h2>
              <p className="text-sm text-muted-foreground">{t(min ? "common.required" : "common.optional")} · {t(group.selectionType === "single" ? "modifiers.single" : "modifiers.multiple")}
                {group.selectionType === "multiple" && <> · <bdi>{min}–{max}</bdi></>}</p>
            </div>
            <Button size="icon" variant="secondary" title={t("common.edit")} aria-label={t("common.edit") + " " + name} onClick={() => setEdit(group)}><Pencil /></Button>
            <Button size="icon" variant="ghost" className="text-destructive hover:text-destructive" title={t("common.delete")} aria-label={t("common.delete") + " " + name} onClick={() => { deletion.resetError(); setRemove(group); }}><Trash2 /></Button>
          </div>
          {min > max && <p role="alert" className="pt-3 text-sm text-destructive">{t("modifiers.range")}</p>}
          <ul className="divide-y">
            {group.options.map(option => <li key={option.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <bdi className="[overflow-wrap:anywhere]">{catalogName(option, locale)}</bdi>
              <bdi dir="ltr" className="max-w-full font-semibold [overflow-wrap:anywhere]"><Money signed value={option.priceDelta} /></bdi>
            </li>)}
          </ul>
        </article>;
      })}
    </div>
    {edit && <GroupDialog initial={edit === "add" ? undefined : edit} onChanged={changed} onClose={() => setEdit(undefined)} />}
    {remove && <Dialog open onOpenChange={next => { if (!next && !deletion.pending) setRemove(undefined); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("common.delete")} · <bdi>{catalogName(remove, locale)}</bdi></DialogTitle>
          <DialogDescription>{t("modifiers.remove")}</DialogDescription>
        </DialogHeader>
        {deletion.error && <p role="alert" className="text-sm text-destructive">{deletion.error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={deletion.pending} onClick={() => setRemove(undefined)}>{t("common.cancel")}</Button>
          <Button variant="destructive" disabled={deletion.pending} onClick={() => deletion.submit()}>{t("common.delete")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </PageContainer>;
}
