import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CustomerDebt, Order, SettlementOperation } from "@/types";
import type { PaymentReview } from "@/types/ownerSettlement";

interface Props {
  operation: SettlementOperation;
  isSaleCurrent?: () => boolean;
  inspection?: string;
  summary: string;
  onClose: () => void;
  onSettled: (document: Order | CustomerDebt) => void | Promise<void>;
}

export function RequestOwnerReview({ operation, isSaleCurrent, inspection, summary, onClose, onSettled }: Props) {
  const { t } = useI18n();
  const [review, setReview] = useState<PaymentReview>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);

  const submit = async () => {
    if (pending || uncertain || (operation.path === "orders" && !isSaleCurrent?.())) return;
    setPending(true);
    setError("");
    try {
      if (review) await onSettled(await api.staffAccess.settleReviewed(operation, review));
      else setReview(await api.staffAccess.requestPaymentReview(operation, inspection));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) setError(t("login.attempts"));
      else if (cause instanceof ApiError && cause.fields?.pending) setError(t("access.waitOwner"));
      else if (cause instanceof ApiError && cause.fields?.review) {
        setReview(undefined);
        setError(t("access.checkReference"));
      } else if (review && (!(cause instanceof ApiError) || cause.status === 0 || cause.status >= 500)) {
        setUncertain(true);
        setError(t("access.notPosted"));
      } else setError(t("access.checkPayment"));
    } finally {
      setPending(false);
    }
  };

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{t("access.askOwner")}</DialogTitle>
        <DialogDescription className="max-h-[34dvh] overflow-y-auto whitespace-pre-line break-words text-base font-semibold text-foreground">
          {summary}
        </DialogDescription>
      </DialogHeader>
      {review && !uncertain && <div role="status" className="space-y-2">
        <p>{t("access.shareReference")}</p>
        <p className="rounded-lg bg-muted p-3 text-center">
          <span className="sr-only">{t("access.reference")}</span>
          <bdi className="num text-2xl font-bold tracking-wider" dir="ltr" data-testid="payment-reference">{review.reference}</bdi>
        </p>
        <p>{t("access.afterApproval")}</p>
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {uncertain ? <Button size="lg" onClick={onClose}>{t("common.close")}</Button>
        : <Button size="lg" className="h-auto min-h-11 whitespace-normal" disabled={pending}
          data-testid={review ? "record-reviewed-payment" : "request-owner-review"} onClick={submit}>
          {t(pending ? "common.loading" : review ? "access.record" : "access.askOwner")}
        </Button>}
    </DialogContent>
  </Dialog>;
}
