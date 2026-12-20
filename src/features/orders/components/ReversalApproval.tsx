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
import { cardAmount, receiptCustomer } from "@/features/pos/utils/receipt";
import { refundBody } from "@/services/approvalOperation";
import type { CreateRefundInput, VoidOrderInput } from "@/services/api/orders";
import type { ApprovalGrant, Order, RefundQuote } from "@/types";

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

export function ReversalApproval({ command, order, busy, error, invalidGrant, retry, onClose, onChanged, onSubmit, onCheckpoint }: {
  command: Reversal;
  order: Order;
  busy: boolean;
  error: string;
  invalidGrant: boolean;
  onClose: () => void;
  onChanged: () => void;
  retry?: () => void;
  onCheckpoint: (proof: TerminalState) => boolean;
  onSubmit: (token: string, proof?: Partial<TerminalState>) => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const check = useMutation({
    networkMode: "always", gcTime: 0,
    mutationFn: async () => {
      if (network.status === "offline") await network.retry();
      try {
        return await unchanged(command, order);
      } catch (cause) {
        if (cause instanceof ApiError && [403, 404, 409, 422].includes(cause.status)) return false;
        throw cause;
      }
    },
  });
  const [grant, setGrant] = useState<ApprovalGrant>();
  const [renew, setRenew] = useState(false);
  const [expired, setExpired] = useState(false);
  const [terminal, setTerminal] = useState(unconfirmed);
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
    terminal.terminalConfirmed && t("approval.verified"),
  ].filter(Boolean).join("\n");
  const operation = refund ? { path: "orders/refunds", body: refundBody(command.input) }
    : { path: "orders/" + command.input.orderId + "/void", body: { reason: command.input.reason, expectedRegisterId: command.input.expectedRegisterId } };
  const submit = (approval: ApprovalGrant) => onSubmit(approval.token, card ? {
    terminalConfirmed: true, terminalReference: terminal.terminalReference.trim() || undefined,
  } : undefined);
  const verify = (approved: ApprovalGrant) => check.mutate(undefined, {
    onSuccess: matches => {
      if (matches && terminal.terminalConfirmed && Date.parse(approved.expiresAt) > Date.now()) submit(approved);
    },
  });
  if (!grant || renew) return <ManagerApprovalDialog action={command.action} operation={operation} summary={summary}
    onClose={() => renew ? setRenew(false) : onClose()} onApproved={approved => {
      setGrant(approved);
      setRenew(false);
      setExpired(false);
      if (card) verify(approved);
      else submit(approved);
    }} />;
  const needsApproval = !retry && (expired || invalidGrant);
  const changed = card && check.isSuccess && !check.data;
  const ready = !card || (check.isSuccess && check.data && !needsApproval);
  const close = changed ? onChanged : onClose;
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[94dvh] overflow-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="whitespace-pre-line break-words text-base font-semibold text-foreground">{summary}</DialogDescription>
      </DialogHeader>
      {card && check.isPending && <p role="status">{t("approval.checkingReceipt")}</p>}
      {(changed || check.isError) && <p role="alert" className="font-medium text-destructive">
        {t(changed ? "approval.changedReceipt" : "approval.cannotVerify")}
      </p>}
      {card && ready && <fieldset disabled={busy || (!!error && terminal.terminalConfirmed)}>
        <TerminalConfirmation amount={money(cardAmount(payments))} refund={refund} reversal={!refund} value={terminal} onChange={proof => {
          if (!proof.terminalConfirmed || onCheckpoint(proof)) setTerminal(proof);
        }} />
      </fieldset>}
      {!changed && !check.isPending && (needsApproval || error) && <p role="alert" className="text-sm text-destructive">{needsApproval ? t("approval.expired") : error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={busy}>{t(changed ? "approval.viewReceipts" : "common.cancel")}</Button>
        {changed || check.isPending ? null : needsApproval ? <Button disabled={busy} onClick={() => setRenew(true)}>{t("approval.request")}</Button>
          : check.isError ? <Button onClick={() => verify(grant)}>{t("common.retry")}</Button>
          : <Button disabled={!ready || busy || (card && !terminal.terminalConfirmed)} onClick={retry ?? (() => submit(grant))}>
            {t(busy ? "common.loading" : error ? "common.retry" : refund ? "orders.refundDialog.confirm" : "orders.void.confirm")}
          </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
