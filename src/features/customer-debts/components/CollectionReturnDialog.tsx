import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useCurrency } from "@/app/StoreProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLedger } from "@/hooks/useLedger";
import { usePendingReturns } from "@/hooks/usePendingReturns";
import { useTenderWriter } from "@/hooks/useTenderRecord";
import { formatMoney, useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { TenderDraft } from "@/services/savedTender";
import type { CollectionReversalInput, Customer, CustomerDebt } from "@/types";
import { createClientId } from "@/utils/runtime";
import type { PaymentEvents } from "./CustomerPaymentDialog";

export function CollectionReturnDialog({ customer, original, onClose, onRecorded }: PaymentEvents & {
  customer: Customer;
  original: CustomerDebt;
}) {
  const { t, locale } = useI18n();
  const currency = useCurrency();
  const { register } = useAuth();
  const { refresh, explain } = useLedger();
  const offline = useNetworkStatus().status === "offline";
  const tender = useTenderWriter(customer.id);
  const [key] = useState(() => tender.key ?? createClientId());
  const [expectedRegisterId] = useState(register?.id ?? null);
  const sameDevice = (!tender.key || key === tender.key) && expectedRegisterId === (register?.id ?? null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [record, setRecord] = useState<TenderDraft & { body: CollectionReversalInput }>();
  const reserve = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: () => api.customerDebts.reserveReturn(customer.id, original.id, { reason: reason.trim(), expectedRegisterId }, key),
    onSettled: () => { void refresh(); },
  });
  const claim = reserve.data;
  const blocked = reserve.error instanceof ApiError ? !!reserve.error.fields?.returnClaim || !!reserve.error.fields?.movement
    : reserve.error?.message === "return/pending";
  const pending = usePendingReturns(!!claim && !offline && sameDevice, claim?.id);
  const ready = !!claim && !offline && sameDevice && tender.ready && pending.isSuccess && !pending.isFetching &&
    pending.data.some(c => c.id === claim.id && c.customerId === customer.id && c.movementId === original.id &&
      c.amount === original.amount && c.method === original.method);
  const money = (amount: number) => formatMoney(amount, claim?.currency ?? original.currency ?? currency, locale);
  const post = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: () => {
      if (!ready || !record) throw new Error("return/pending");
      return api.customerDebts.reverse(customer.id, original.id, record.body, tender.submit(record) ?? key);
    },
    onError: () => { void refresh(); },
    onSuccess: movement => { tender.finish(); void refresh(); onRecorded(movement); },
  });
  const confirm = () => {
    if (!claim || !ready || record) return;
    const terminal = claim.method === "card" ? { terminalConfirmed: true, terminalReference: reference.trim() || undefined } : {};
    const draft = {
      kind: "reversal" as const, subjectId: customer.id, number: claim.number, cashSessionId: claim.cashSessionId ?? null,
      path: "customers/" + customer.id + "/payments/" + original.id + "/reverse",
      body: { reason: claim.reason, expectedRegisterId, claimId: claim.id, fundsReturned: true as const, ...terminal },
      parts: [{ method: claim.method, amount: claim.amount, ...terminal }],
    };
    if (tender.checkpoint(draft)) setRecord(draft);
  };

  const busy = reserve.isPending || post.isPending;
  const unavailable = !sameDevice || tender.ready === false;
  const error = offline ? t("network.offline") : unavailable ? t("tender.reconcile")
    : post.error ? explain(post.error) : reserve.error ? explain(reserve.error)
    : claim && !pending.isFetching && pending.isSuccess && !ready ? t("collection.reviewed") : undefined;
  return <Dialog open onOpenChange={next => !next && !busy && onClose()}>
    <DialogContent className="max-h-[94dvh] max-w-md overflow-y-auto [overflow-wrap:anywhere]">
      <DialogHeader className="pe-6">
        <DialogTitle>{t("ledger.reversal")}</DialogTitle>
        <DialogDescription><bdi>{customer.name}</bdi> · <bdi>{original.referenceNumber}</bdi></DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
        {original.method && t(`expenses.method.${original.method}`)}
        <bdi className="num text-2xl font-bold">{money(original.amount)}</bdi>
      </div>
      {!claim ? <>
        <label className="space-y-1 text-sm font-medium">
          {t("ledger.reason")}
          <Textarea autoFocus required rows={2} maxLength={500} disabled={busy || blocked} value={reason} onChange={e => setReason(e.target.value)} />
        </label>
        {!error && <p className="text-sm text-muted-foreground">{t("collection.before")}</p>}
      </> : <>
        <p className="text-sm">{claim.reason}</p>
        {pending.isError && <QueryState query={pending} />}
        {!error && !pending.isError && <>
          <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-3">
            {t("collection.balance")}<bdi className="num font-bold">{money((Math.round(claim.balanceBefore * 100) + Math.round(claim.amount * 100)) / 100)}</bdi>
          </div>
          <p className="text-sm" role="status">{t(record ? "collection.noRepeat" : ready ? "collection.once" : "tender.check")}</p>
          {claim.method === "card" && <label className="space-y-1 text-sm font-medium">
            {t("ledger.referenceTerminal")} ({t("common.optional")})
            <Input maxLength={100} value={reference} disabled={!ready || !!record} onChange={e => setReference(e.target.value)} />
          </label>}
          <label className="flex min-h-11 items-center gap-3 font-medium">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" disabled={!ready || !!record} checked={!!record} onChange={confirm} />
            <span>{t("ledger.returnFunds")} · <bdi>{money(claim.amount)}</bdi> · {t(`expenses.method.${claim.method}`)}</span>
          </label>
        </>}
      </>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter className="gap-2">
        {(claim || error) ? <Button variant={blocked || post.isError ? "default" : "outline"} asChild aria-disabled={busy}>
          <Link to="/cash-sessions" onClick={e => { if (busy) e.preventDefault(); }}>{t("tender.link")}</Link>
        </Button> : <Button variant="outline" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>}
        {!blocked && !post.isError && (claim ? <Button size="lg" disabled={!ready || !record || busy} onClick={() => post.mutate()}>
          {t(post.isPending ? "common.loading" : "ledger.reversal")}
        </Button> : <Button size="lg" disabled={offline || !sameDevice || !tender.ready || !reason.trim() || busy} onClick={() => reserve.mutate()}>
          {t(reserve.isPending ? "common.loading" : "collection.prepare")}
        </Button>)}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
