import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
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

export function CustomerPicker({ customer, onChange, locked }: {
  customer?: Customer | null;
  onChange: (customer?: Customer) => void;
  locked?: boolean;
}) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const id = useId();
  const [draft, setDraft] = useState("");
  const search = useDebouncedValue(draft.trim());
  const query = useQuery({
    queryKey: ["customers", "picker", store?.id, search],
    queryFn: () => api.customerDebts.listCustomers({ picker: true, search }),
    enabled: !customer && !locked && !!store?.id,
  });
  if (customer) return (
    <div className="rounded-xl border bg-muted/30 p-3">
      <div className="flex items-center gap-2">
        <Check className="size-4 text-primary" />
        <div className="min-w-0 flex-1 break-words">
          <strong>{customer.name}</strong>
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
        <Input id={id} value={draft} onChange={e => setDraft(e.target.value)} className="h-11 ps-9"
          placeholder={locale === "ar" ? "الاسم أو رقم الهاتف" : "Name or phone number"} disabled={locked} />
      </div>
      {query.isError ? <Button variant="outline" onClick={() => void query.refetch()}>{t("common.retry")}</Button>
        : query.isPending || search !== draft.trim() ? <p role="status">{t("common.loading")}</p>
        : <div className="max-h-36 divide-y overflow-y-auto rounded-lg border">
          {query.data.map(c => <button key={c.id} type="button" className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-start text-sm hover:bg-muted focus-visible:bg-muted"
            onClick={() => onChange(c)}>{c.name} <bdi className="num text-muted-foreground">{c.phone}</bdi></button>)}
          {!query.data.length && <p className="p-2 text-sm">{t("common.empty")}</p>}
        </div>}
    </div>
  );
}
