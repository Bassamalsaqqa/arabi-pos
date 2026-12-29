import { useState } from "react";
import {
  AlertTriangle,
  BookUser,
  Boxes,
  CheckCircle2,
  Percent,
  RotateCcw,
  Truck,
  WifiOff,
} from "lucide-react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import type { ReportException, SalesRangeReport } from "@/types";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import { ReportRow } from "./ReportRow";
import { badgeToneStyle, type BadgeTone } from "./reportTokens";

const exceptionMeta: Record<ReportException["type"], { icon: React.ReactNode; tone: BadgeTone }> = {
  cash_variance: { icon: <AlertTriangle aria-hidden />, tone: "amber" },
  negative_stock: { icon: <Boxes aria-hidden />, tone: "rose" },
  high_discount: { icon: <Percent aria-hidden />, tone: "amber" },
  refund: { icon: <RotateCcw aria-hidden />, tone: "blue" },
  customer_debt: { icon: <BookUser aria-hidden />, tone: "purple" },
  overdue_bill: { icon: <Truck aria-hidden />, tone: "rose" },
  integration_failure: { icon: <WifiOff aria-hidden />, tone: "rose" },
};

function linkFor(item: ReportException, abilities: readonly string[]) {
  const id = encodeURIComponent(item.entityId);
  switch (item.type) {
    case "refund":
    case "high_discount":
      return hasAbility(abilities, "pos.sell") ? receiptLink({ id: item.entityId }) : undefined;
    case "cash_variance":
      return hasAbility(abilities, "pos.sell") ? "/cash-sessions?session=" + id : undefined;
    case "negative_stock":
      return hasAbility(abilities, "catalog.write") ? "/products?product=" + id : undefined;
    case "customer_debt":
      return hasAbility(abilities, "pos.sell") ? "/customer-debts?customer=" + id : undefined;
    case "overdue_bill":
      return hasAbility(abilities, "bills.pay") ? "/supplier-bills?bill=" + id : undefined;
    case "integration_failure":
      return undefined;
  }
}

export function ExceptionInbox({
  items,
  counts,
  zone,
  initialLimit = 5,
  title,
}: SalesRangeReport["exceptions"] & {
  zone?: string;
  initialLimit?: number;
  title?: string;
}) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const { abilities } = useAuth();
  const [limit, setLimit] = useState(initialLimit);

  return (
    <section
      aria-label={title ?? t("figures.needsReview")}
      className="space-y-3 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold">{title ?? t("figures.needsReview")}</h2>
          {!!counts.total && (
            <StatusPill tone={counts.high ? "warning" : "neutral"}>
              {counts.high
                ? ar
                  ? `${counts.total} · ${counts.high} عاجل`
                  : `${counts.total} · ${counts.high} urgent`
                : counts.total}
            </StatusPill>
          )}
        </div>
      </div>

      {!items.length ? (
        <div className="flex items-center gap-3 rounded-xl bg-muted/40 px-4 py-3.5 text-sm text-muted-foreground">
          <span
            aria-hidden
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4"
            style={badgeToneStyle.mint}
          >
            <CheckCircle2 />
          </span>
          <span>{t("figures.noFlags")}</span>
        </div>
      ) : (
        <ul className="divide-y">
          {items.slice(0, limit).map((item) => {
            const link = linkFor(item, abilities);
            const meta = exceptionMeta[item.type];
            const label =
              item.type === "negative_stock"
                ? catalogName({ name: item.label ?? "", nameAr: item.nameAr }, locale)
                : item.label;
            const value =
              item.type === "negative_stock"
                ? formatQuantity(item.value, item.unit, locale) +
                  (item.unit === "piece" || item.unit === "box"
                    ? " " + t(`products.unit.${item.unit}`)
                    : "")
                : item.type === "high_discount"
                  ? formatNumber(item.value, locale, { maximumFractionDigits: 2 }) + "%"
                  : item.type === "integration_failure"
                    ? null
                    : money(item.value);

            return (
              <ReportRow
                key={item.id}
                to={link}
                value={value}
                direction={item.type === "negative_stock" ? "ltr" : "auto"}
                valueTone={item.severity === "high" ? "negative" : "default"}
                leading={
                  <span
                    aria-hidden
                    className="inline-flex size-9 items-center justify-center rounded-xl [&_svg]:size-4"
                    style={badgeToneStyle[item.severity === "high" ? "rose" : meta.tone]}
                  >
                    {meta.icon}
                  </span>
                }
                label={
                  <>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                      <span>
                        {t(`flags.${item.type}`)}{" "}
                        {label && (
                          <>
                            · <bdi>{label}</bdi>
                          </>
                        )}
                      </span>
                      {item.severity === "high" && (
                        <span
                          className="rounded-md px-1.5 py-0.5 text-xs font-semibold"
                          style={badgeToneStyle.rose}
                        >
                          {ar ? "عاجل" : "Urgent"}
                        </span>
                      )}
                    </span>
                    <span className="block text-sm text-muted-foreground">
                      {[
                        item.scope === "current" && t("figures.now"),
                        zone && item.occurredAt && formatDateTime(item.occurredAt, locale, zone),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </>
                }
              />
            );
          })}
        </ul>
      )}

      {items.length > limit && (
        <Button
          variant="outline"
          className="min-h-11 w-full rounded-xl font-semibold"
          onClick={() => setLimit((n) => n + 20)}
        >
          {t("figures.showMore")}
        </Button>
      )}
      {items.length < counts.total && (
        <p className="text-sm text-muted-foreground">
          {t("figures.full", { shown: items.length, count: counts.total })}
        </p>
      )}
    </section>
  );
}
