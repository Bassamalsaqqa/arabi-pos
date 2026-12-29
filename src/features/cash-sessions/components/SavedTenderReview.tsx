import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { QueryState } from "@/components/QueryState";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useSavedTender } from "@/hooks/useTenderRecord";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { finishTender, readTender, savedCashCollection, type SavedTender } from "@/services/savedTender";

type ReviewProps = { drawerId?: string; review?: () => void };

export function SavedTenderReview({ drawerId, review }: ReviewProps) {
  const { scope, record, failed } = useSavedTender();
  const { t } = useI18n();
  if (failed) return <p role="alert">{t("pos.storageFailed")}</p>;
  if (!scope || !record) return null;
  return <Payment key={record.identity.key} scope={scope} record={record} drawerId={drawerId} review={review} />;
}

function Payment({ scope, record, drawerId, review }: ReviewProps & { scope: string; record: SavedTender }) {
  const { t } = useI18n();
  const { user, selectedStore, restricted } = useAuth();
  const network = useNetworkStatus();
  const money = useMoney();
  const client = useQueryClient();
  const ledger = useLedger();
  const [approve, setApprove] = useState(false);
  const [received, setReceived] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [original] = useState(() => JSON.stringify(record));
  const { identity, operation, parts } = record;
  const collection = savedCashCollection(record);
  const role = selectedStore && (user?.rolesByStore?.[selectedStore.id] ?? user?.role);
  const ordinary = !restricted && role === "cashier" && !!collection;
  const title = t(identity.kind === "void" ? "orders.void" : identity.kind === "refund" ? "orders.return.mode.refund"
    : identity.kind === "reversal" ? "ledger.reversal" : collection ? "tender.savedCash" : "debts.recordPayment");
  const account = identity.kind === "collection" || identity.kind === "reversal";
  const cash = parts.reduce((sum, part) => part.method === "cash" ? sum + Math.round(part.amount * 100) : sum, 0);
  const returnedCashCents = !account && cash ? cash : undefined;
  const bookOnly = !account && !cash && !parts.some(part => part.method === "card");
  const guide = bookOnly ? "tender.bookGuide" : returnedCashCents ? "tender.payoutGuide"
    : identity.kind === "reversal" ? "collection.noRepeat"
    : parts[0].method === "transfer" ? "tender.bankGuide" : "tender.guide";
  const check = useQuery({
    queryKey: ["payment-review", scope, identity.key], gcTime: 0, staleTime: 0, retry: false,
    refetchOnWindowFocus: !approve && !saving,
    queryFn: async () => {
      const match = await api.cashSessions.inspectTicket(identity, role === "cashier" ? collection : undefined);
      if (match.status === "active" || match.status === "held") throw new Error("Unexpected payment result");
      const customer = account && !match.resolutionId ? await api.customerDebts.account(identity.subjectId!) : null;
      return { match, customer: customer?.customer.name, customerId: customer?.customer.id };
    },
  });
  const match = check.data?.match;
  const posted = match?.status === "posted";
  const competing = match?.status === "voided_elsewhere";
  const invalidCash = identity.kind === "collection" && (parts.some(part => part.method === "cash") || (operation.body as { method?: string }).method === "cash")
    && (!collection || original !== JSON.stringify(record) || match?.cashConflict || (!match?.resolutionId && check.data?.customerId !== identity.subjectId));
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
  const retryCash = async () => {
    if (!ordinary || !collection || !received || saving || check.isFetching || !check.isSuccess || invalidCash
      || !identity.subjectId || drawerId !== identity.cashSessionId || match?.status !== "unposted" || match.resolutionId) return;
    setSaving(true);
    setError("");
    setReceived(false);
    try {
      if (network.status === "offline") await network.retry();
      if (JSON.stringify(readTender(scope)) !== original) {
        setError(t("tender.conflict"));
        return;
      }
      await api.customerDebts.recordPayment(identity.subjectId, collection, identity.key);
      // Keep the saved payment until inspection shows the receipt and the cashier acknowledges it.
      await ledger.refresh();
    } catch (cause) {
      setError(ledger.explain(cause));
      if (cause instanceof ApiError && cause.status === 0) await network.retry();
      await check.refetch();
    } finally {
      setSaving(false);
    }
  };
  return <section data-testid="saved-tender" className="mb-4 space-y-3 rounded-2xl bg-card p-4 [overflow-wrap:anywhere]">
    <div className="flex items-center gap-2 rounded-xl bg-[hsl(var(--arabi-honey))] p-3 text-lg font-bold text-[hsl(var(--arabi-warn))]"><ReceiptText className="size-5 shrink-0" />{t("tender.interrupted")}</div>
    <p className="whitespace-pre-line break-words text-lg font-semibold">{summary}</p>
    {competing && <p role="alert" className="font-semibold text-warning">{t("tender.voidedElsewhere")}</p>}
    {check.isError ? <QueryState query={check} /> : !match || check.isFetching ? <p role="status">{t("tender.check")}</p>
      : mismatch || invalidCash ? <p role="alert">{t("tender.conflict")}</p>
      : match.resolutionId ? <>
        <p className="flex flex-wrap items-center gap-2" role="status">
          <CheckCircle2 className="size-5 text-success" />{t(posted ? "tender.recorded" : "drawer.reviewSaved")}
          {match.number && <bdi dir="ltr" className="font-semibold">{match.number}</bdi>}
        </p>
        <Button onClick={finish}>{t("tender.close")}</Button>
      </> : competing ? (
        review && !match.cardReturnId && !match.returnClaimId
          ? <Button className="h-auto min-h-11 whitespace-normal" onClick={review}>{t("drawer.review")}</Button>
          : <p>{t("tender.voidReview")}</p>
      ) : ordinary && !approve ? <>
        <p>{t("tender.missing")} {t("tender.cashOnce")}</p>
        {drawerId !== identity.cashSessionId ? <p role="alert">{t("ledger.closed")}</p> : <>
          <Label className="flex min-h-11 cursor-pointer items-start gap-3 leading-relaxed">
            <Checkbox className="mt-0.5 size-5" checked={received} disabled={saving} onCheckedChange={value => setReceived(value === true)} />
            {t("tender.cashReceived")}
          </Label>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <Button size="lg" data-testid="retry-saved-cash" className="h-auto min-h-11 whitespace-normal"
            disabled={!received || saving} onClick={retryCash}>
            {t(saving ? "common.loading" : "tender.retryCash")}
          </Button>
        </>}
      </> : incomplete ? <p role="alert">{t("cardReturn.hint")}</p> : <>
        <p>{t("tender.missing")} {t(guide)}</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {!bookOnly && <Button size="lg" className="h-auto min-h-11 whitespace-normal" onClick={() => setApprove(true)}>
            {t(returnedCashCents ? "tender.verifyPayout" : "access.settle")}
          </Button>}
          {review && !match.returnClaimId && !match.cardReturnId && <Button variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={review}>{t("drawer.review")}</Button>}
        </div>
      </>}
    {approve && !invalidCash && match?.status === "unposted" && !match.resolutionId && <ManagerApprovalDialog action="settle" operation={operation}
      inspection={collection ? match.review : undefined}
      returnedCashCents={returnedCashCents}
      funds={identity.kind === "reversal" ? "reversal" : parts[0].method === "transfer" ? "transfer" : cash ? "cash" : undefined}
      summary={summary} onClose={() => { setApprove(false); void check.refetch(); }}
      onSettled={document => {
        toast.success([t("ledger.confirmed"), "receiptNumber" in document ? document.receiptNumber : document.referenceNumber].filter(Boolean).join(" · "));
        finish();
      }} />}
  </section>;
}
