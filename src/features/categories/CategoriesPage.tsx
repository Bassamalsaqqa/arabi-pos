import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Trash2, Pencil } from "lucide-react";
import type { Category } from "@/types";
import { toast } from "sonner";
import { parseLocalizedNumber } from "@/utils/numbers";

export default function CategoriesPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: colors = [] } = useQuery({ queryKey: ["categories", "colors"], queryFn: () => api.categories.listColors() });
  const [edit, setEdit] = useState<Category | null>(null);
  const [openAdd, setOpenAdd] = useState(false);

  const createMut = useMutation({
    mutationFn: (data: Omit<Category, "id" | "storeId">) => api.categories.create(data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["categories"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const updateMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Category> }) => api.categories.update(id, patch),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["categories"] }); setEdit(null); },
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.categories.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["categories"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("categories.title")}
        actions={<AnimatedButton variant="sweep" onClick={() => setOpenAdd(true)}>{t("categories.add")}</AnimatedButton>}
      />

      {categories.length === 0 ? (
        <EmptyState title={t("common.empty")} />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {categories.map((c) => (
            <div key={c.id} className="card-surface p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="h-3 w-3 rounded-full" style={{ backgroundColor: c.color ? `hsl(${c.color})` : "hsl(var(--primary))" }} />
                <div className="font-semibold flex-1 truncate">{c.name}</div>
              </div>
              <div className="flex items-center justify-end gap-1">
                <Button size="icon" variant="ghost" onClick={() => setEdit(c)}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="text-destructive" onClick={() => removeMut.mutate(c.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <CategoryDialog
        open={openAdd}
        colors={colors}
        onClose={() => setOpenAdd(false)}
        onSubmit={(data) => createMut.mutate({ ...data, sortOrder: categories.length + 1, active: true })}
      />
      <CategoryDialog
        open={!!edit}
        colors={colors}
        initial={edit ?? undefined}
        onClose={() => setEdit(null)}
        onSubmit={(data) => edit && updateMut.mutate({ id: edit.id, patch: data })}
      />
    </PageContainer>
  );
}

function CategoryDialog({
  open, onClose, onSubmit, initial, colors,
}: { open: boolean; onClose: () => void; onSubmit: (d: { name: string; nameAr?: string; color: string; menuVisible: boolean; menuSortOrder: number }) => void; initial?: Category; colors: string[] }) {
  const { t, locale } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [nameAr, setNameAr] = useState(initial?.nameAr ?? "");
  const [color, setColor] = useState(initial?.color ?? colors[0] ?? "168 76% 36%");
  const [menuVisible, setMenuVisible] = useState(initial?.menuVisible ?? true);
  const [menuSortOrder, setMenuSortOrder] = useState(initial?.menuSortOrder ?? 0);

  useEffect(() => {
    setName(initial?.name ?? "");
    setNameAr(initial?.nameAr ?? "");
    setColor(initial?.color ?? colors[0] ?? "168 76% 36%");
    setMenuVisible(initial?.menuVisible ?? true);
    setMenuSortOrder(initial?.menuSortOrder ?? 0);
  }, [initial, colors]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{initial ? t("common.edit") : t("categories.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <Label className="mb-1.5 block">{t("common.name")}</Label>
            <Input autoFocus dir="ltr" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div><Label className="mb-1.5 block">{locale === "ar" ? "الاسم بالعربية" : "Arabic name"}</Label><Input dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} /></div>
          <label className="flex items-center justify-between gap-4 rounded-md border p-3">
            <span className="text-sm font-medium">{locale === "ar" ? "إظهار في القائمة الإلكترونية" : "Show on online menu"}</span>
            <Switch checked={menuVisible} onCheckedChange={setMenuVisible} />
          </label>
          <div><Label className="mb-1.5 block">{locale === "ar" ? "ترتيب القائمة" : "Menu order"}</Label><Input type="text" inputMode="numeric" value={menuSortOrder} onChange={(e) => setMenuSortOrder(Math.max(0, Math.trunc(parseLocalizedNumber(e.target.value) || 0)))} className="num" /></div>
          <div>
            <Label className="mb-1.5 block">Color</Label>
            <div className="flex gap-2 flex-wrap">
              {colors.map((c) => (
                <button key={c} onClick={() => setColor(c)}
                  className={`h-9 w-9 rounded-lg border-2 ${color === c ? "border-foreground" : "border-transparent"}`}
                  style={{ backgroundColor: `hsl(${c})` }} />
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="sweep" disabled={!name.trim()} onClick={() => { onSubmit({ name: name.trim(), nameAr: nameAr.trim() || undefined, color, menuVisible, menuSortOrder }); setName(""); }}>{t("common.save")}</AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
