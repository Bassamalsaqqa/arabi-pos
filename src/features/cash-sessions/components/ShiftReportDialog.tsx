import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Printer } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { catalogName } from "@/utils/catalog";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { PracticeStamp } from "@/components/PracticeStamp";
import { DrawerBreakdown } from "./DrawerBreakdown";
import { MovementRows } from "./MovementHistory";

export function ShiftReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const report = useQuery({ queryKey: ["session", "report", id], queryFn: () => api.cashSessions.report(id) });
  const { session, stats, events } = report.data ?? {};
  const ready = report.isSuccess && !!session && !!stats && !stats.blindClose;
  const title = t("drawer.closed");
  const zone = store?.settings?.localization.timezone;
  return (
    <Dialog open onOpenChange={next => !next && onClose()}>
      <DialogContent className="grid-rows-[auto_minmax(5rem,1fr)_auto] gap-3 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="leading-snug">{title}</DialogTitle>
        </DialogHeader>
        {!ready ? (
          stats?.blindClose && !report.isError
            ? <p role="status">{t("drawer.blind")}</p>
            : <QueryState query={report} />
        ) : (
          <div className="scroll-soft min-w-0 overflow-y-auto" role="region" aria-label={t("session.summary")} tabIndex={0}>
            <div data-receipt={store?.settings?.receipt.paperWidth ?? "80mm"}
              className="screen-wide-report mx-auto max-w-full text-base [overflow-wrap:anywhere] print:text-[12px] print:leading-snug">
              {/* The shared thermal stylesheet already reserves 2 mm on each edge. */}
              <div className="space-y-4 print:space-y-2 print:px-[3mm]">
                <header className="space-y-2 border-b pb-3 print:break-inside-avoid print:border-black print:pb-2">
                  <PracticeStamp />
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 print:block print:text-center">
                    <strong className="text-base"><bdi>{store ? catalogName(store, locale) : t("app.name")}</bdi></strong>
                    <p className="hidden font-bold print:block">{title}</p>
                    <span className="text-muted-foreground">
                      {locale === "ar" ? "مرجع الوردية" : "Shift ref."}{" "}
                      <bdi dir="ltr" className="num font-semibold text-foreground">{session.id.slice(-8)}</bdi>
                    </span>
                  </div>
                  <dl className="space-y-2 print:space-y-1">
                    <Row label={t("session.openedAt")} value={<ReceiptDateTime iso={session.openedAt} timeZone={zone} operator={session.openedByName} />} />
                    {session.closedAt && <Row label={t("session.closedAt")} value={<ReceiptDateTime iso={session.closedAt} timeZone={zone} operator={session.closedByName} />} />}
                    {session.approvedByName && <Row label={t("drawer.approver")} value={<bdi>{session.approvedByName}</bdi>} />}
                  </dl>
                </header>

                <section className="space-y-2 print:space-y-1 print:[&_dl]:text-[12px] print:[&_dl]:leading-snug print:[&_dl]:gap-1 print:[&_dl>div]:break-inside-avoid print:[&_dl>div]:gap-x-1 print:[&_dd]:ms-auto">
                  <h3 className="font-bold print:break-after-avoid">{t("drawer.cash")}</h3>
                  <DrawerBreakdown stats={stats} />
                  <dl className="space-y-2 rounded-xl bg-muted p-3 print:space-y-1 print:rounded-none print:border-y print:border-black print:bg-transparent print:px-0 print:py-1">
                    {session.closingAmount != null && <Row label={t("session.closingAmount")} value={money(session.closingAmount)} />}
                    {session.difference != null && (
                      <Row label={<strong className="text-foreground">
                        {t(session.difference < 0 ? "session.diffShort" : session.difference > 0 ? "session.diffOver" : "session.diffMatch")}
                      </strong>} value={money(session.difference)} />
                    )}
                    {session.varianceReason && <Row label={t("drawer.reason")} value={<bdi>{session.varianceReason}</bdi>} />}
                    {session.denominationCounts?.filter(row => row.count > 0).map(row =>
                      <Row key={row.value} label={<bdi dir="ltr"><bdi dir="ltr">{money(row.value)}</bdi> × {row.count}</bdi>}
                        value={money(row.value * row.count)} />)}
                  </dl>
                  {session.notes && <p className="whitespace-pre-wrap"><span className="text-muted-foreground">{t("common.note")}</span>{" "}
                    <bdi>{session.notes}</bdi></p>}
                </section>

                <section className="space-y-2 border-t pt-3 print:space-y-1 print:border-0 print:pt-0">
                  <h3 className="font-bold print:break-after-avoid">{t("file.summary")}</h3>
                  <dl className="space-y-1">
                    <Row label={t("ledger.receipts") + " (" + stats.orders + ")"} value={money(stats.grossSales)} />
                    <Row label={t("ledger.returns") + " (" + stats.refunds + ")"} value={money(stats.returns)} />
                    <Row label={<strong className="text-foreground">{t("ledger.salesNet")}</strong>} value={money(stats.totalSales)} />
                    <Row label={t("ledger.cashNet")} value={money(stats.cashSales)} />
                    <Row label={t("session.cardSales")} value={money(stats.cardSales)} />
                    <Row label={t("ledger.credit")} value={money(stats.storeCreditSales)} />
                    <Row label={t("ledger.account")} value={money(stats.debtSales)} />
                  </dl>
                </section>
                <details className="group border-t print:hidden">
                  <summary className="mt-3 flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-xl bg-primary-soft px-3 py-2 font-semibold text-primary focus-visible:outline-offset-[-2px] [&::-webkit-details-marker]:hidden">
                    <BookOpen className="size-5 shrink-0" aria-hidden />{t("drawer.history")} ({stats.movementCount})<DisclosureIndicator />
                  </summary>
                  {events && <MovementRows events={events} />}
                </details>
              </div>
            </div>
          </div>
        )}
        <Button size="lg" onClick={() => window.print()} disabled={!ready}>
          <Printer aria-hidden />{locale === "ar" ? "طباعة التقرير" : "Print report"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 print:break-inside-avoid print:gap-x-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="num ms-auto min-w-0 text-end font-semibold">{typeof value === "string" ? <bdi dir="ltr">{value}</bdi> : value}</dd>
    </div>
  );
}
