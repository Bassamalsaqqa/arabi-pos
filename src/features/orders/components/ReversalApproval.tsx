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
import { receiptCustomer } from "@/features/pos/utils/receipt";
import { refundBody } from "@/services/approvalOperation";
import type { CreateRefundInput, VoidOrderInput } from "@/services/api/orders";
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

export function ReversalApproval({ command, order, direct, onReserve, busy, error, invalidGrant, retry, onClose, onChanged, onSubmit, onCheckpoint }: {
  command: Reversal;
  order: Order;
  busy: boolean;
  error: string;
  invalidGrant: boolean;
  direct?: CardReturnClaim;
  onReserve: (token: string) => Promise<CardReturnClaim>;
  onClose: (reserved?: boolean) => void;
  onChanged: () => void;
  retry?: () => void;
  onCheckpoint: (proof: PayoutProof) => boolean;
  onSubmit: (token?: string, proof?: PayoutProof) => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const check = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: async (approved: ApprovalGrant) => {
      if (network.status === "offline") await network.retry();
      try {
        if (!await unchanged(command, order)) return null;
        return await onReserve(approved.token);
      } catch (cause) {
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
  const [reserved, setReserved] = useState(!!direct);
  const claim = direct ?? check.data;
  const destinations = claim ? returnDestinations(claim) : null;
  const proof = claim ? evidence(claim, terminals) : undefined;
  const updateTerminal = (index: number, value: TerminalState) => {
    if (!claim) return;
    const next = [...terminals];
    next[index] = value;
    if (value.terminalConfirmed && !onCheckpoint(evidence(claim, next))) return;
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
  const summary = [
    [title, order.receiptNumber, money(refund ? command.quote.amountCents / 100 : order.total)].join(" · "),
    customer && [t("orders.refundDialog.creditCustomer"), receiptCustomer(customer)].join(" · "),
    refund && command.quote.replacementReceiptNumber && [t("orders.replacementRecorded"), command.quote.replacementReceiptNumber].join(" · "),
    [refund && t(`orders.return.reason.${command.input.reasonCode}`), command.input.reason].filter(Boolean).join(" · "),
    ...payments.map(part => t(`receipt.method.${part.method}`) + " · " + money(part.amount)),
    proof?.terminalConfirmed && t("approval.verified"),
  ].filter(Boolean).join("\n");
  const operation = refund ? { path: "orders/refunds", body: refundBody(command.input) }
    : { path: "orders/" + command.input.orderId + "/void", body: { reason: command.input.reason, expectedRegisterId: command.input.expectedRegisterId } };
  const submit = (approval?: ApprovalGrant) => onSubmit(approval?.token, proof);
  const verify = (approved: ApprovalGrant) => check.mutate(approved, {
    onSuccess: result => {
      if (result) setReserved(true);
      if (result && proof?.terminalConfirmed && Date.parse(approved.expiresAt) > Date.now()) submit(approved);
    },
  });
  if (!direct && (!grant || renew)) return <ManagerApprovalDialog action={command.action} operation={operation} summary={summary}
    onClose={() => renew ? setRenew(false) : onClose()} onApproved={approved => {
      setGrant(approved);
      setRenew(false);
      setExpired(false);
      if (card) verify(approved);
      else submit(approved);
    }} />;
  const needsApproval = !direct && !retry && (expired || invalidGrant);
  const restockBlocked = check.error instanceof ApiError && !!check.error.fields?.restock;
  const changed = card && (restockBlocked || (check.isSuccess && !check.data));
  const ready = !card || (!!claim && !!destinations && !needsApproval);
  const close = () => changed ? onChanged() : onClose(reserved);
  return <Dialog open onOpenChange={open => { if (!open && !busy && !check.isPending) close(); }}>
    <DialogContent className="max-h-[94dvh] overflow-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="whitespace-pre-line break-words text-base font-semibold text-foreground">{summary}</DialogDescription>
      </DialogHeader>
      {card && check.isPending && <p role="status">{t("approval.checkingReceipt")}</p>}
      {(changed || check.isError) && <p role="alert" className="font-medium text-destructive">
        {t(restockBlocked ? reserved ? "cardReturn.elsewhere" : refund ? "orders.restockBlocked" : "orders.voidRestockBlocked"
          : changed ? "approval.changedReceipt" : "approval.cannotVerify")}
      </p>}
      {ready && claim && destinations && <div className="space-y-3">
        {claim.replayed && <p role="alert" className="text-sm font-medium text-destructive">{t("cardReturn.locked")}</p>}
        {destinations.map((part, index) => {
          const original = part.terminalReference || (!claim.cardDestinations && order.payments.find(p => p.method === "card")?.terminalReference);
          return <fieldset key={part.paymentId || "single"} className="min-w-0 space-y-1" disabled={busy || (!!error && !!terminals[index]?.terminalConfirmed)}>
            {claim.cardDestinations && <legend className="font-semibold">{t("cardReturn.number", { n: String(index + 1) })}</legend>}
            {original ? <p className="text-sm [overflow-wrap:anywhere]">{t("cardReturn.original")} · <bdi>{original}</bdi></p>
              : part.paymentId && <p className="text-sm">{t("cardReturn.payment")} · <bdi dir="ltr">#{part.paymentId.slice(-6).toUpperCase()}</bdi></p>}
            <TerminalConfirmation amount={money(part.amountCents / 100)} refund={refund} reversal={!refund} value={terminals[index] ?? unconfirmed}
              onChange={next => updateTerminal(index, next)} />
          </fieldset>;
        })}
        <p className="text-sm text-muted-foreground">{t("cardReturn.leave")}</p>
      </div>}
      {!changed && !check.isPending && (needsApproval || error) && <p role="alert" className="text-sm text-destructive">{needsApproval ? t("approval.expired") : error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={busy || check.isPending}>{t(changed ? "approval.viewReceipts" : "common.cancel")}</Button>
        {changed || check.isPending ? null : needsApproval ? <Button disabled={busy} onClick={() => setRenew(true)}>{t("approval.request")}</Button>
          : check.isError && grant ? <Button onClick={() => verify(grant)}>{t("common.retry")}</Button>
          : <Button disabled={!ready || busy || (card && !proof?.terminalConfirmed)} onClick={retry ?? (() => submit(grant))}>
            {t(busy ? "common.loading" : error ? "common.retry" : refund ? "orders.refundDialog.confirm" : "orders.void.confirm")}
          </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
