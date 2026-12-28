import { Undo2 } from "lucide-react";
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
  return <div className="surface-panel overflow-hidden">
    <table className="w-full table-fixed [overflow-wrap:anywhere]" aria-busy={updating}>
      <caption className="sr-only">{t("expenses.title")}</caption>
      <thead className="border-b bg-muted/50 text-sm">
        <tr>
          <th scope="col" className="p-3 text-start sm:px-5">{t("expenses.category")}</th>
          <th scope="col" className="hidden w-1/4 p-3 text-start md:table-cell">{t("expenses.method")}</th>
          <th scope="col" className="w-[46%] p-3 text-end sm:w-1/3 sm:px-5">{t("common.amount")}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {expenses.map(e => {
          const method = t(`expenses.method.${e.paymentMethod}`);
          return <tr key={e.id} className="align-top">
            <th scope="row" className="space-y-1 p-3 text-start font-normal sm:px-5">
              <bdi className="block font-semibold">{e.category}</bdi>
              <span className="block text-sm md:hidden">{method}</span>
              {zone && <time dateTime={e.createdAt} className="block text-sm text-muted-foreground">
                <bdi>{formatDateTime(e.createdAt, locale, zone)}</bdi>
              </time>}
              {(e.reference || e.note) && <p className="text-sm"><bdi>{e.reference}</bdi>{e.reference && e.note && " · "}<bdi>{e.note}</bdi></p>}
              {e.reversedAt && <p className="text-sm font-medium">{t("ledger.reversed")} · <bdi>{e.reversalReason}</bdi></p>}
            </th>
            <td className="hidden p-3 md:table-cell">{method}</td>
            <td className="p-3 text-end sm:px-5">
              <bdi className={`num block font-bold sm:text-lg ${e.reversedAt ? "text-muted-foreground line-through" : ""}`}>{money(e.amount)}</bdi>
              {!e.reversedAt && e.canReverse === false && <span className="text-sm text-muted-foreground">{t("expense.periodClosed")}</span>}
              {!e.reversedAt && e.canReverse === true && <Button disabled={updating} variant="ghost" size="sm"
                className="mt-1 max-w-full whitespace-normal px-1 text-destructive hover:text-destructive"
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
