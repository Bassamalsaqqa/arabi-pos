import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import type { ModifierGroup, ModifierSelectionType } from "@/types";
import { AmountInput } from "@/components/AmountInput";
import { readMoney } from "@/utils/numbers";

export default function ModifiersPage() {
  const { t } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { data: groups = [] } = useQuery({ queryKey: ["modifierGroups"], queryFn: () => api.modifiers.list() });
  const [openAdd, setOpenAdd] = useState(false);
  const [optionForGroup, setOptionForGroup] = useState<ModifierGroup | null>(null);

  const createMut = useMutation({
    mutationFn: (d: Omit<ModifierGroup, "id" | "storeId">) => api.modifiers.createGroup(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["modifierGroups"] }); toast.success(t("common.save")); setOpenAdd(false); },
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.modifiers.removeGroup(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["modifierGroups"] }),
  });
  const removeOptMut = useMutation({
    mutationFn: ({ groupId, optionId }: { groupId: string; optionId: string }) => api.modifiers.removeOption(groupId, optionId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["modifierGroups"] }),
  });
  const addOptMut = useMutation({
    mutationFn: ({ groupId, opt }: { groupId: string; opt: { name: string; priceDelta: number } }) => api.modifiers.addOption(groupId, opt),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["modifierGroups"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("modifiers.title")}
        actions={<AnimatedButton variant="sweep" onClick={() => setOpenAdd(true)}>{t("modifiers.add")}</AnimatedButton>}
      />

      {groups.length === 0 ? (
        <EmptyState title={t("common.empty")} />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {groups.map((g) => (
            <div key={g.id} className="card-surface p-5">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <div className="font-semibold text-lg">{g.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {g.selectionType === "single" ? t("modifiers.single") : t("modifiers.multiple")} • {g.required ? t("common.required") : t("common.optional")}
                  </div>
                </div>
                <Button size="icon" variant="ghost" className="text-destructive" onClick={() => removeMut.mutate(g.id)}><Trash2 className="h-4 w-4" /></Button>
              </div>
              <div className="space-y-1.5 mb-3">
                {g.options.map((o) => (
                  <div key={o.id} className="flex items-center justify-between p-2 rounded-lg bg-muted/40">
                    <div className="text-sm font-medium">{o.name}</div>
                    <div className="flex items-center gap-2">
                      <div className="text-sm num text-muted-foreground">{o.priceDelta === 0 ? "—" : `+ ${money(o.priceDelta)}`}</div>
                      <button onClick={() => removeOptMut.mutate({ groupId: g.id, optionId: o.id })} className="text-muted-foreground hover:text-destructive p-1"><X className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                ))}
                {g.options.length === 0 && <div className="text-xs text-muted-foreground">{t("common.empty")}</div>}
              </div>
              <Button size="sm" variant="outline" onClick={() => setOptionForGroup(g)} className="w-full gap-1"><Plus className="h-3.5 w-3.5" />{t("modifiers.addOption")}</Button>
            </div>
          ))}
        </div>
      )}

      <GroupDialog open={openAdd} onClose={() => setOpenAdd(false)} onSubmit={(d) => createMut.mutate(d)} />
      <OptionDialog
        open={!!optionForGroup}
        onClose={() => setOptionForGroup(null)}
        onSubmit={(opt) => { if (optionForGroup) { addOptMut.mutate({ groupId: optionForGroup.id, opt }); setOptionForGroup(null); } }}
      />
    </PageContainer>
  );
}

function GroupDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (d: Omit<ModifierGroup, "id" | "storeId">) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [selectionType, setSelectionType] = useState<ModifierSelectionType>("single");
  const [required, setRequired] = useState(true);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("modifiers.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("common.name")}</Label><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div>
            <Label className="mb-1.5 block">{t("modifiers.selectionType")}</Label>
            <Select value={selectionType} onValueChange={(v) => setSelectionType(v as ModifierSelectionType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="single">{t("modifiers.single")}</SelectItem>
                <SelectItem value="multiple">{t("modifiers.multiple")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} className="h-4 w-4 accent-primary" />
            {t("common.required")}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="sweep" disabled={!name.trim()} onClick={() => { onSubmit({ name: name.trim(), selectionType, required, options: [] }); setName(""); }}>{t("common.save")}</AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OptionDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (o: { name: string; priceDelta: number }) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [draft, setPriceDelta] = useState("0.00");
  const priceDelta = readMoney(draft, true);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("modifiers.addOption")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("common.name")}</Label><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><Label className="mb-1.5 block">{t("common.price")}</Label>
            <AmountInput signed value={draft} onValueChange={setPriceDelta} aria-label={t("common.price")} className="text-end num" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="sweep" disabled={!name.trim() || priceDelta === null} onClick={() => { if (priceDelta === null) return; onSubmit({ name: name.trim(), priceDelta }); setName(""); setPriceDelta("0.00"); }}>{t("common.save")}</AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
