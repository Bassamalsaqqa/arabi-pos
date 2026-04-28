import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Plus, Trash2, Pencil, Search } from "lucide-react";
import type { Category, ModifierGroup, Product } from "@/types";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { pickDefaultImage } from "@/assets/products";
import { parseLocalizedNumber } from "@/utils/numbers";

export default function ProductsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const money = useMoney();

  const { data: products = [] } = useQuery({ queryKey: ["products"], queryFn: () => api.products.list() });
  const { data: categories = [] } = useQuery({ queryKey: ["categories"], queryFn: () => api.categories.list() });
  const { data: groups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [edit, setEdit] = useState<Product | null>(null);
  const [openAdd, setOpenAdd] = useState(false);

  const filtered = useMemo(() => {
    return products.filter((p) =>
      (categoryId ? p.categoryId === categoryId : true) &&
      (search.trim() ? p.name.toLowerCase().includes(search.toLowerCase()) : true),
    );
  }, [products, search, categoryId]);

  const createMut = useMutation({
    mutationFn: (d: Omit<Product, "id" | "storeId">) => api.products.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const updateMut = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Product> }) => api.products.update(id, patch),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["products"] }); setEdit(null); },
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.products.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("products.title")}
        actions={<Button onClick={() => setOpenAdd(true)} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("products.add")}</Button>}
      />

      <div className="card-surface p-3 mb-4 flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 -translate-y-1/2 start-3 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("common.search")} className="ps-9" />
        </div>
        <Select value={categoryId || "all"} onValueChange={(v) => setCategoryId(v === "all" ? "" : v)}>
          <SelectTrigger className="sm:w-56"><SelectValue placeholder={t("common.category")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("common.all")}</SelectItem>
            {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title={t("common.empty")} />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("common.name")}</th>
                <th className="text-start p-3 hidden sm:table-cell">{t("common.category")}</th>
                <th className="text-end p-3">{t("common.price")}</th>
                <th className="text-end p-3 hidden md:table-cell">{t("common.cost")}</th>
                <th className="text-end p-3 w-24">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map((p) => {
                const cat = categories.find((c) => c.id === p.categoryId);
                return (
                  <tr key={p.id} className="hover:bg-muted/30">
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        <img
                          src={p.imageUrl || pickDefaultImage(p.id)}
                          alt={p.name}
                          loading="lazy"
                          className="h-10 w-10 rounded-lg object-cover bg-muted shrink-0"
                        />
                        <span className="font-medium">{p.name}</span>
                      </div>
                    </td>
                    <td className="p-3 hidden sm:table-cell">
                      <span className="inline-flex items-center gap-1.5 text-xs">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat?.color ? `hsl(${cat.color})` : "hsl(var(--muted))" }} />
                        {cat?.name ?? "—"}
                      </span>
                    </td>
                    <td className="p-3 text-end font-semibold num">{money(p.price)}</td>
                    <td className="p-3 text-end text-muted-foreground hidden md:table-cell num">{p.cost ? money(p.cost) : "—"}</td>
                    <td className="p-3 text-end">
                      <Button size="icon" variant="ghost" onClick={() => setEdit(p)}><Pencil className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" className="text-destructive" onClick={() => removeMut.mutate(p.id)}><Trash2 className="h-4 w-4" /></Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ProductDialog open={openAdd} onClose={() => setOpenAdd(false)}
        categories={categories} groups={groups}
        onSubmit={(d) => createMut.mutate({ ...d, active: true })}
      />
      <ProductDialog open={!!edit} initial={edit ?? undefined} onClose={() => setEdit(null)}
        categories={categories} groups={groups}
        onSubmit={(d) => edit && updateMut.mutate({ id: edit.id, patch: d })}
      />
    </PageContainer>
  );
}

type ProductDialogSubmit = Omit<Product, "id" | "storeId" | "active">;

interface ProductDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: ProductDialogSubmit) => void;
  initial?: Product;
  categories: Category[];
  groups: ModifierGroup[];
}

function ProductDialog({
  open, onClose, onSubmit, initial, categories, groups,
}: ProductDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [price, setPrice] = useState<number>(initial?.price ?? 0);
  const [cost, setCost] = useState<number>(initial?.cost ?? 0);
  const [imageUrl, setImageUrl] = useState<string>(initial?.imageUrl ?? "");
  const [categoryId, setCategoryId] = useState<string>(initial?.categoryId ?? categories[0]?.id ?? "");
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>(initial?.modifierGroupIds ?? []);

  const previewSrc = imageUrl || pickDefaultImage(initial?.id ?? name ?? "x");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-6 pb-4 border-b">
          <DialogTitle>{initial ? t("common.edit") : t("products.add")}</DialogTitle>
        </DialogHeader>
        <div className="px-6 py-5 space-y-4 max-h-[65vh] overflow-y-auto scroll-soft">
          <div className="flex items-center gap-4">
            <img src={previewSrc} alt="" className="h-20 w-20 rounded-xl object-cover bg-muted shrink-0" />
            <div className="flex-1 space-y-1.5">
              <Label>{t("common.imageUrl")}</Label>
              <Input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://…" dir="ltr" />
              <p className="text-xs text-muted-foreground">{t("common.imageHint")}</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t("common.name")}</Label>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t("common.price")}</Label>
              <Input type="text" inputMode="decimal" value={price || ""} onChange={(e) => setPrice(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
            </div>
            <div className="space-y-1.5">
              <Label>{t("common.cost")}</Label>
              <Input type="text" inputMode="decimal" value={cost || ""} onChange={(e) => setCost(parseLocalizedNumber(e.target.value) || 0)} className="text-end num" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>{t("common.category")}</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{t("modifiers.title")}</Label>
            <div className="space-y-1 rounded-lg border p-2">
              {groups.map((g) => (
                <label key={g.id} className="flex items-center gap-3 p-2 rounded-md hover:bg-muted cursor-pointer">
                  <Checkbox checked={modifierGroupIds.includes(g.id)} onCheckedChange={(v) => {
                    setModifierGroupIds((prev) => v ? [...prev, g.id] : prev.filter((x) => x !== g.id));
                  }} />
                  <span className="text-sm">{g.name}</span>
                </label>
              ))}
              {groups.length === 0 && <div className="text-xs text-muted-foreground p-2">{t("common.empty")}</div>}
            </div>
          </div>
        </div>
        <DialogFooter className="px-6 py-4 border-t bg-muted/30 gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!name.trim() || !categoryId} className="bg-gradient-primary"
            onClick={() => onSubmit({ name: name.trim(), price, cost, categoryId, modifierGroupIds, imageUrl: imageUrl.trim() || undefined })}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
