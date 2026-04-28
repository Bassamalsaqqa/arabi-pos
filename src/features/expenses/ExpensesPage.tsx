import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { parseLocalizedNumber } from "@/utils/numbers";

export default function ExpensesPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { data: list = [] } = useQuery({ queryKey: ["expenses"], queryFn: () => api.expenses.list() });
  const [open, setOpen] = useState(false);

  const total = list.reduce((s, e) => s + e.amount, 0);

  const createMut = useMutation({
    mutationFn: (d: { category: string; amount: number; note?: string }) =>
      api.expenses.create({ ...d, paymentMethod: "other", createdByUserId: user?.id ?? "u_1" }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("common.save")); setOpen(false); },
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.expenses.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["expenses"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("expenses.title")}
        subtitle={`${t("common.total")}: ${money(total)}`}
        actions={<Button onClick={() => setOpen(true)} className="bg-gradient-primary gap-2"><Plus className="h-4 w-4" />{t("expenses.add")}</Button>}
      />
      {list.length === 0 ? <EmptyState title={t("common.empty")} /> : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-start p-3">{t("expenses.category")}</th>
                <th className="text-start p-3 hidden md:table-cell">{t("common.note")}</th>
                <th className="text-start p-3">{t("common.date")}</th>
                <th className="text-end p-3">{t("common.amount")}</th>
                <th className="p-3 w-12"></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((e) => (
                <tr key={e.id} className="hover:bg-muted/30">
                  <td className="p-3 font-medium">{e.category}</td>
                  <td className="p-3 text-muted-foreground hidden md:table-cell">{e.note ?? "—"}</td>
                  <td className="p-3 num text-sm text-muted-foreground">{formatDateTime(e.createdAt, locale)}</td>
                  <td className="p-3 text-end font-semibold num">{money(e.amount)}</td>
                  <td className="p-3"><Button size="icon" variant="ghost" className="text-destructive" onClick={() => removeMut.mutate(e.id)}><Trash2 className="h-4 w-4" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ExpenseDialog open={open} onClose={() => setOpen(false)} onSubmit={(d) => createMut.mutate(d)} />
    </PageContainer>
  );
}

function ExpenseDialog({ open, onClose, onSubmit }: { open: boolean; onClose: () => void; onSubmit: (d: { category: string; amount: number; note?: string }) => void }) {
  const { t } = useI18n();
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("expenses.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("expenses.category")}</Label><Input autoFocus value={category} onChange={(e) => setCategory(e.target.value)} placeholder="—" /></div>
          <div><Label className="mb-1.5 block">{t("common.amount")}</Label><Input type="text" inputMode="decimal" value={amount || ""} onChange={(e) => setAmount(parseLocalizedNumber(e.target.value) || 0)} className="text-end num h-12 text-lg" /></div>
          <div><Label className="mb-1.5 block">{t("common.note")}</Label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button disabled={!category.trim() || amount <= 0} className="bg-gradient-primary"
            onClick={() => { onSubmit({ category: category.trim(), amount, note: note.trim() || undefined }); setCategory(""); setAmount(0); setNote(""); }}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
