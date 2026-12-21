import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import type { ReportException, SalesRangeReport } from "@/types";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";

function linkFor(item: ReportException) {
  const id = encodeURIComponent(item.entityId);
  switch (item.type) {
    case "refund":
    case "high_discount": return receiptLink({ id: item.entityId });
    case "cash_variance": return "/cash-sessions?session=" + id;
    case "negative_stock": return "/products?product=" + id;
    case "customer_debt": return "/customer-debts?customer=" + id;
    case "overdue_bill": return "/supplier-bills?bill=" + id;
    case "integration_failure": return undefined;
  }
}

export function ExceptionInbox({ items, counts, zone }: SalesRangeReport["exceptions"] & { zone?: string }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [limit, setLimit] = useState(5);
  return <section className="space-y-3">
    <div className="flex items-center gap-2">
      <h2 className="text-lg font-bold">{t("figures.needsReview")}</h2>
      {!!counts.total && <StatusPill tone={counts.high ? "warning" : "neutral"}>{counts.total}</StatusPill>}
    </div>
    {!items.length ? <p className="text-sm text-muted-foreground">{t("figures.noFlags")}</p> :
      <ul className="divide-y rounded-2xl border bg-card px-4">
        {items.slice(0, limit).map(item => {
          const link = linkFor(item);
          const label = item.type === "negative_stock"
            ? catalogName({ name: item.label ?? "", nameAr: item.nameAr }, locale) : item.label;
          const value = item.type === "negative_stock" ? formatQuantity(item.value, item.unit, locale)
            + (item.unit === "piece" || item.unit === "box" ? " " + t(`products.unit.${item.unit}`) : "")
            : item.type === "high_discount" ? formatNumber(item.value, locale, { maximumFractionDigits: 2 }) + "%"
            : item.type === "integration_failure" ? null : money(item.value);
          const contents = <>
            <span className="min-w-0 space-y-1 break-words">
              <span className="block font-semibold">{t(`flags.${item.type}`)} {label && <>· <bdi>{label}</bdi></>}</span>
              <span className="block text-sm text-muted-foreground">
                {[item.scope === "current" && t("figures.now"), item.occurredAt && formatDateTime(item.occurredAt, locale, zone)].filter(Boolean).join(" · ")}
              </span>
            </span>
            {!!value && <bdi dir={item.type === "negative_stock" ? "ltr" : "auto"} className="num ms-auto font-semibold">{value}</bdi>}
            {link && <ChevronRight className="size-4 shrink-0 rtl:rotate-180" />}
          </>;
          return <li key={item.id}>
            {link ? <Link className="flex items-center gap-2 py-3 hover:text-primary" to={link}>{contents}</Link>
              : <div className="py-3">{contents}</div>}
          </li>;
        })}
      </ul>}
    {items.length > limit && <Button variant="outline" className="w-full" onClick={() => setLimit(n => n + 20)}>{t("figures.showMore")}</Button>}
    {items.length < counts.total && <p className="text-sm text-muted-foreground">{t("figures.full", { shown: items.length, count: counts.total })}</p>}
  </section>;
}
