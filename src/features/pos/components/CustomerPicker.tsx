import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { toWesternDigits } from "@/utils/digits";
import { useMoney } from "@/hooks/useMoney";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import type { Customer } from "@/types";
import type { PosCart } from "../hooks/usePosCart";

export function TicketAccountWarning({ cart }: { cart: PosCart }) {
  const { t } = useI18n();
  if (cart.checkingAccount) return <p role="status" className="text-sm">{t("common.loading")}</p>;
  if (!cart.accountIssue) return null;
  return <p role="alert" className="text-sm font-medium text-destructive">
    {t(cart.accountIssue === "debt" ? "pos.debtExceeded" : cart.accountIssue === "store_credit" ? "pos.creditSpent" : "pos.inactiveCustomer")}
    {cart.customer.isError && <Button variant="outline" onClick={() => void cart.customer.refetch()}>{t("common.retry")}</Button>}
  </p>;
}

export function CustomerCode({ id }: { id: string }) {
  return <bdi dir="ltr" className="num shrink-0 text-sm font-semibold">#{id.slice(-6).toUpperCase()}</bdi>;
}

export function CustomerPicker({ customer, onChange, locked, selectLabel }: {
  customer?: Customer | null;
  selectLabel?: string;
  onChange: (customer?: Pick<Customer, "id">) => void;
  locked?: boolean;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const id = useId();
  const [draft, setDraft] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors[cursors.length - 1];
  const search = toWesternDigits(draft.trim());
  const debouncedSearch = useDebouncedValue(search);
  // Bare codes can also be names or partial phone numbers.
  const ready = !search || /^#[a-z0-9_]{6}$/i.test(search) || search === debouncedSearch;
  const query = useQuery({
    queryKey: ["customers", "picker", store?.id, search, cursor],
    queryFn: ({ signal }) => api.customerDebts.pickerPage(search, cursor, signal),
    enabled: !customer && !locked && !!store?.id && ready,
    gcTime: 0,
  });
  const next = query.data?.nextCursor;
  if (customer) return (
    <div className="space-y-1 rounded-lg bg-muted p-3">
      <div className="flex items-center gap-2">
        <Check className="size-4 text-primary" />
        <div className="min-w-0 flex-1 break-words">
          <div className="flex flex-wrap items-center gap-x-2">
            <strong className="[overflow-wrap:anywhere]">{customer.name}</strong>
            <CustomerCode id={customer.id} />
          </div>
          {customer.phone && <bdi dir="ltr" className="num block text-sm text-muted-foreground">{customer.phone}</bdi>}
        </div>
        {!locked && <Button variant="outline" size="sm" onClick={() => onChange()}>{t("common.edit")}</Button>}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span>{t("receipt.method.store_credit")} <bdi className="num">{money(customer.storeCreditBalance)}</bdi></span>
        <span>{locale === "ar" ? "الدَّين" : "Debt"} <bdi className="num">{money(customer.totalDebt)}</bdi></span>
        {customer.creditLimit != null && <span>{locale === "ar" ? "المتاح للآجل" : "Credit available"} <bdi className="num">{money(Math.max(0, customer.creditLimit - customer.totalDebt))}</bdi></span>}
      </div>
    </div>
  );
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("pos.selectCustomer")}</Label>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-3.5 size-4 text-muted-foreground" />
        <Input id={id} value={draft} onChange={e => { setDraft(e.target.value); setCursors([]); }} className="h-11 ps-9"
          placeholder={locale === "ar" ? "الاسم أو الهاتف أو رمز العميل" : "Name, phone or customer code"} disabled={locked} />
      </div>
      {!ready || query.isPending ? <p role="status">{t("common.loading")}</p>
        : query.isError ? <Button type="button" variant="outline" onClick={() => void query.refetch()}>{t("common.retry")}</Button>
        : <div key={cursor} className="max-h-40 divide-y overflow-y-auto">
          {query.data.rows.map(c => <button key={c.id} type="button" className="flex min-h-12 w-full items-center justify-between gap-2 px-2 py-1 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-offset-[-2px]"
            onClick={() => onChange(c)}>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <bdi>{c.name}</bdi>
              {c.phone && <bdi dir="ltr" className="num block text-sm text-muted-foreground">{c.phone}</bdi>}
            </span>
            <CustomerCode id={c.id} />
            {selectLabel && <span className="shrink-0 rounded-md bg-primary-soft px-2 py-1 text-sm font-semibold text-primary">{selectLabel}</span>}
          </button>)}
          {!query.data.rows.length && <p role="status" className="p-2 text-sm">{t(search ? "debts.noMatch" : "debts.emptyCustomers")}</p>}
        </div>}
      {ready && (cursor || next) && <div className="flex justify-between gap-2">
        <Button type="button" variant="outline" disabled={!cursor} onClick={() => setCursors(cursors.slice(0, -1))}>
          {locale === "ar" ? "السابق" : "Previous"}
        </Button>
        <Button type="button" variant="outline" disabled={!next} onClick={() => next && setCursors([...cursors, next])}>
          {locale === "ar" ? "التالي" : "Next"}
        </Button>
      </div>}
    </div>
  );
}
