import { AlertTriangle, CircleAlert } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { ReportException } from "@/types";
import type { Locale } from "@/i18n/dictionaries";

export function ExceptionInbox({
  items = [],
  counts,
}: {
  items?: ReportException[];
  counts?: { high: number; medium: number; total: number };
}) {
  const { locale } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";

  return (
    <div className="surface-panel overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 className="font-bold">{arabic ? "صندوق الاستثناءات" : "Exception inbox"}</h2>
          <p className="text-xs text-muted-foreground">{arabic ? "بنود تحتاج مراجعة المالك أو المدير." : "Items requiring owner or manager review."}</p>
        </div>
        <div className="flex gap-2">
          <Badge variant="destructive">{arabic ? "عالي" : "High"}: {counts?.high ?? 0}</Badge>
          <Badge variant="secondary">{arabic ? "متوسط" : "Medium"}: {counts?.medium ?? 0}</Badge>
        </div>
      </div>
      {items.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted-foreground">{arabic ? "لا توجد استثناءات حالياً" : "No current exceptions"}</div>
      ) : (
        <div className="divide-y">
          {items.map((item) => {
            const target = exceptionTarget(item.type);
            return (
              <div key={item.id} className="flex items-center gap-3 p-4">
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${item.severity === "high" ? "bg-destructive/10 text-destructive" : "bg-accent-soft text-accent"}`}>
                  {item.severity === "high" ? <AlertTriangle className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{exceptionLabel(item.type, arabic)}</div>
                  <div className="text-xs text-muted-foreground">
                    <span className="num">{exceptionValue(item, money, locale)}</span>
                    {item.occurredAt && <> · <span className="num">{formatDateTime(item.occurredAt, locale)}</span></>}
                  </div>
                  {item.message && <div className="mt-1 truncate text-xs text-muted-foreground">{item.message}</div>}
                </div>
                {target && <Button asChild variant="ghost" size="sm"><Link to={target}>{arabic ? "مراجعة" : "Review"}</Link></Button>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function exceptionLabel(type: ReportException["type"], arabic: boolean) {
  const labels = {
    cash_variance: ["فرق في الصندوق", "Cash variance"],
    negative_stock: ["مخزون سالب", "Negative stock"],
    high_discount: ["خصم مرتفع", "High discount"],
    refund: ["عملية مرتجع", "Refund"],
    customer_debt: ["رصيد عميل مستحق", "Outstanding customer debt"],
    overdue_bill: ["فاتورة مورد متأخرة", "Overdue supplier bill"],
    integration_failure: ["فشل تكامل", "Integration failure"],
  } as const;
  return labels[type][arabic ? 0 : 1];
}

function exceptionTarget(type: ReportException["type"]) {
  if (type === "cash_variance") return "/cash-sessions";
  if (type === "negative_stock") return "/products";
  if (type === "high_discount" || type === "refund") return "/orders";
  if (type === "customer_debt") return "/customer-debts";
  if (type === "overdue_bill") return "/supplier-bills";
  return null;
}

function exceptionValue(item: ReportException, money: (value: number) => string, locale: Locale) {
  if (item.type === "negative_stock") return formatNumber(item.value, locale);
  if (item.type === "high_discount") return `${formatNumber(item.value, locale, { maximumFractionDigits: 2 })}%`;
  return money(item.value);
}
