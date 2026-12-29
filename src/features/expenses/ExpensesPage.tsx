import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Receipt } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useBusinessDay } from "@/hooks/useBusinessDay";
import { ExpenseTable } from "./components/ExpenseTable";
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
import { useLedgerEntry } from "@/hooks/useLedgerEntry";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Expense, ExpensePaymentMethod } from "@/types";
import { readMoney } from "@/utils/numbers";
import { storeDay } from "@/utils/storeTime";
import { ApiError } from "@/services/http";

export default function ExpensesPage() {
  const { t } = useI18n();
  const { day, zone } = useBusinessDay();
  const money = useMoney();
  const [today, setToday] = useState(true);
  const [includeReversed, showReversed] = useState(false);
  const [editing, setEditing] = useState<Expense | "new">();
  const pendingExpense = api.expenses.pendingCreate();
  // The server resolves "today". Keep the first request until the branch day actually changes.
  const [openedBeforeStore] = useState(() => day ? null : new Date());
  const refreshKey = openedBeforeStore && (!day || storeDay(zone, openedBeforeStore) === day) ? openedBeforeStore : day;
  const list = useQuery({ queryKey: ["expenses", { day: today ? refreshKey : undefined, today, includeReversed }],
    queryFn: () => api.expenses.list({ today, includeReversed }), staleTime: 0, refetchOnWindowFocus: true });
  const active = list.data?.filter(e => !e.reversedAt) ?? [];
  const total = (cashOnly = false) => active.reduce((sum, e) => sum + (cashOnly && e.paymentMethod !== "cash" ? 0 : Math.round(e.amount * 100)), 0) / 100;

  return (
    <PageContainer>
      <div className="page-grid">
        <PageHeader title={t("expenses.title")} actions={
          <Button size="lg" onClick={() => setEditing("new")}>
            {!pendingExpense && <Plus />}{t(pendingExpense ? "expense.review" : "expenses.add")}
          </Button>
        } />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="group" aria-label={t("common.date")} className="grid max-w-full grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {[true, false].map(value => <Button key={String(value)} variant="choice"
              className="whitespace-normal rounded-lg px-4 aria-pressed:shadow-xs" aria-pressed={today === value} onClick={() => setToday(value)}>{t(value ? "common.today" : "history.all")}</Button>)}
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-1 text-sm font-medium">
            <Switch checked={includeReversed} onCheckedChange={showReversed} />{t("expense.includeReversed")}
          </label>
        </div>
        {list.isError || list.isPending ? <QueryState query={list} /> : !list.data.length ?
          <div className="rounded-2xl border bg-card shadow-xs">
            <EmptyState icon={<Receipt className="size-8" />} title={t(today ? "expense.emptyToday" : "expense.empty")} />
          </div> : <>
            <AccountSummary items={[
              { label: t("expense.total"), emphasis: true, value: money(total()) },
              { label: t("ledger.expenseCash"), value: money(total(true)) },
            ]} />
            <ExpenseTable expenses={list.data} zone={zone} updating={list.isFetching} onReverse={setEditing} />
          </>}
      </div>
      {editing && <ExpenseDialog zone={zone} original={editing === "new" ? undefined : editing}
        categories={[...new Set(active.map(e => e.category))].slice(0, 12)} onClose={() => setEditing(undefined)} />}
    </PageContainer>
  );
}

function isClosed(error: Error | null) {
  return !!error && ((error instanceof ApiError && !!(error.fields?.expensePeriod || error.fields?.expenseId))
    || error.message === "expense/closed" || error.message === "expense/reversed");
}

function ExpenseDialog({ original, categories, zone, onClose }: {
  original?: Expense; categories: string[]; zone?: string; onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const money = useMoney();
  const save = useLedgerEntry(original ? () => null : api.expenses.pendingCreate, onClose, body => {
    setCategory(body.category);
    setDraft(body.amount.toFixed(2));
    setReference(body.reference ?? "");
    setNote(body.note ?? "");
    setMethod(body.paymentMethod);
  });
  const saved = save.saved?.body;
  const session = useQuery({ queryKey: ["session", "current"], queryFn: api.cashSessions.current, enabled: !original && !save.locked, staleTime: 0 });
  const [category, setCategory] = useState(saved?.category ?? "");
  const [draft, setDraft] = useState(saved?.amount.toFixed(2) ?? "");
  const [reference, setReference] = useState(saved?.reference ?? "");
  const [note, setNote] = useState(saved?.note ?? "");
  const [method, setMethod] = useState<ExpensePaymentMethod>(saved?.paymentMethod ?? "cash");
  const amount = readMoney(draft);
  const required = method === "transfer" || method === "card";
  const ready = save.locked ? !!saved : original ? !!note.trim() : !!user && !!category.trim() && amount != null && amount > 0 &&
    (!required || !!reference.trim()) && (method !== "cash" || (session.isSuccess && !!session.data && !session.isFetching));
  const submit = () => save.submit(async () => {
    if (!ready || !user) throw new Error("invalid");
    if (original) return api.expenses.remove(original.id, note.trim());
    if (save.saved) return api.expenses.create(save.saved.body, save.saved.key);
    return api.expenses.create({ category: category.trim(), amount: amount!, paymentMethod: method,
      note: note.trim() || undefined, reference: reference.trim() || undefined, createdByUserId: user.id,
      cashSessionId: method === "cash" ? session.data?.id : undefined });
  });
  const title = t(original ? "expense.reverse" : save.locked ? "expense.review" : "expenses.add");
  const rejectedShift = !original && !save.locked && save.error instanceof ApiError && save.error.fields?.cashSessionId;
  const message = saved?.paymentMethod === "cash" ? t("expense.cashPending") : rejectedShift ? t("expense.shiftRejected") : save.message;
  return (
    <Dialog open onOpenChange={next => !next && !save.isPending && onClose()}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-bold">{title}</DialogTitle>
          {original && <DialogDescription>{t("expense.reasonHelp")}</DialogDescription>}
        </DialogHeader>
        {message && <p role="alert" className={saved ? "surface-warning p-3.5 text-sm font-medium text-warning" : "surface-danger p-3.5 text-sm font-medium"}>{message}</p>}
        <fieldset className="grid min-w-0 gap-4" disabled={save.locked || save.isPending} aria-label={title}>
          {original ? <div className="space-y-1.5 rounded-xl bg-muted/70 p-4 [overflow-wrap:anywhere]">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <bdi className="text-base font-bold">{original.category}</bdi>
              <bdi className="num text-2xl font-bold">{money(original.amount)}</bdi>
            </p>
            <p className="text-sm text-muted-foreground">{t(`expenses.method.${original.paymentMethod}`)}{zone && <> · <bdi>{formatDateTime(original.createdAt, locale, zone)}</bdi></>}</p>
            {original.reference && <p className="text-sm text-muted-foreground"><bdi>{original.reference}</bdi></p>}
          </div> : <>
            <label className="space-y-1.5 text-sm font-semibold">{t("expenses.category")}
              <Input className="min-h-11 rounded-xl bg-muted/50" autoFocus={!save.locked} list="expense-categories" maxLength={120} required value={category} onChange={e => setCategory(e.target.value)} />
            </label>
            <datalist id="expense-categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
            <label className="space-y-1.5 text-sm font-semibold">{t("common.amount")}
              <AmountInput required value={draft} onValueChange={setDraft} className="min-h-14 rounded-xl bg-muted/50 text-2xl font-bold" />
            </label>
            <PaymentMethodField methods={["cash", "card", "transfer", "other"]} value={method} onChange={setMethod} />
            {!save.locked && method === "cash" && (session.isError || session.isPending ? <QueryState query={session} /> : !session.data &&
              <Link to="/cash-sessions" className="surface-warning flex min-h-11 items-center px-3.5 py-2 text-sm font-semibold text-warning underline">{t("expenses.requireSession")}</Link>)}
            <label className="space-y-1.5 text-sm font-semibold">{t("ledger.reference")}{!required && " (" + t("common.optional") + ")"}
              <Input className="min-h-11 rounded-xl bg-muted/50" required={required} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
            </label>
          </>}
          <label className="space-y-1.5 text-sm font-semibold">{t(original ? "ledger.reason" : "common.note")}
            <Input className="min-h-11 rounded-xl bg-muted/50" required={!!original} maxLength={original ? 500 : 2000} value={note} onChange={e => setNote(e.target.value)} />
          </label>
        </fieldset>
        <DialogFooter className="sticky bottom-0 bg-card pt-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>{t(save.locked ? "common.close" : "common.cancel")}</Button>
          <Button size="lg" variant={original ? "destructive" : "default"} disabled={!ready || save.isPending || (!!original && isClosed(save.error))} onClick={submit}>
            {t(save.isPending ? "common.loading" : original ? "expense.reverse" : saved ? "expense.retry" : "common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
