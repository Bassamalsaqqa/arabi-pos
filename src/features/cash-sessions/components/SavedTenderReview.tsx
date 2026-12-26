import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/components/QueryState";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useSavedTender } from "@/hooks/useTenderRecord";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { finishTender, type SavedTender } from "@/services/savedTender";

export function SavedTenderReview({ review }: { review?: () => void }) {
  const { scope, record, failed } = useSavedTender();
  const { t } = useI18n();
  if (failed) return <p role="alert">{t("pos.storageFailed")}</p>;
  if (!scope || !record) return null;
  return <Payment key={record.identity.key} scope={scope} record={record} review={review} />;
}

function Payment({ scope, record, review }: { scope: string; record: SavedTender; review?: () => void }) {
  const { t } = useI18n();
  const money = useMoney();
  const client = useQueryClient();
  const ledger = useLedger();
  const [approve, setApprove] = useState(false);
  const { identity, operation, parts } = record;
  const title = t(identity.kind === "void" ? "orders.void" : identity.kind === "refund" ? "orders.return.mode.refund"
    : identity.kind === "reversal" ? "ledger.reversal" : "debts.recordPayment");
  const account = identity.kind === "collection" || identity.kind === "reversal";
  const cash = parts.reduce((sum, part) => part.method === "cash" ? sum + Math.round(part.amount * 100) : sum, 0);
  const returnedCashCents = !account && cash ? cash : undefined;
  const bookOnly = !account && !cash && !parts.some(part => part.method === "card");
  const guide = bookOnly ? "tender.bookGuide" : returnedCashCents ? "tender.payoutGuide"
    : identity.kind === "reversal" ? "collection.noRepeat"
    : parts[0].method === "transfer" ? "tender.bankGuide" : "tender.guide";
  const check = useQuery({
    queryKey: ["payment-review", scope, identity.key], gcTime: 0, staleTime: 0, retry: false,
    refetchOnWindowFocus: !approve,
    queryFn: async () => {
      const match = await api.cashSessions.inspectTicket(identity);
      if (match.status === "active" || match.status === "held") throw new Error("Unexpected payment result");
      const customer = account && !match.resolutionId ? await api.customerDebts.account(identity.subjectId!) : null;
      return { match, customer: customer?.customer.name };
    },
  });
  const match = check.data?.match;
  const posted = match?.status === "posted";
  const competing = match?.status === "voided_elsewhere";
  const mismatch = (posted || competing) && (match.total == null || Math.round(match.total * 100) !== parts.reduce((sum,p) => sum + Math.round(p.amount * 100), 0))
    || competing && (identity.kind !== "void" || match.documentId !== identity.subjectId || parts.some(p => p.method !== "cash"));
  const reference = (operation.body as { terminalReference?: string }).terminalReference;
  const cards = (operation.body as { terminalReturns?: import("@/types/cardReturns").TerminalReturn[] }).terminalReturns;
  const incomplete = !!cards?.length && !(operation.body as { terminalConfirmed?: boolean }).terminalConfirmed;
  const summary = [
    [title, record.number ?? check.data?.customer].filter(Boolean).join(" · "),
    ...parts.map(p => [t(p.method === "transfer" ? "expenses.method.transfer" : `receipt.method.${p.method}`), money(p.amount)].join(" · ")),
    ...(cards ?? []).map(p => [t("tender.reference"), p.terminalReference || "#" + p.paymentId.slice(-6), money(p.amountCents / 100)].join(" · ")),
    reference && t("tender.reference") + " · " + reference,
    (operation.body as { reason?: string }).reason,
  ].filter(Boolean).join("\n");
  const finish = () => {
    finishTender(scope, identity.key);
    void ledger.refresh();
    for (const key of ["products", "inventory", "receipt"]) void client.invalidateQueries({ queryKey: [key] });
  };
  return <section data-testid="saved-tender" className="mb-4 space-y-3 rounded-xl border border-primary/50 bg-card p-4">
    <div className="flex gap-2 font-semibold"><ReceiptText className="size-5" />{t("tender.interrupted")}</div>
    <p className="whitespace-pre-line break-words text-lg font-semibold">{summary}</p>
    {competing && <p role="alert" className="font-semibold text-warning">{t("tender.voidedElsewhere")}</p>}
    {check.isError ? <QueryState query={check} /> : !match || check.isFetching ? <p role="status">{t("tender.check")}</p>
      : mismatch ? <p role="alert">{t("tender.conflict")}</p>
      : match.resolutionId ? <>
        <p className="flex flex-wrap items-center gap-2" role="status">
          <CheckCircle2 className="size-5 text-success" />{t(posted ? "tender.recorded" : "drawer.reviewSaved")}
          {match.number && <bdi className="font-semibold">{match.number}</bdi>}
        </p>
        <Button onClick={finish}>{t("tender.close")}</Button>
      </> : competing ? (
        review && !match.cardReturnId && !match.returnClaimId
          ? <Button className="h-auto min-h-11 whitespace-normal" onClick={review}>{t("drawer.review")}</Button>
          : <p>{t("tender.voidReview")}</p>
      ) : incomplete ? <p role="alert">{t("cardReturn.hint")}</p> : <>
        <p>{t("tender.missing")} {t(guide)}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {!bookOnly && <Button size="lg" className="h-auto min-h-11 whitespace-normal" onClick={() => setApprove(true)}>
            {t(returnedCashCents ? "tender.verifyPayout" : "access.settle")}
          </Button>}
          {review && !match.returnClaimId && !match.cardReturnId && <Button variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={review}>{t("drawer.review")}</Button>}
        </div>
      </>}
    {approve && match?.status === "unposted" && !match.resolutionId && <ManagerApprovalDialog action="settle" operation={operation}
      returnedCashCents={returnedCashCents}
      funds={identity.kind === "reversal" ? "reversal" : parts[0].method === "transfer" ? "transfer" : cash ? "cash" : undefined}
      summary={summary} onClose={() => { setApprove(false); void check.refetch(); }}
      onSettled={document => {
        toast.success([t("ledger.confirmed"), "receiptNumber" in document ? document.receiptNumber : document.referenceNumber].filter(Boolean).join(" · "));
        finish();
      }} />}
  </section>;
}
