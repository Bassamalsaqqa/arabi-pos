import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { TerminalConfirmation } from "@/features/pos/components/TerminalConfirmation";
import { unconfirmed, type TerminalState } from "@/features/pos/types";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { measuredRefundReview, receiptCustomer } from "@/features/pos/utils/receipt";
import { refundBody } from "@/services/approvalOperation";
import type { CreateRefundInput, VoidOrderInput } from "@/services/api/orders";
import { alternateSources, refundDestination } from "../refundPresentation";
import { useCardReturnGuard } from "../useCardReturnGuard";
import { returnDestinations } from "@/utils/cardReturns";
import type { CardReturnClaim, TerminalReturn } from "@/types/cardReturns";
import type { ApprovalGrant, Order, RefundQuote } from "@/types";

export type PayoutProof = Partial<TerminalState> & { terminalReturns?: TerminalReturn[] };

function evidence(claim: CardReturnClaim, states: TerminalState[]): PayoutProof {
  const parts = returnDestinations(claim) ?? [];
  const terminalConfirmed = parts.length > 0 && parts.every((_, index) => states[index]?.terminalConfirmed);
  if (!claim.cardDestinations) return { terminalConfirmed, terminalReference: states[0]?.terminalReference.trim() || undefined };
  return {
    terminalConfirmed,
    terminalReturns: parts.flatMap(({ paymentId, amountCents }, index) => states[index]?.terminalConfirmed
      ? [{ paymentId, amountCents, terminalConfirmed: true as const, terminalReference: states[index].terminalReference.trim() || undefined }]
      : []),
  };
}

export type Reversal = { action: "pos.refund"; input: CreateRefundInput; quote: RefundQuote }
  | { action: "pos.void"; input: VoidOrderInput };

async function unchanged(command: Reversal, order: Order) {
  if (command.action === "pos.refund") {
    const current = await api.orders.quoteRefund(command.input);
    return current.quoteId === command.quote.quoteId && current.amountCents === command.quote.amountCents
      && current.payments.length === command.quote.payments.length
      && current.payments.every((payment, i) => payment.method === command.quote.payments[i].method
        && payment.amountCents === command.quote.payments[i].amountCents);
  }
  const [current, drawer] = await Promise.all([api.orders.getById(order.id, true), api.cashSessions.current()]);
  return !!current && !!drawer && current.id === order.id && current.storeId === order.storeId && current.status === "completed"
    && current.cashSessionId === order.cashSessionId && drawer.id === order.cashSessionId && current.total === order.total
    && current.payments.length === order.payments.length && current.payments.every((part, i) =>
      part.method === order.payments[i].method && part.amount === order.payments[i].amount);
}

export function ReversalApproval({ command, order, direct, onReserve, currentSession, reservationKey, released, busy, error, invalidGrant, retry, onClose, onChanged, onSubmit, onCheckpoint }: {
  command: Reversal;
  order: Order;
  busy: boolean;
  error: string;
  invalidGrant?: string;
  currentSession: () => boolean;
  reservationKey: string;
  released: boolean;
  direct?: CardReturnClaim;
  onReserve: (token: string) => Promise<CardReturnClaim>;
  onClose: (reserved?: boolean) => void;
  onChanged: () => void;
  retry?: () => void;
  onCheckpoint: (proof: PayoutProof) => boolean;
  onSubmit: (token?: string, proof?: PayoutProof) => void;
}) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const check = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: async (approved: ApprovalGrant) => {
      try {
        if (network.status === "offline") await network.retry();
        if (!currentSession()) return null;
        const valid = await unchanged(command, order);
        if (!currentSession() || !valid) return null;
        return await onReserve(approved.token);
      } catch (cause) {
        if (!currentSession()) return null;
        if (cause instanceof ApiError && cause.fields?.restock) throw cause;
        if (cause instanceof ApiError && [403, 404, 409, 422].includes(cause.status)) return null;
        throw cause;
      }
    },
  });
  const [grant, setGrant] = useState<ApprovalGrant>();
  const [renew, setRenew] = useState(false);
  const [expired, setExpired] = useState(false);
  const [terminals, setTerminals] = useState<TerminalState[]>([]);
  const [checkpointFailed, setCheckpointFailed] = useState(false);
  const claim = direct ?? check.data;
  const expiredGrant = !!grant && (expired || grant.token === invalidGrant);
  const guard = useCardReturnGuard(claim, command, reservationKey, grant?.token,
    released || checkpointFailed || busy || renew || expiredGrant, currentSession);
  const destinations = claim ? returnDestinations(claim) : null;
  const proof = claim ? evidence(claim, terminals) : undefined;
  const updateTerminal = (index: number, value: TerminalState) => {
    if (!claim || guard.review || terminals[index]?.terminalConfirmed || !guard.canProceed()) return;
    const next = [...terminals];
    next[index] = value;
    if (value.terminalConfirmed && !onCheckpoint(evidence(claim, next))) setCheckpointFailed(true);
    setTerminals(next);
  };
  useEffect(() => {
    if (!grant) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [grant]);

  const refund = command.action === "pos.refund";
  const payments = refund ? command.quote.payments.map(p => ({ method: p.method, amount: p.amountCents / 100 })) : order.payments;
  const card = payments.some(p => p.method === "card");
  const title = refund ? t(`orders.return.mode.${command.input.mode}`) : t("orders.void");
  const customer = refund ? command.quote.customerLabel : order.customerLabel;
  const measured = refund ? measuredRefundReview(order, command.quote, locale, t("products.unit.box")) : [];
  const amountText = (amount: number) => "\u2066" + money(amount) + "\u2069";
  const summary = [
    [title, order.receiptNumber, amountText(refund ? command.quote.amountCents / 100 : order.total)].join(" · "),
    ...measured.map(line => [line.name, line.quantity, amountText(line.amount)].join(" · ")),
    customer && [t("orders.refundDialog.creditCustomer"), receiptCustomer(customer)].join(" · "),
    refund && command.quote.replacementReceiptNumber && [t("orders.replacementRecorded"), command.quote.replacementReceiptNumber].join(" · "),
    [refund && t(`orders.return.reason.${command.input.reasonCode}`), command.input.reason].filter(Boolean).join(" · "),
    ...(refund ? alternateSources(command.quote).map(source => [
      t("orders.originalTender"), t(`receipt.method.${source.method}`), amountText(source.amount),
    ].join(" · ")) : []),
    ...payments.map(part => [
      refund ? refundDestination[locale][part.method] : t(`receipt.method.${part.method}`), amountText(part.amount),
    ].join(" · ")),
    proof?.terminalConfirmed && t("approval.verified"),
  ].filter(Boolean).join("\n");
  const operation = refund ? { path: "orders/refunds", body: refundBody(command.input) }
    : { path: "orders/" + command.input.orderId + "/void", body: { reason: command.input.reason, expectedRegisterId: command.input.expectedRegisterId } };
  const submit = (approval?: ApprovalGrant) => onSubmit(approval?.token, proof);
  const verify = (approved: ApprovalGrant) => check.mutate(approved);
  if (!direct && (!grant || renew)) return <ManagerApprovalDialog action={command.action} operation={operation} summary={summary}
    onClose={() => renew ? setRenew(false) : onClose()} onApproved={approved => {
      if (!currentSession()) return;
      setGrant(approved);
      setRenew(false);
      setExpired(false);
      if (!card) submit(approved);
      else if (!claim) verify(approved); // Renewal verifies the same reservation. Never reserve or post again automatically.
    }} />;
  const restockBlocked = check.error instanceof ApiError && !!check.error.fields?.restock;
  const changed = card && (restockBlocked || (check.isSuccess && !claim) || (!!claim && (released || guard.status === "changed")));
  const needsApproval = !direct && (card || !retry) && (expiredGrant || (!!claim && guard.status === "approval"));
  const checking = check.isPending || (!!claim && guard.status === "checking");
  const failed = check.isError || (!!claim && guard.status === "failed");
  const verified = !!claim && !!destinations && !changed && !needsApproval && (guard.status === "ready" || guard.review);
  const terminal = verified && !guard.review;
  const recordOnly = verified && guard.review && proof?.terminalConfirmed;
  const started = terminals.some(part => part?.terminalConfirmed || part?.terminalReference);
  const close = () => changed ? onChanged() : onClose(!!claim);
  const save = () => {
    if (!currentSession()) return;
    if (card && (!proof?.terminalConfirmed || !guard.canProceed())) return;
    if (retry && !card) retry();
    else submit(grant);
  };
  const summaryVisible = !card || terminal;
  return <Dialog open onOpenChange={open => { if (!open && !busy && !check.isPending) close(); }}>
    <DialogContent className="overflow-auto [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="whitespace-pre-line break-words rounded-xl bg-muted p-3 text-base font-semibold text-foreground">
          {summaryVisible ? summary : <bdi dir="ltr">{order.receiptNumber}</bdi>}
        </DialogDescription>
      </DialogHeader>
      {busy && <p role="status">{t("common.loading")}</p>}
      {card && checking && !changed && <p role="status">{t("approval.checkingReceipt")}</p>}
      {(changed || failed || checkpointFailed) && <p role="alert" className="rounded-xl bg-[hsl(var(--arabi-rose))] p-3 font-medium text-[hsl(var(--arabi-red))]">
        {t(restockBlocked ? (refund ? "orders.restockBlocked" : "orders.voidRestockBlocked")
          : changed ? "cardReturn.stopped" : checkpointFailed ? "tender.cannotSave" : "approval.cannotVerify")}
      </p>}
      {claim && !terminal && <>
        {proof?.terminalConfirmed && <p className="font-semibold">{t("approval.verified")}</p>}
        {terminals.map((part, index) => (part?.terminalReference || part?.terminalConfirmed) && <p key={index} className="text-sm [overflow-wrap:anywhere]">
          {t("cardReturn.number", { n: index + 1 })} · {t(part.terminalConfirmed ? "cardReturn.confirmed" : "cardReturn.uncertain")}
          {part.terminalReference && <> · <bdi dir="ltr">{part.terminalReference}</bdi></>}
        </p>)}
        {checking && !proof?.terminalConfirmed && <p className="text-sm">{t("cardReturn.locked")}</p>}
        {!changed && !busy && !checking && !recordOnly && <p className="text-sm">{t("cardReturn.hint")}</p>}
      </>}
      {terminal && claim && destinations && <div className="space-y-3">
        {destinations.map((part, index) => {
          const original = part.terminalReference || (!claim.cardDestinations && order.payments.find(p => p.method === "card")?.terminalReference);
          return <fieldset key={part.paymentId || "single"} className="min-w-0 space-y-1" disabled={busy || terminals[index]?.terminalConfirmed}>
            {claim.cardDestinations && <legend className="font-semibold">{t("cardReturn.number", { n: String(index + 1) })}</legend>}
            {original ? <p className="text-sm [overflow-wrap:anywhere]">{t("cardReturn.original")} · <bdi dir="ltr">{original}</bdi></p>
              : part.paymentId && <p className="text-sm">{t("cardReturn.payment")} · <bdi dir="ltr">#{part.paymentId.slice(-6).toUpperCase()}</bdi></p>}
            <TerminalConfirmation amount={money(part.amountCents / 100)} refund={refund} reversal={!refund} value={terminals[index] ?? unconfirmed}
              onChange={next => updateTerminal(index, next)} />
          </fieldset>;
        })}
        <p className="text-sm text-muted-foreground">{t("cardReturn.leave")}</p>
      </div>}
      {!changed && !checking && !failed && (needsApproval || error) && <p role="alert" className="text-sm text-destructive">{needsApproval ? t("approval.expired") : error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={busy || check.isPending}>{t(changed ? "approval.viewReceipts" : "common.cancel")}</Button>
        {changed || checking || checkpointFailed || busy ? null : needsApproval
          ? <Button onClick={() => { if (currentSession()) setRenew(true); }}>{t("approval.request")}</Button>
          : failed ? <Button onClick={async () => {
            if (!currentSession()) return;
            if (claim) {
              if (network.status === "offline") await network.retry();
              else guard.retry();
            } else if (grant) verify(grant);
          }}>{t("common.retry")}</Button>
          : verified && guard.review && !started
            ? <Button className="h-auto min-h-11 whitespace-normal" onClick={guard.resumeUnpaid}>{t("cardReturn.resumeUnpaid")}</Button>
            : !card || terminal || recordOnly ? <Button variant="destructive" disabled={card && !proof?.terminalConfirmed} onClick={save}>
              {t(recordOnly ? (refund ? "cardReturn.refund" : "cardReturn.void") : error ? "common.retry" : refund ? "orders.refundDialog.confirm" : "orders.void.confirm")}
            </Button> : null}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
