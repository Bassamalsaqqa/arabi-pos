import { formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { CashSessionReport } from "@/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function ShiftReportDialog({
  report,
  open,
  onClose,
}: {
  report: CashSessionReport | null;
  open: boolean;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{arabic ? "تقرير الوردية" : "Shift report"}</DialogTitle>
        </DialogHeader>
        {!report ? (
          <div className="py-10 text-center text-sm text-muted-foreground">{arabic ? "جاري التحميل..." : "Loading..."}</div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label={arabic ? "المبيعات" : "Sales"} value={money(report.stats.totalSales)} />
              <Metric label={arabic ? "النقد المتوقع" : "Expected"} value={money(report.stats.expectedCash ?? 0)} />
              <Metric label={arabic ? "النقد المعدود" : "Counted"} value={money(report.session.closingAmount ?? 0)} />
              <Metric label={arabic ? "الفرق" : "Variance"} value={money(report.session.difference ?? 0)} />
            </div>
            <div className="rounded-lg border p-3 text-sm">
              <div>{arabic ? "الفتح" : "Opened"}: <span className="num">{formatDateTime(report.session.openedAt, locale)}</span></div>
              {report.session.closedAt && <div>{arabic ? "الإغلاق" : "Closed"}: <span className="num">{formatDateTime(report.session.closedAt, locale)}</span></div>}
              {report.session.varianceReason && <div className="mt-2">{arabic ? "سبب الفرق" : "Variance reason"}: {report.session.varianceReason}</div>}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{arabic ? "سجل الحركات" : "Movement journal"}</h3>
              <div className="divide-y rounded-lg border">
                {report.events.map((event) => (
                  <div key={event.id} className="flex items-start justify-between gap-3 p-3 text-sm">
                    <div>
                      <div className="font-medium">{eventLabel(event.type, arabic)}</div>
                      <div className="text-xs text-muted-foreground">
                        {event.reasonCode || event.sourceType} · <span className="num">{formatDateTime(event.createdAt, locale)}</span>
                      </div>
                    </div>
                    <div className={`num font-bold ${event.amount < 0 ? "text-destructive" : "text-success"}`}>
                      {money(event.amount)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-muted/20 p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 num font-bold">{value}</div>
    </div>
  );
}

function eventLabel(type: CashSessionReport["events"][number]["type"], arabic: boolean) {
  const labels = {
    opening_float: ["رصيد الافتتاح", "Opening float"],
    sale: ["بيع نقدي", "Cash sale"],
    refund: ["مرتجع نقدي", "Cash refund"],
    void: ["إلغاء بيع", "Voided sale"],
    expense: ["مصروف", "Expense"],
    supplier_payment: ["دفعة مورد", "Supplier payment"],
    pay_in: ["إيداع نقدي", "Pay in"],
    pay_out: ["سحب نقدي", "Pay out"],
    safe_drop: ["إيداع خزنة", "Safe drop"],
    correction: ["تصحيح", "Correction"],
  } as const;
  return labels[type][arabic ? 0 : 1];
}
