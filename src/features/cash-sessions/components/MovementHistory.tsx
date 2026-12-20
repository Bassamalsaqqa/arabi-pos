import { useQuery } from "@tanstack/react-query";
import { useStore } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { ReceiptDateTime } from "@/components/ReceiptDateTime";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CashDrawerEvent } from "@/types";
import { manualLabels } from "../movements";

export function MovementHistory({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  const history = useQuery({
    queryKey: ["session", "movements", id], queryFn: () => api.cashSessions.events(id, true), staleTime: 0, gcTime: 0,
  });
  return <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("drawer.manual")}</DialogTitle></DialogHeader>
      {!history.isSuccess ? <QueryState query={history} />
        : history.data.length ? <MovementRows events={history.data} /> : <p className="py-4 text-muted-foreground">{t("common.empty")}</p>}
    </DialogContent>
  </Dialog>;
}

export function MovementRows({ events }: { events: CashDrawerEvent[] }) {
  const { store } = useStore();
  const { t, locale } = useI18n();
  const money = useMoney();
  const labels = {
    opening_float: t("session.openingFloat"), sale: t("session.cashSales"), refund: t("ledger.returns"),
    void: locale === "ar" ? "إلغاء بيع" : "Voided sale", expense: t("expenses.title"),
    supplier_payment: t("ledger.paidToSuppliers"), collection: t("ledger.collection"),
    collection_reversal: t("ledger.reversal"), pay_in: t(manualLabels.pay_in), pay_out: t(manualLabels.pay_out),
    safe_drop: t(manualLabels.safe_drop), correction: t(manualLabels.correction),
  };
  return <ol className="min-w-0 divide-y text-sm [overflow-wrap:anywhere]">
    {events.map(e => <li key={e.id} className="space-y-1 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-semibold">
        <span>{labels[e.type]}</span><bdi className="num text-base">{money(e.amount)}</bdi>
      </div>
      <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
        <ReceiptDateTime iso={e.createdAt} timeZone={store?.settings?.localization.timezone} />
        {e.createdByName && <bdi>{e.createdByName}</bdi>}
        {e.approvedByUserId && <span>{t("drawer.approver")} <bdi>{e.approvedByName || e.approvedByUserId.slice(-8)}</bdi></span>}
      </div>
      {(e.reasonNote || (e.sourceType === "manual" && e.reasonCode)) &&
        <p dir="auto" className="whitespace-pre-wrap">{[e.sourceType === "manual" && e.reasonCode, e.reasonNote].filter(Boolean).join(" · ")}</p>}
    </li>)}
  </ol>;
}
