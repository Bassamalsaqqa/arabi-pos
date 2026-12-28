import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { QueryState } from "@/components/QueryState";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { manualLabels } from "../movements";
import { deviceTickets, watchDevice } from "@/services/deviceTickets";
import { CashReviewConflict, unresolvedCount } from "@/services/ticketStorage";

export function DeviceReview({ storeId, onClose, onDone }: {
  storeId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const [index, setIndex] = useState(0);
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  const check = useQuery({
    queryKey: ["device-review", storeId, index], retry: false, staleTime: 0, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async () => {
      const before = unresolvedCount(storeId);
      const list = deviceTickets(storeId);
      // Discovery may have finished the last confirmed review after a crash.
      if (before && !list.length && unresolvedCount(storeId) === 0) return null;
      const ticket = list[index];
      if (!ticket) throw new Error("Device tickets changed");
      if (network.status === "offline") await network.retry();
      ticket.ensureCurrent();
      const match = await api.cashSessions.inspectTicket(ticket.identity);
      ticket.ensureCurrent();
      const tenders = match.status === "active" ? [] : ticket.tenders();
      return { ticket, match, tenders, count: list.length };
    },
  });
  const review = check.data;
  const status = useSyncExternalStore(watchDevice, () => {
    try { review?.ticket.ensureCurrent(); return "current"; }
    catch (error) { return error instanceof CashReviewConflict ? "conflict" : "stale"; }
  });
  const current = status === "current";
  const save = useMutation({
    mutationFn: async () => {
      if (!review || review.match.status === "active" || review.match.returnClaimId || review.match.cardReturnId) throw new Error("No review available");
      const { ticket, match, tenders } = review;
      if (network.status === "offline") await network.retry();
      ticket.beginReview();
      const id = match.resolutionId ?? (await api.cashSessions.resolveTicket({
        ...ticket.identity, status: review.match.status, review: review.match.review, verified: true, reason: reason.trim(),
        ...(review.match.status === "voided_elsewhere" && { cashVerified: verified }),
        observed: tenders.map(p => ({ method: p.method, amount: p.tenderedAmount ?? p.amount })),
      })).resolutionId;
      ticket.finish(id);
    },
    onSuccess: onDone,
    onError: cause => {
      if (review?.ticket.identity.kind === "void" && cause instanceof ApiError && cause.fields?.status) {
        setVerified(false);
        void check.refetch();
      }
    },
  });
  const match = current && review && review.match.status !== "active" ? review.match : undefined;
  const already = !!match?.resolutionId;
  const competing = match?.status === "voided_elsewhere";
  const movement = review?.ticket.identity.movementType;
  const hold = review?.ticket.identity.kind === "hold";
  const payment = !!review?.ticket.identity.subjectId;
  const receiptReversal = review?.ticket.identity.kind === "refund" || review?.ticket.identity.kind === "void";
  const disabled = save.isPending || check.isFetching;
  return <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
    <DialogContent className="max-h-[94dvh] overflow-y-auto">
      <DialogHeader className="pe-6">
        <DialogTitle>{t(movement ? "drawer.reviewMove" : "drawer.review")}</DialogTitle>
        {competing
          ? <DialogDescription role="alert" className="text-base font-semibold text-warning">{t("tender.voidedElsewhere")}</DialogDescription>
          : <DialogDescription>{t(movement ? "drawer.moveHint" : "drawer.reviewHint")}</DialogDescription>}
      </DialogHeader>
      {check.error instanceof CashReviewConflict || status === "conflict" ? <p role="alert">{t("drawer.reviewClaimChanged")}</p>
        : !check.isSuccess ? <QueryState query={check} /> : !current ? <p role="alert">{t("drawer.reviewRetry")}</p>
        : !review ? <p role="status">{t("drawer.reviewSaved")}</p>
        : !match ? <p>{t("drawer.reviewActive")}</p>
        : match.cardReturnId ? <p role="status">{t("cardReturn.pending")}</p> : match.returnClaimId ? <p role="status">{t("collection.pending")}</p> : <>
        <section className="space-y-2">
          <div className="text-sm"><bdi>{match.cashier}</bdi>{match.register && <> · <bdi>{match.register}</bdi></>}</div>
          <div className="flex flex-wrap justify-between gap-2 text-base font-bold">
            {t(competing ? "orders.void" : movement ? (match.status === "posted" ? "drawer.moveFound" : already ? "drawer.moveReconciled" : "drawer.moveMissing") : payment ? (match.status === "posted" ? "tender.recorded" : "tender.missing") : match.status === "posted" ? "drawer.reviewPosted" : match.status === "held" ? "drawer.reviewHeld" : "drawer.reviewMissing")}
            {match.number && <bdi>{match.number}</bdi>}
            {match.total != null && <bdi className="num">{money(match.total)}</bdi>}
          </div>
          {!!review?.tenders.length && <div className="space-y-1 rounded-lg bg-muted p-3">
            <p className="text-sm text-muted-foreground">{t("drawer.reviewLocal")}</p>
            {review.tenders.map((part, i) => <div key={i}>
              <div className="flex flex-wrap justify-between gap-2 font-semibold">
                {t(movement ? manualLabels[movement] : part.method === "transfer" ? "expenses.method.transfer" : `receipt.method.${part.method}`)}
                {part.terminalReference && <bdi className="break-all">{part.terminalReference}</bdi>}
                <bdi className="num">{money(part.tenderedAmount ?? part.amount)}</bdi>
              </div>
              {match.status === "posted" && !!part.changeAmount && <div className="flex justify-between text-sm">
                {t("receipt.change")} <bdi className="num">{money(part.changeAmount)}</bdi>
              </div>}
            </div>)}
          </div>}
        </section>
        {already ? <p role="status">{t("drawer.reviewSaved")}</p> : <>
          <label className="space-y-2 text-sm font-semibold">
            <span>{t("drawer.reviewNote")}</span>
            <Textarea rows={2} value={reason} maxLength={500} disabled={disabled} onChange={event => setReason(event.target.value)} />
          </label>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 leading-6">
            <Checkbox checked={verified} disabled={disabled} className="mt-1 size-5"
              onCheckedChange={value => setVerified(value === true)} />
            {t(competing ? "tender.voidChecked" : movement ? "drawer.moveChecked" : receiptReversal ? "tender.noPayout" : payment ? "tender.corrected" : hold ? "drawer.reviewHold" : match.status === "posted" ? "drawer.reviewMatch" : "drawer.reviewRefund")}
          </label>
        </>}
      </>}
      {save.isError && current && <p role="alert" className="text-sm text-destructive">{t("drawer.reviewRetry")}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={save.isPending}>{t("common.close")}</Button>
        {review && review.count > 1 && <Button variant="outline" disabled={disabled} onClick={() => {
          setReason(""); setVerified(false); save.reset(); setIndex((index + 1) % review.count);
        }}>{t("drawer.reviewNext")}</Button>}
        {match && !match.returnClaimId && !match.cardReturnId && <Button disabled={disabled || (!already && (!verified || !reason.trim()))} onClick={() => save.mutate()}>
          {t(save.isPending ? "common.loading" : "drawer.reviewSave")}
        </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
