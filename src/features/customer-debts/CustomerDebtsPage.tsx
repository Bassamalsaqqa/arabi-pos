import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, RotateCcw, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { PageContainer, PageHeader, StatTile } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import type { Customer, CustomerDebt, CustomerInput } from "@/types";
import { CustomerAccountPanel } from "./components/CustomerAccountPanel";
import { CustomerFormDialog } from "./components/CustomerFormDialog";
import { CustomerPaymentDialog } from "./components/CustomerPaymentDialog";
import { CustomerPaymentReceiptDialog } from "./components/CustomerPaymentReceiptDialog";

export default function CustomerDebtsPage() {
  const { t } = useI18n();
  const money = useMoney();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [editing, setEditing] = useState<Customer | null | undefined>();
  const [paying, setPaying] = useState<Customer | null>(null);
  const [paymentReceipt, setPaymentReceipt] = useState<{ customer: Customer; movement: CustomerDebt } | null>(null);

  const customersQuery = useQuery({
    queryKey: ["customers", search, includeArchived],
    queryFn: () => api.customerDebts.listCustomers({ search, includeArchived }),
  });
  const customers = useMemo(() => customersQuery.data ?? [], [customersQuery.data]);
  const accountQuery = useQuery({
    queryKey: ["customer-account", selectedId],
    queryFn: () => api.customerDebts.account(selectedId!),
    enabled: Boolean(selectedId),
  });
  const total = useMemo(() => customers.reduce((sum, row) => sum + row.totalDebt, 0), [customers]);
  const overdue = useMemo(() => customers.reduce((sum, row) => sum + (row.aging?.overdue ?? 0), 0), [customers]);
  const storeCreditLiability = useMemo(() => customers.reduce((sum, row) => sum + row.storeCreditBalance, 0), [customers]);

  useEffect(() => {
    if (selectedId && !customers.some((row) => row.id === selectedId)) setSelectedId(undefined);
  }, [customers, selectedId]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["customers"] });
    await queryClient.invalidateQueries({ queryKey: ["customer-account"] });
    await queryClient.invalidateQueries({ queryKey: ["debts"] });
  };
  const save = useMutation({
    mutationFn: ({ id, data }: { id?: string; data: CustomerInput }) =>
      id ? api.customerDebts.updateCustomer(id, data) : api.customerDebts.createCustomer(data),
    onSuccess: async (customer) => {
      await refresh();
      setSelectedId(customer.id);
      setEditing(undefined);
      toast.success(t("common.save"));
    },
  });
  const lifecycle = useMutation({
    mutationFn: (customer: Customer) => customer.active
      ? api.customerDebts.archiveCustomer(customer.id)
      : api.customerDebts.restoreCustomer(customer.id),
    onSuccess: async () => {
      await refresh();
      toast.success(t("common.save"));
    },
  });
  const payment = useMutation({
    mutationFn: ({ customerId, amount, note }: { customerId: string; amount: number; note?: string }) =>
      api.customerDebts.recordPayment(customerId, amount, note),
    onSuccess: async (movement) => {
      if (paying) setPaymentReceipt({ customer: { ...paying, totalDebt: movement.balanceAfter ?? paying.totalDebt }, movement });
      await refresh();
      setPaying(null);
      toast.success(`${t("debts.paymentReceipt")}: ${movement.referenceNumber ?? ""}`);
    },
  });

  return (
    <PageContainer>
      <PageHeader
        title={t("debts.accounts")}
        subtitle={t("debts.accountsSubtitle")}
        actions={<Button onClick={() => setEditing(null)}><Plus className="h-4 w-4" />{t("debts.addCustomer")}</Button>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={t("debts.totalDebt")} value={money(total)} icon={<Users className="h-4 w-4" />} tone="destructive" />
        <StatTile label={t("debts.overdue")} value={money(overdue)} icon={<Archive className="h-4 w-4" />} tone={overdue > 0 ? "destructive" : "default"} />
        <StatTile label={t("debts.customers")} value={String(customers.length)} icon={<Users className="h-4 w-4" />} />
        <StatTile label={t("storeCredit.liability")} value={money(storeCreditLiability)} icon={<Users className="h-4 w-4" />} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(260px,0.8fr)_minmax(0,2.2fr)]">
        <aside className="card-surface overflow-hidden">
          <div className="space-y-3 border-b p-3">
            <div className="relative">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("debts.search")} className="ps-9" />
            </div>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>{t("debts.showArchived")}</span>
              <Switch checked={includeArchived} onCheckedChange={setIncludeArchived} />
            </label>
          </div>
          <div className="max-h-[65vh] overflow-y-auto">
            {customers.map((customer) => (
              <button
                key={customer.id}
                onClick={() => setSelectedId(customer.id)}
                className={`w-full border-b p-3 text-start transition-colors hover:bg-muted/40 ${selectedId === customer.id ? "bg-primary-soft" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{customer.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{customer.phone || customer.email || t("common.empty")}</div>
                  </div>
                  <div className="text-end">
                    <div className={customer.totalDebt > 0 ? "font-bold text-destructive" : "font-bold text-success"}>{money(customer.totalDebt)}</div>
                    {!customer.active && <span className="text-xs text-muted-foreground">{t("debts.archived")}</span>}
                  </div>
                </div>
              </button>
            ))}
            {!customersQuery.isLoading && customers.length === 0 && <div className="p-8 text-center text-sm text-muted-foreground">{t("common.empty")}</div>}
          </div>
        </aside>
        <CustomerAccountPanel
          account={accountQuery.data}
          loading={accountQuery.isLoading}
          onEdit={(customer) => setEditing(customer)}
          onPayment={(customer) => setPaying(customer)}
          onLifecycle={(customer) => lifecycle.mutate(customer)}
          lifecyclePending={lifecycle.isPending}
        />
      </div>
      <CustomerFormDialog
        open={editing !== undefined}
        customer={editing ?? null}
        pending={save.isPending}
        onClose={() => setEditing(undefined)}
        onSubmit={(data) => save.mutate({ id: editing?.id, data })}
      />
      <CustomerPaymentDialog
        customer={paying}
        pending={payment.isPending}
        onClose={() => setPaying(null)}
        onSubmit={(amount, note) => paying && payment.mutate({ customerId: paying.id, amount, note })}
      />
      <CustomerPaymentReceiptDialog receipt={paymentReceipt} onClose={() => setPaymentReceipt(null)} />
    </PageContainer>
  );
}
