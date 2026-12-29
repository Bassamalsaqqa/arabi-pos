import { Undo2 } from "lucide-react";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import type { Expense } from "@/types";

interface Props {
  expenses: Expense[];
  zone?: string;
  updating: boolean;
  onReverse: (expense: Expense) => void;
}

export function ExpenseTable({ expenses, zone, updating, onReverse }: Props) {
  const { t, locale } = useI18n();
  const money = useMoney();
  return <div className="overflow-hidden rounded-2xl border bg-card shadow-xs">
    <table className="w-full table-fixed [overflow-wrap:anywhere]" aria-busy={updating}>
      <caption className="sr-only">{t("expenses.title")}</caption>
      <thead className="border-b bg-muted/60 text-sm font-semibold text-muted-foreground">
        <tr>
          <th scope="col" className="p-3.5 text-start sm:px-5">{t("expenses.category")}</th>
          <th scope="col" className="hidden w-1/4 p-3.5 text-start md:table-cell">{t("expenses.method")}</th>
          <th scope="col" className="w-[46%] p-3.5 text-end sm:w-1/3 sm:px-5">{t("common.amount")}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {expenses.map(e => {
          const method = t(`expenses.method.${e.paymentMethod}`);
          const methodTone = e.paymentMethod === "cash" ? "warning" : "neutral";
          return <tr key={e.id} className={`align-top transition-colors ${e.reversedAt ? "bg-muted/30" : "hover:bg-muted/30"}`}>
            <th scope="row" className="space-y-1.5 p-3.5 text-start font-normal sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <bdi className={`text-base font-bold ${e.reversedAt ? "text-muted-foreground" : "text-foreground"}`}>{e.category}</bdi>
                {e.reversedAt && <StatusPill tone="danger" className="text-xs">{t("ledger.reversed")}</StatusPill>}
              </div>
              <div className="flex flex-wrap items-center gap-2 md:hidden">
                <StatusPill tone={methodTone} className="text-xs">{method}</StatusPill>
              </div>
              {zone && <time dateTime={e.createdAt} className="block text-sm text-muted-foreground">
                <bdi>{formatDateTime(e.createdAt, locale, zone)}</bdi>
              </time>}
              {(e.reference || e.note) && <p className="text-sm text-muted-foreground"><bdi>{e.reference}</bdi>{e.reference && e.note && " · "}<bdi>{e.note}</bdi></p>}
              {e.reversedAt && e.reversalReason && <p className="text-sm font-medium text-destructive"><bdi>{e.reversalReason}</bdi></p>}
            </th>
            <td className="hidden p-3.5 md:table-cell">
              <StatusPill tone={methodTone}>{method}</StatusPill>
            </td>
            <td className="p-3.5 text-end sm:px-5">
              <bdi className={`num block text-lg font-bold ${e.reversedAt ? "text-muted-foreground line-through" : "text-foreground"}`}>{money(e.amount)}</bdi>
              {!e.reversedAt && e.canReverse === false && <span className="mt-1 inline-block rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("expense.periodClosed")}</span>}
              {!e.reversedAt && e.canReverse === true && <Button disabled={updating} variant="ghost" size="sm"
                className="mt-1 max-w-full whitespace-normal px-2 text-destructive hover:bg-[hsl(var(--destructive-soft))] hover:text-destructive"
                aria-label={t("expense.reverse") + " · " + e.category} onClick={() => onReverse(e)}>
                <Undo2 aria-hidden className="hidden rtl:-scale-x-100 sm:block" />{t("expense.reverse")}
              </Button>}
            </td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}
