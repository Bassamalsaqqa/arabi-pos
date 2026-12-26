import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { CashierPayment } from "@/types/ownerSettlement";
import { catalogName } from "@/utils/catalog";
import { formatQuantity, toWesternDigits } from "@/utils/numbers";

export function OwnerPaymentReview({ restricted }: { restricted: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const staff = useQuery({
    queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, enabled: restricted, staleTime: 0,
  });
  if (open) return <ReviewDialog close={() => setOpen(false)} />;
  if (!restricted || !staff.isSuccess || staff.data.some(member => member.role === "owner" || member.role === "manager")) return null;
  return <Button variant="outline" className="mb-4 h-auto min-h-11 whitespace-normal" onClick={() => setOpen(true)}>
    {t("access.ownerReview")}
  </Button>;
}

function ReviewDialog({ close }: { close: () => void }) {
  const { locale, t } = useI18n();
  const money = useMoney();
  const [reference, setReference] = useState("");
  const [payment, setPayment] = useState<CashierPayment>();
  const [reason, setReason] = useState("");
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
    try {
      if (!payment) {
        setPayment(await api.staffAccess.findCashierPayment(reference));
        return;
      }
      setPassword("");
      await api.staffAccess.confirmCashierPayment({ reference, reviewId: payment.reviewId, reason: reason.trim(), verified: true, password });
      toast.success(t("access.ownerApproved"));
      close();
    } catch (cause) {
      setError(t(cause instanceof ApiError && cause.status === 429 ? "login.attempts"
        : cause instanceof ApiError && cause.fields?.password ? "access.ownerWrong"
        : cause instanceof ApiError && cause.status === 422 ? "access.checkReference" : "drawer.reviewRetry"));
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
        <div className="space-y-1 break-words rounded-lg bg-muted p-3">
          <p><bdi>{payment.cashier}</bdi>{payment.register && <> · <bdi>{payment.register}</bdi></>} · <bdi dir="ltr">{reference}</bdi></p>
          <p>{t(payment.kind === "sale" ? "access.ownerSale" : "debts.recordPayment")}{payment.customer && <> · <bdi>{payment.customer}</bdi></>}</p>
          {!!payment.items.length && <div className="max-h-28 overflow-y-auto">
            {payment.items.map((item, index) => <p key={index}>
              <bdi>{catalogName(item, locale)}</bdi> × <bdi>{formatQuantity(item.quantity, item.unit, locale)}</bdi>
            </p>)}
          </div>}
          {payment.payments.map((part, index) => <div key={index}>
            <p className="font-bold">{t(`receipt.method.${part.method}`)} · <bdi>{money(part.amount)}</bdi></p>
            {!!part.changeAmount && <p>{t("access.returned")} <bdi>{money(part.tenderedAmount ?? 0)}</bdi> · {t("access.change")} <bdi>{money(part.changeAmount)}</bdi></p>}
            {part.terminalReference && <p><bdi>{part.terminalReference}</bdi></p>}
          </div>)}
        </div>
        <div className="space-y-2">
          <Label htmlFor="settlement-reason">{t("access.reason")}</Label>
          <Input id="settlement-reason" className="h-11" maxLength={500} disabled={pending}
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
