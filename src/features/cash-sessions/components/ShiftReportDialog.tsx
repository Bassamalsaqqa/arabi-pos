import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { DrawerBreakdown } from "./DrawerBreakdown";

export function ShiftReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { store } = useStore();
  const money = useMoney();
  const date = (d: string) => formatDateTime(d, locale, store?.settings?.localization.timezone);
  const report = useQuery({ queryKey: ["session", "report", id], queryFn: () => api.cashSessions.report(id) });
  const { session, stats, events } = report.data ?? {};
  const labels = {
    opening_float: t("session.openingFloat"), sale: t("session.cashSales"), refund: t("ledger.returns"),
    void: locale === "ar" ? "إلغاء بيع" : "Voided sale", expense: t("expenses.title"),
    supplier_payment: t("ledger.paidToSuppliers"), collection: t("ledger.collection"),
    collection_reversal: t("ledger.reversal"), pay_in: t("ledger.payIn"), pay_out: t("ledger.payOut"),
    safe_drop: t("ledger.drop"), correction: t("ledger.correction"),
  };
  return (
    <Dialog open onOpenChange={next => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("drawer.closed")}</DialogTitle>
        </DialogHeader>
        {report.isError || !session || !stats || stats.blindClose ? <QueryState query={report} /> :
          <div data-receipt={store?.settings?.receipt.paperWidth ?? "80mm"}
            className="mx-auto max-w-full space-y-4 text-sm [overflow-wrap:anywhere] screen-wide-report print:text-[12px]">
            <h2 className="font-bold">{store?.name} · {t("drawer.closed")}</h2>
            <div className="grid gap-1">
              <Row label={t("session.openedAt")} value={[session.openedByName, date(session.openedAt)].filter(Boolean).join(" · ")} />
              {session.closedAt && <Row label={t("session.closedAt")} value={[session.closedByName, date(session.closedAt)].filter(Boolean).join(" · ")} />}
              {session.approvedByName && <Row label={t("drawer.approver")} value={session.approvedByName} />}
            </div>
            <DrawerBreakdown stats={stats} />
            <div className="grid gap-2 rounded-xl bg-muted p-3 print:p-0">
              {session.closingAmount != null && <Row label={t("session.closingAmount")} value={money(session.closingAmount)} />}
              {session.difference != null && <Row label={t("session.difference")} value={money(session.difference)} />}
              {session.varianceReason && <Row label={t("drawer.reason")} value={session.varianceReason} />}
              {session.denominationCounts?.filter(row => row.count > 0).map(row =>
                <Row key={row.value} label={money(row.value) + " × " + row.count} value={money(row.value * row.count)} />)}
              {session.notes && <p className="whitespace-pre-wrap">{session.notes}</p>}
            </div>
            <div className="grid gap-1 border-t pt-3">
              <Row label={t("ledger.receipts") + " (" + stats.orders + ")"} value={money(stats.grossSales)} />
              <Row label={t("ledger.returns") + " (" + stats.refunds + ")"} value={money(stats.returns)} />
              <Row label={t("ledger.salesNet")} value={money(stats.totalSales)} />
              <Row label={t("ledger.cashNet")} value={money(stats.cashSales)} />
              <Row label={t("session.cardSales")} value={money(stats.cardSales)} />
              <Row label={t("ledger.credit")} value={money(stats.storeCreditSales)} />
              <Row label={t("ledger.account")} value={money(stats.debtSales)} />
            </div>
            <details className="print:hidden">
              <summary className="cursor-pointer py-3 font-semibold">{t("drawer.history")} ({stats.movementCount})</summary>
              <ol className="divide-y">
                {events?.map(e => <li key={e.id} className="py-2">
                  <Row label={labels[e.type]} value={money(e.amount)} />
                  <p className="text-xs text-muted-foreground">
                    {[date(e.createdAt), e.sourceType === "manual" && e.reasonCode, e.reasonNote].filter(Boolean).join(" · ")}
                  </p>
                </li>)}
              </ol>
            </details>
          </div>}
        <Button size="lg" onClick={() => window.print()} disabled={report.isError || !session || stats?.blindClose}>
          <Printer />{t("receipt.printNow")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex flex-wrap justify-between gap-x-3">
    <span className="text-muted-foreground">{label}</span><bdi className="num font-semibold">{value}</bdi>
  </div>;
}
