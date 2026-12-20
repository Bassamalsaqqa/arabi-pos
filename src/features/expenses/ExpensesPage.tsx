import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import type { TranslationKey } from "@/i18n/dictionaries";
import { useMoney } from "@/hooks/useMoney";
import { useAuth } from "@/app/AuthProvider";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { StatusPill, type StatusPillTone } from "@/components/StatusPill";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Archive, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import type { ExpensePaymentMethod } from "@/types";
import { AmountInput } from "@/components/AmountInput";
import { readMoney } from "@/utils/numbers";

const METHOD_KEYS: Record<ExpensePaymentMethod, TranslationKey> = {
  cash: "expenses.method.cash",
  card: "expenses.method.card",
  transfer: "expenses.method.transfer",
  other: "expenses.method.other",
};

const METHOD_TONE: Record<ExpensePaymentMethod, StatusPillTone> = {
  cash: "neutral",
  card: "info",
  transfer: "primary",
  other: "neutral",
};

export default function ExpensesPage() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { data: list = [] } = useQuery({ queryKey: ["expenses"], queryFn: () => api.expenses.list() });
  const { data: session } = useQuery({ queryKey: ["session", "current"], queryFn: () => api.cashSessions.current() });
  const [open, setOpen] = useState(false);

  const total = list.reduce((s, e) => s + e.amount, 0);

  const createMut = useMutation({
    mutationFn: (d: { category: string; amount: number; note?: string; paymentMethod: ExpensePaymentMethod }) =>
      api.expenses.create({
        ...d,
        cashSessionId: d.paymentMethod === "cash" ? session?.id : undefined,
        createdByUserId: user?.id ?? "u_1",
      }),
    onSuccess: () => { qc.invalidateQueries(); toast.success(t("common.save")); setOpen(false); },
    onError: (err: unknown) => toast.error(String(err instanceof Error ? err.message : err)),
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.expenses.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["expenses"] }),
  });

  return (
    <PageContainer>
      <PageHeader
        eyebrow={t("nav.group.operations")}
        title={t("expenses.title")}
        subtitle={`${t("common.total")}: ${money(total)}`}
        actions={<AnimatedButton variant="sweep" onClick={() => setOpen(true)}>{t("expenses.add")}</AnimatedButton>}
      />
      {list.length === 0 ? <EmptyState title={t("common.empty")} icon={<Archive className="h-5 w-5" />} /> : (
        <div className="surface-panel overflow-hidden">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t("expenses.category")}</th>
                <th className="hidden md:table-cell">{t("common.note")}</th>
                <th className="!text-center">{t("expenses.method")}</th>
                <th>{t("common.date")}</th>
                <th className="!text-end">{t("common.amount")}</th>
                <th className="w-12"></th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id}>
                  <td className="font-medium">{e.category}</td>
                  <td className="text-muted-foreground hidden md:table-cell">{e.note ?? "—"}</td>
                  <td className="text-center">
                    <div className="inline-flex flex-col items-center gap-1">
                      <StatusPill tone={METHOD_TONE[e.paymentMethod]}>{t(METHOD_KEYS[e.paymentMethod])}</StatusPill>
                      {e.paymentMethod === "cash" && e.cashSessionId && (
                        <StatusPill tone="info">{t("expenses.session")}</StatusPill>
                      )}
                    </div>
                  </td>
                  <td className="num text-sm text-muted-foreground">{formatDateTime(e.createdAt, locale)}</td>
                  <td className="text-end"><Money value={e.amount} variant="pill" /></td>
                  <td><Button size="icon" variant="ghost" className="h-8 w-8 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label={t("expenses.void")} onClick={() => removeMut.mutate(e.id)}><Archive className="h-4 w-4" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ExpenseDialog open={open} onClose={() => setOpen(false)} sessionOpen={!!session} onSubmit={(d) => createMut.mutate(d)} />
    </PageContainer>
  );
}

function ExpenseDialog({ open, onClose, sessionOpen, onSubmit }: { open: boolean; onClose: () => void; sessionOpen: boolean; onSubmit: (d: { category: string; amount: number; note?: string; paymentMethod: ExpensePaymentMethod }) => void }) {
  const { t } = useI18n();
  const [category, setCategory] = useState("");
  const [amountDraft, setAmount] = useState("");
  const amount = readMoney(amountDraft) ?? 0;
  const [note, setNote] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>(sessionOpen ? "cash" : "other");

  // Reset whenever the dialog opens fresh; default payment method depends on session state.
  useEffect(() => {
    if (!open) return;
    setCategory("");
    setAmount("");
    setNote("");
    setPaymentMethod(sessionOpen ? "cash" : "other");
  }, [open, sessionOpen]);

  const cashWithoutSession = paymentMethod === "cash" && !sessionOpen;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("expenses.add")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div><Label className="mb-1.5 block">{t("expenses.category")}</Label><Input autoFocus value={category} onChange={(e) => setCategory(e.target.value)} /></div>
          <div><Label className="mb-1.5 block">{t("common.amount")}</Label><AmountInput aria-label={t("common.amount")} value={amountDraft} onValueChange={setAmount} className="text-end num h-12 text-lg" /></div>
          <div>
            <Label className="mb-1.5 block">{t("expenses.method")}</Label>
            <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as ExpensePaymentMethod)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(METHOD_KEYS) as ExpensePaymentMethod[]).map((m) => (
                  <SelectItem key={m} value={m}>{t(METHOD_KEYS[m])}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {cashWithoutSession && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{t("expenses.requireSession")}</span>
            </div>
          )}
          <div><Label className="mb-1.5 block">{t("common.note")}</Label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <AnimatedButton variant="sweep" disabled={!category.trim() || amount <= 0 || cashWithoutSession}
            onClick={() => onSubmit({ category: category.trim(), amount, note: note.trim() || undefined, paymentMethod })}>
            {t("common.save")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
