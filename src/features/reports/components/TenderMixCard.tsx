import { Link } from "react-router-dom";
import { Banknote, BookUser, CreditCard, Gift } from "lucide-react";
import { hasAbility } from "@/app/abilities";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { receiptLink } from "@/features/orders/receiptLinks";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import type { PaymentMethod, SalesRangeReport } from "@/types";
import { arabiColors, badgeToneStyle, tenderBadgeTone, tenderColor } from "./reportTokens";

const methodIcon: Record<PaymentMethod, React.ReactNode> = {
  cash: <Banknote aria-hidden />,
  card: <CreditCard aria-hidden />,
  debt: <BookUser aria-hidden />,
  store_credit: <Gift aria-hidden />,
};

/**
 * Tender mix breakdown matching kit Arabi-Reports.jpg:
 * emerald cash, violet card, amber on account, blue store credit.
 * Negative net tenders are explicitly labelled and never rendered as misleading positive bars.
 */
export function TenderMixCard({ report }: { report: SalesRangeReport }) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const money = useMoney();
  const { abilities } = useAuth();
  const canSell = hasAbility(abilities, "pos.sell");
  const payments = report.payments ?? [];
  const { from, to } = report.range;

  const positiveTotal = payments.reduce((sum, p) => sum + (p.amount > 0 ? p.amount : 0), 0);

  return (
    <section
      aria-label={ar ? "كيف دفعوا؟" : "How customers paid"}
      className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-border/70 bg-card p-4 sm:p-5"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold leading-snug">
            {ar ? "كيف دفعوا؟" : "How customers paid"}
          </h2>
          <span className="text-xs font-medium text-muted-foreground">
            {t("figures.payments")}
          </span>
        </div>

        {!payments.length ? (
          <p className="rounded-xl bg-muted/50 px-4 py-6 text-center text-sm text-muted-foreground">
            {t("figures.empty")}
          </p>
        ) : (
          <ul className="space-y-3.5">
            {payments.map(({ method, amount }) => {
              const negative = amount < 0;
              const pct =
                !negative && positiveTotal > 0 ? Math.min(100, (amount / positiveTotal) * 100) : 0;
              const label = t(`receipt.method.${method}`);
              const rowContent = (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2.5 text-sm font-semibold text-foreground sm:text-base">
                      <span
                        aria-hidden
                        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4"
                        style={badgeToneStyle[tenderBadgeTone[method]]}
                      >
                        {methodIcon[method]}
                      </span>
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {negative && (
                        <span
                          className="rounded-md px-1.5 py-0.5 text-xs font-semibold"
                          style={badgeToneStyle.rose}
                        >
                          {ar ? "صافي سالب" : "Net negative"}
                        </span>
                      )}
                      <bdi
                        dir="ltr"
                        className={cn(
                          "money num text-sm font-bold sm:text-base",
                          negative && "text-destructive",
                        )}
                      >
                        {money(amount)}
                      </bdi>
                    </span>
                  </div>
                  <div
                    aria-hidden
                    className="mt-2 h-2.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: arabiColors.well }}
                  >
                    {!negative && pct > 0 && (
                      <span
                        className="block h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${Math.max(2, pct)}%`,
                          backgroundColor: tenderColor[method],
                        }}
                      />
                    )}
                  </div>
                </>
              );

              return (
                <li key={method}>
                  {canSell ? (
                    <Link
                      to={receiptLink({ from, to, method, kind: "posted" })}
                      className="block min-h-11 rounded-xl p-1.5 -m-1.5 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                    >
                      {rowContent}
                    </Link>
                  ) : (
                    <div className="block py-0.5">{rowContent}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {canSell && (
        <Button variant="secondary" className="min-h-11 w-full rounded-xl font-semibold" asChild>
          <Link to={receiptLink({ from, to, kind: "posted" })}>
            {ar ? "عرض الفواتير" : "View receipts"}
          </Link>
        </Button>
      )}
    </section>
  );
}
