import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CashierPayment } from "@/types/ownerSettlement";
import { toWesternDigits } from "@/utils/numbers";
import { OwnerPaymentDetails } from "./OwnerPaymentDetails";

export function OwnerPaymentReview({ restricted, pendingReview }: { restricted: boolean; pendingReview?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const staff = useQuery({
    queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, enabled: restricted && !pendingReview, staleTime: 0,
  });
  if (open) return <ReviewDialog close={() => setOpen(false)} />;
  if (!pendingReview && (!restricted || !staff.isSuccess || staff.data.some(member => member.role === "owner" || member.role === "manager"))) return null;
  return <Button variant="outline" className="mb-4 h-auto min-h-11 whitespace-normal" onClick={() => setOpen(true)}>
    {t("access.ownerReview")}
  </Button>;
}

function ReviewDialog({ close }: { close: () => void }) {
  const { t } = useI18n();
  const network = useNetworkStatus();
  const [reference, setReference] = useState("");
  const [payment, setPayment] = useState<CashierPayment>();
  const [reason, setReason] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [verified, setVerified] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const ready = payment ? !!reason.trim() && verified && !!password : /^[0-9]{8}$/.test(reference);

  // Passwords never enter the query cache, browser storage, or the cashier's session.
  const submit = async () => {
    if (pending || !ready) return;
    setPending(true);
    setError("");
    if (payment) setPassword("");
    try {
      if (network.status === "offline") await network.retry();
      if (!payment) {
        const found = await api.staffAccess.findCashierPayment(reference);
        // A reference cached before the upgrade may lack the sale and discount totals.
        if (found.kind === "sale" && !Number.isFinite(found.total)) {
          setError(t("access.checkReference"));
          return;
        }
        setPayment(found);
        return;
      }
      const result = await api.staffAccess.confirmCashierPayment({
        reference, reviewId: payment.reviewId, reason: reason.trim(), verified: true, password,
      });
      if (result?.confirmed !== true) {
        setRetrying(true);
        setError(t("access.ownerRetry"));
        return;
      }
      toast.success(t("access.ownerApproved"));
      close();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) setError(t("login.attempts"));
      else if (cause instanceof ApiError && cause.fields?.password) setError(t("access.ownerWrong"));
      else if (cause instanceof ApiError && cause.status === 422) {
        setError(t("access.checkReference"));
        if (cause.fields?.review) {
          setPayment(undefined);
          setVerified(false);
          setReason("");
          setRetrying(false);
        }
      } else if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        setError(t("access.checkPayment"));
      } else if (payment) {
        // The first confirmation may have succeeded. Only its original reason can be replayed.
        setRetrying(true);
        setError(t("access.ownerRetry"));
      } else setError(t("login.offline"));
    } finally {
      setPending(false);
    }
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) close(); }}>
    <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{t("access.ownerReview")}</DialogTitle>
        <DialogDescription>{t(payment ? "access.saved" : "access.ownerLookup")}</DialogDescription>
      </DialogHeader>
      {!payment ? <div className="space-y-2">
        <Label htmlFor="payment-reference">{t("access.reference")}</Label>
        <Input id="payment-reference" className="h-12 text-center text-xl" dir="ltr" autoComplete="off" inputMode="numeric"
          value={reference} maxLength={8} disabled={pending} onChange={event => {
            setReference(toWesternDigits(event.target.value)); setError("");
          }} />
      </div> : <>
        <OwnerPaymentDetails payment={payment} reference={reference} />
        <div className="space-y-2">
          <Label htmlFor="settlement-reason">{t("access.reason")}</Label>
          <Input id="settlement-reason" className="h-11" maxLength={500} disabled={pending} readOnly={retrying}
            value={reason} onChange={event => setReason(event.target.value)} />
        </div>
        <Label className="flex min-h-11 cursor-pointer items-start gap-3 leading-relaxed">
          <Checkbox checked={verified} onCheckedChange={value => setVerified(value === true)} disabled={pending} className="mt-0.5 size-5" />
          {t("access.attest")}
        </Label>
        <div className="space-y-2">
          <Label htmlFor="approval-pin">{t("access.ownerPassword")}</Label>
          <Input id="approval-pin" className="h-12" type="password" autoComplete="off" dir="ltr" disabled={pending}
            value={password} onChange={event => { setPassword(event.target.value); setError(""); }} />
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button size="lg" className="h-auto min-h-11 whitespace-normal" disabled={!ready || pending} onClick={submit}
        data-testid={payment ? "approve-verified" : "find-payment"}>
        {t(pending ? "common.loading" : payment ? "access.ownerConfirm" : "access.lookup")}
      </Button>
    </DialogContent>
  </Dialog>;
}
