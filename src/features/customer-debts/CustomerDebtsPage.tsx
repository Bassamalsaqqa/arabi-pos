import { useCallback, useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Plus, Search, UsersRound, X } from "lucide-react";
import { toast } from "sonner";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { AccountSummary } from "@/components/AccountSummary";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { QueryState } from "@/components/QueryState";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useLedger } from "@/hooks/useLedger";
import { useRecordParam } from "@/hooks/useRecordParam";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { Customer, CustomerDebt, CustomerInput } from "@/types";
import { CustomerAccountPanel } from "./components/CustomerAccountPanel";
import { CustomerFormDialog } from "./components/CustomerFormDialog";
import { CustomerPaymentDialog, type AccountAction } from "./components/CustomerPaymentDialog";
import { CustomerPaymentReceiptDialog } from "./components/CustomerPaymentReceiptDialog";

function customerInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "؟";
  return parts.length === 1 ? parts[0].slice(0, 1) : `${parts[0][0] ?? ""} ${parts[1][0] ?? ""}`;
}

export default function CustomerDebtsPage() {
  const { t, locale } = useI18n();
  const { abilities, restricted } = useAuth();
  const canManage = hasAbility(abilities, "expenses.write");
  const money = useMoney();
  const { refresh, explain } = useLedger();
  const searchInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim());
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedId, select] = useRecordParam("customer");
  const back = useRef<HTMLButtonElement>(null);
  const returnTarget = useRef<HTMLButtonElement | HTMLInputElement | null>(null);
  useEffect(() => {
    if (selectedId) {
      // A report can open an account without a customer row to return to.
      returnTarget.current ??= searchInput.current;
      back.current?.focus();
    } else if (returnTarget.current) {
      (returnTarget.current.isConnected ? returnTarget.current : searchInput.current)?.focus();
      returnTarget.current = null;
    }
  }, [selectedId]);
  const [editing, setEditing] = useState<Customer | null>();
  const [action, setAction] = useState<AccountAction>();
  const [receipt, setReceipt] = useState<{ customer: Customer; movement: CustomerDebt; copy?: boolean } | null>(null);

  const showReceiptCopy = useCallback((customer: Customer, movement: CustomerDebt) => {
    setReceipt({ customer, movement, copy: true });
  }, []);

  const list = useInfiniteQuery({
    queryKey: ["customers", "list", search, includeArchived],
    queryFn: ({ pageParam }) => api.customerDebts.page({ search, includeArchived, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: last => last.nextCursor,
  });
  const emptyList = list.isSuccess && !list.data.pages.some(page => page.rows.length);
  const showDetail = selectedId || (list.isSuccess && !emptyList);
  const balances = useQuery({
    queryKey: ["customer-balances"], queryFn: api.customerDebts.balances, enabled: abilities.includes("reports.read"), staleTime: 0,
  });
  const account = useQuery({
    queryKey: ["customer-account", selectedId], queryFn: () => api.customerDebts.account(selectedId!), enabled: !!selectedId, staleTime: 0,
  });
  const save = useMutation({
    mutationFn: (data: CustomerInput) => editing ? api.customerDebts.updateCustomer(editing.id, data) : api.customerDebts.createCustomer(data),
    onSuccess: customer => {
      if (!editing) setDraft("");
      setEditing(undefined);
      select(customer.id);
      void refresh();
    },
    onError: e => toast.error(explain(e)),
  });
  const lifecycle = useMutation({
    mutationFn: (customer: Customer) => customer.active
      ? api.customerDebts.archiveCustomer(customer.id)
      : api.customerDebts.restoreCustomer(customer.id),
    onSuccess: () => void refresh(),
    onError: e => toast.error(explain(e)),
  });

  return (
    <PageContainer>
      <div className={selectedId ? "hidden lg:block" : ""}><PageHeader title={t("debts.accounts")}
        actions={!restricted && <Button onClick={() => setEditing(null)}><Plus />{t("debts.addCustomer")}</Button>} /></div>
      <div className="page-grid">
        {balances.isEnabled && <div className={selectedId ? "hidden lg:block" : undefined}>
          {balances.isError || !balances.data ? <QueryState query={balances} /> : <AccountSummary items={[
            { label: t("debts.totalDebt"), value: money(balances.data.debt) },
            { label: t("debts.overdue"), value: money(balances.data.overdue) },
            { label: t("storeCredit.liability"), value: money(balances.data.credit) },
            { label: t("debts.customers"), value: balances.data.customers },
          ]} />}
        </div>}
        <div className="page-grid items-start lg:grid-cols-[minmax(19rem,1fr)_minmax(0,2fr)]">
          <aside className={`min-w-0 overflow-hidden rounded-2xl border bg-card shadow-xs ${showDetail ? "" : "lg:col-span-full lg:grid lg:grid-cols-subgrid"} ${selectedId ? "hidden lg:block" : ""}`}>
            <div className={`space-y-2.5 border-b p-3 sm:p-4 ${showDetail ? "" : "lg:border-b-0 lg:border-e"}`}>
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input ref={searchInput} type="search" aria-label={t("debts.search")} placeholder={t("debts.searchHint")} maxLength={180}
                  className={`min-h-12 rounded-xl bg-muted/60 ps-10 placeholder:text-sm [&::-webkit-search-cancel-button]:hidden ${draft ? "pe-12" : "pe-3"}`}
                  value={draft} onChange={e => setDraft(e.target.value)} />
                {draft && <Button variant="ghost" size="icon" className="absolute end-0.5 top-0.5"
                  aria-label={locale === "ar" ? "مسح البحث" : "Clear search"} onClick={() => {
                    setDraft("");
                    searchInput.current?.focus();
                  }}><X aria-hidden /></Button>}
              </div>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-1 text-sm font-medium">
                {t("debts.showArchived")}<Switch checked={includeArchived} onCheckedChange={setIncludeArchived} />
              </label>
            </div>
            <div className="divide-y lg:max-h-[62dvh] lg:overflow-y-auto">
              {list.data?.pages.flatMap(page => page.rows).map(customer => {
                const hasDebt = customer.totalDebt > 0;
                const hasCredit = customer.storeCreditBalance > 0;
                const isSelected = selectedId === customer.id;
                return (
                  <button key={customer.id} aria-pressed={isSelected} onClick={event => {
                    returnTarget.current = event.currentTarget;
                    select(customer.id);
                  }} className="flex min-h-[4.25rem] w-full flex-wrap items-center gap-x-3 gap-y-2 border-s-4 border-s-transparent p-3.5 text-start transition-colors [overflow-wrap:anywhere] hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:border-s-primary aria-pressed:bg-primary-soft">
                    <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-xl text-sm font-bold ${isSelected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}>
                      <bdi>{customerInitials(customer.name)}</bdi>
                    </span>
                    <span className="min-w-0 flex-1 basis-32 space-y-0.5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <bdi className="font-bold leading-snug">{customer.name}</bdi>
                        {!customer.active && <StatusPill tone="neutral">{t("debts.archived")}</StatusPill>}
                      </span>
                      {(customer.phone || customer.email) && (
                        <span className="flex flex-wrap gap-x-2 text-sm text-muted-foreground">
                          {customer.phone && <bdi dir="ltr" className="num">{customer.phone}</bdi>}
                          {customer.email && <bdi>{customer.email}</bdi>}
                        </span>
                      )}
                    </span>
                    <span className="ms-auto flex min-w-0 flex-col items-end gap-1 text-end">
                      <span className="flex flex-wrap items-baseline justify-end gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">{t("debts.balance")}</span>
                        <bdi className={`num text-base font-bold ${hasDebt ? "text-foreground" : "text-muted-foreground"}`}>{money(customer.totalDebt)}</bdi>
                      </span>
                      {hasCredit && (
                        <StatusPill tone="success" className="text-xs">
                          <span>{t("storeCredit.balance")}</span>
                          <bdi className="num font-bold">{money(customer.storeCreditBalance)}</bdi>
                        </StatusPill>
                      )}
                    </span>
                  </button>
                );
              })}
              {list.isError || list.isPending ? <QueryState query={list} /> :
                emptyList && (
                  <div className="grid min-w-0 grid-cols-1 justify-items-center gap-2 px-4 py-10 text-center [overflow-wrap:anywhere]">
                    <UsersRound aria-hidden className="size-8 text-muted-foreground" />
                    <p role="status" className="text-base font-medium text-muted-foreground">{t(search ? "debts.noMatch" : "debts.emptyCustomers")}</p>
                  </div>
                )}
              {list.hasNextPage && <Button variant="ghost" className="min-h-12 w-full rounded-none" disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}>{t(list.isFetchingNextPage ? "common.loading" : "ledger.moreCustomers")}</Button>}
            </div>
          </aside>
          {showDetail && <div className={selectedId ? "min-w-0" : "hidden min-w-0 lg:block"}>
            <Button ref={back} className="mb-3 lg:hidden" variant="outline" onClick={() => select(undefined)}><ArrowLeft className="rtl:rotate-180" />{t("ledger.previous")}</Button>
            {selectedId && (account.isError || account.isPending) ? <QueryState query={account} /> :
              <CustomerAccountPanel key={selectedId} account={account.data} canManage={canManage}
                onEdit={setEditing} onEntry={setAction} onReceipt={showReceiptCopy}
                onLifecycle={lifecycle.mutate} lifecyclePending={lifecycle.isPending} />}
          </div>}
        </div>
      </div>
      <CustomerFormDialog canManageTerms={canManage} open={!restricted && editing !== undefined} customer={editing ?? null} pending={save.isPending}
        onClose={() => setEditing(undefined)} onSubmit={data => save.mutate(data)} />
      {!restricted && action && <CustomerPaymentDialog action={action} onClose={() => setAction(undefined)} onRecorded={movement => {
        setReceipt({ customer: action.customer, movement });
        setAction(undefined);
      }} />}
      {receipt && <CustomerPaymentReceiptDialog key={receipt.movement.id} receipt={receipt} onClose={() => setReceipt(null)} />}
    </PageContainer>
  );
}
