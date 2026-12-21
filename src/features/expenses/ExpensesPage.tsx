import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Receipt, Undo2 } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useStore } from "@/app/StoreProvider";
import { AccountSummary } from "@/components/AccountSummary";
import { AmountInput } from "@/components/AmountInput";
import { PageContainer, PageHeader, EmptyState } from "@/components/PageHeader";
import { PaymentMethodField } from "@/components/PaymentMethodField";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useI18n, formatDateTime } from "@/i18n/I18nProvider";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Expense, ExpensePaymentMethod } from "@/types";
import { readMoney } from "@/utils/numbers";
import { ApiError } from "@/services/http";

export default function ExpensesPage() {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const zone = store?.settings?.localization.timezone;
  const money = useMoney();
  const [today, setToday] = useState(true);
  const [includeReversed, showReversed] = useState(false);
  const [editing, setEditing] = useState<Expense | "new">();
  const list = useQuery({ queryKey: ["expenses", { today, includeReversed }],
    queryFn: () => api.expenses.list({ today, includeReversed }), staleTime: 0, refetchOnWindowFocus: true });
  const active = list.data?.filter(e => !e.reversedAt) ?? [];
  const total = (cashOnly = false) => active.reduce((sum, e) => sum + (cashOnly && e.paymentMethod !== "cash" ? 0 : Math.round(e.amount * 100)), 0) / 100;

  return (
    <PageContainer>
      <PageHeader title={t("expenses.title")} actions={
        <Button onClick={() => setEditing("new")}><Plus />{t("expenses.add")}</Button>
      } />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl bg-muted p-1">
          {[true, false].map(value => <Button key={String(value)} variant={today === value ? "outline" : "ghost"}
            aria-pressed={today === value} onClick={() => setToday(value)}>{t(value ? "common.today" : "common.all")}</Button>)}
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <Switch checked={includeReversed} onCheckedChange={showReversed} />{t("expense.includeReversed")}
        </label>
      </div>
      {list.isError || list.isPending ? <QueryState query={list} /> : !list.data.length ?
        <EmptyState icon={<Receipt />} title={t(today ? "expense.emptyToday" : "expense.empty")} /> : <>
          <AccountSummary className="mb-5" items={[
            { label: t("expense.total"), value: money(total()) },
            { label: t("ledger.expenseCash"), value: money(total(true)) },
          ]} />
          <ul className="surface-panel divide-y">
            {list.data.map(e => {
              const reversible = !e.reversedAt && e.canReverse === true;
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1 basis-36 [overflow-wrap:anywhere]">
                    <h2 className="font-semibold">{e.category}</h2>
                    <p className="text-sm text-muted-foreground">{t(`expenses.method.${e.paymentMethod}`)} · <bdi>{formatDateTime(e.createdAt, locale, zone)}</bdi></p>
                    {(e.reference || e.note) && <p className="text-sm">{[e.reference, e.note].filter(Boolean).join(" · ")}</p>}
                    {!e.reversedAt && e.canReverse === false && <span className="text-sm text-muted-foreground">{t("expense.periodClosed")}</span>}
                    {e.reversedAt && <p className="text-sm font-medium">{t("ledger.reversed")} · {e.reversalReason}</p>}
                  </div>
                  <bdi className={`num text-lg font-bold ${e.reversedAt ? "text-muted-foreground line-through" : ""}`}>{money(e.amount)}</bdi>
                  {reversible && <Button disabled={list.isFetching} variant="ghost" size="icon" aria-label={t("expense.reverse") + " · " + e.category}
                    title={t("expense.reverse")} onClick={() => setEditing(e)}><Undo2 /></Button>}
                </li>
              );
            })}
          </ul>
        </>}
      {editing && <ExpenseDialog original={editing === "new" ? undefined : editing}
        categories={[...new Set(active.map(e => e.category))].slice(0, 12)} onClose={() => setEditing(undefined)} />}
    </PageContainer>
  );
}

function isClosed(error: Error | null) {
  return !!error && ((error instanceof ApiError && !!(error.fields?.expensePeriod || error.fields?.expenseId))
    || error.message === "expense/closed" || error.message === "expense/reversed");
}

function ExpenseDialog({ original, categories, onClose }: { original?: Expense; categories: string[]; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const session = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, enabled: !original, staleTime: 0 });
  const [category, setCategory] = useState("");
  const [draft, setDraft] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<ExpensePaymentMethod>("cash");
  const amount = readMoney(draft);
  const required = method === "transfer" || method === "card";
  const ready = original ? !!note.trim() : !!user && !!category.trim() && amount != null && amount > 0 &&
    (!required || !!reference.trim()) && (method !== "cash" || (session.isSuccess && !!session.data && !session.isFetching));
  const save = useMutation({
    mutationFn: async () => {
      if (!ready || !user) throw new Error("invalid");
      if (original) return api.expenses.remove(original.id, note.trim());
      return api.expenses.create({ category: category.trim(), amount: amount!, paymentMethod: method,
        note: note.trim() || undefined, reference: reference.trim() || undefined, createdByUserId: user.id,
        cashSessionId: method === "cash" ? session.data?.id : undefined });
    },
    onSuccess: () => { void refresh(); onClose(); },
    onError: error => { if (original && isClosed(error)) void refresh(); },
  });
  const closed = isClosed(save.error);
  return (
    <Dialog open onOpenChange={next => !next && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t(original ? "expense.reverse" : "expenses.add")}</DialogTitle>
          {original && <DialogDescription>{t("expense.reasonHelp")}</DialogDescription>}
        </DialogHeader>
        {original ? <p className="flex flex-wrap justify-between gap-1 font-semibold">{original.category}<bdi>{money(original.amount)}</bdi></p> : <>
          <label className="space-y-1 text-sm font-medium">{t("expenses.category")}
            <Input autoFocus list="expense-categories" maxLength={120} required value={category} onChange={e => setCategory(e.target.value)} />
          </label>
          <datalist id="expense-categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
          <label className="space-y-1 text-sm font-medium">{t("common.amount")}
            <AmountInput required value={draft} onValueChange={setDraft} className="h-14 text-2xl font-bold" />
          </label>
          <PaymentMethodField methods={["cash", "card", "transfer", "other"]} value={method} onChange={setMethod} />
          {method === "cash" && (session.isError || session.isPending ? <QueryState query={session} /> : !session.data &&
            <Link to="/cash-sessions" className="text-sm font-semibold text-primary underline">{t("expenses.requireSession")}</Link>)}
          <label className="space-y-1 text-sm font-medium">{t("ledger.reference")}{!required && " (" + t("common.optional") + ")"}
            <Input required={required} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
          </label>
        </>}
        <label className="space-y-1 text-sm font-medium">{t(original ? "ledger.reason" : "common.note")}
          <Input required={!!original} maxLength={original ? 500 : 2000} value={note} onChange={e => setNote(e.target.value)} />
        </label>
        {save.isError && <p role="alert" className="text-destructive">{explain(save.error)}</p>}
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" disabled={!ready || save.isPending || closed} onClick={() => save.mutate()}>
            {t(save.isPending ? "common.loading" : original ? "expense.reverse" : "common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
