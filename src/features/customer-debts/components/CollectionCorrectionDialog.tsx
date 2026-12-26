import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useCurrency } from "@/app/StoreProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useLedger } from "@/hooks/useLedger";
import { useTenderWriter } from "@/hooks/useTenderRecord";
import { formatMoney, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { Customer, CustomerDebt } from "@/types";
import { createClientId } from "@/utils/runtime";
import type { PaymentEvents } from "./CustomerPaymentDialog";

export function CollectionCorrectionDialog({ customer, original, onClose, onRecorded }: PaymentEvents & {
  customer: Customer;
  original: CustomerDebt;
}) {
  const { t, locale } = useI18n();
  const currency = useCurrency();
  const { register, user } = useAuth();
  const { refresh, explain } = useLedger();
  const offline = useNetworkStatus().status === "offline";
  // Respect the local customer lock without ever creating a saved payout.
  const { ready } = useTenderWriter(customer.id);
  const [command] = useState(() => ({ key: createClientId(), actor: user?.id, register: register?.id ?? null }));
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  const sameDevice = command.actor === user?.id && command.register === (register?.id ?? null);
  const money = (amount: number) => formatMoney(amount, original.currency ?? currency, locale);
  const after = (Math.round(customer.totalDebt * 100) + Math.round(original.amount * 100)) / 100;
  const valid = ready && sameDevice && !offline && verified && !!reason.trim();
  const post = useMutation({
    networkMode: "always", retry: false, gcTime: 0,
    mutationFn: () => {
      if (!valid) throw new Error("collection/ineligible");
      return api.customerDebts.correct(customer.id, original.id, {
        reason: reason.trim(), confirmedUnreceived: true, expectedRegisterId: command.register,
      }, command.key);
    },
    onSuccess: movement => onRecorded(movement),
    onSettled: () => { void refresh(); },
  });
  const blocked = post.error instanceof ApiError ? post.error.status >= 400 && post.error.status < 500
    : ["collection/ineligible", "return/pending", "card-return/pending", "Access denied"].includes(post.error?.message ?? "");
  const error = offline ? t("network.offline") : !sameDevice || ready === false ? t("tender.reconcile")
    : post.error ? explain(post.error) : undefined;
  // An interrupted response may already have posted. Only resubmit the same command.
  const locked = post.isPending || post.isError;
  return <Dialog open onOpenChange={open => !open && !post.isPending && onClose()}>
    <DialogContent className="max-h-[94dvh] max-w-md overflow-y-auto [overflow-wrap:anywhere]">
      <DialogHeader className="pe-6">
        <DialogTitle>{t("collection.correct")}</DialogTitle>
        <DialogDescription><bdi>{customer.name}</bdi> · <bdi>{original.referenceNumber}</bdi></DialogDescription>
      </DialogHeader>
      <div className="grid gap-2 rounded-lg bg-muted p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          {original.method && t(`expenses.method.${original.method}`)}
          <bdi className="num text-xl font-bold">{money(original.amount)}</bdi>
        </div>
        <div className="flex flex-wrap justify-between gap-2 border-t pt-2">
          {t("collection.debtAfter")}<bdi className="num font-bold">{money(after)}</bdi>
        </div>
      </div>
      <p className="text-sm font-medium">{t("collection.restoreDebt")}</p>
      <label className="grid gap-1 text-sm font-medium">
        {t("bills.correctionReason")}
        <Textarea autoFocus required rows={2} maxLength={500} disabled={locked} value={reason} onChange={e => setReason(e.target.value)} />
      </label>
      <label className="flex min-h-11 items-center gap-3 font-medium">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" disabled={locked} checked={verified}
          onChange={e => setVerified(e.target.checked)} />
        {t("collection.checkUnreceived")}
      </label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter className="gap-2">
        <Button variant="outline" disabled={post.isPending} onClick={onClose}>{t(post.isError ? "common.close" : "common.cancel")}</Button>
        <Button disabled={!valid || post.isPending || blocked} onClick={() => post.mutate()}>
          {t(post.isPending ? "common.loading" : "bills.saveCorrection")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
