import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { TerminalConfirmation } from "@/features/pos/components/TerminalConfirmation";
import { unconfirmed, type TerminalState } from "@/features/pos/types";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { refundBody } from "@/services/approvalOperation";
import type { CreateRefundInput, VoidOrderInput } from "@/services/api/orders";
import type { ApprovalGrant, Order, RefundQuote } from "@/types";

export type Reversal = { action: "pos.refund"; input: CreateRefundInput; quote: RefundQuote }
  | { action: "pos.void"; input: VoidOrderInput };

export function ReversalApproval({ command, order, busy, error, invalidGrant, retry, onClose, onSubmit }: {
  command: Reversal;
  order: Order;
  busy: boolean;
  error: string;
  invalidGrant: boolean;
  onClose: () => void;
  retry?: () => void;
  onSubmit: (token: string, proof?: Partial<TerminalState>) => void;
}) {
  const { t } = useI18n();
  const money = useMoney();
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
  const summary = [
    [title, order.receiptNumber, money(refund ? command.quote.amountCents / 100 : order.total)].join(" · "),
    [refund && t(`orders.return.reason.${command.input.reasonCode}`), command.input.reason].filter(Boolean).join(" · "),
    ...payments.map(part => t(`receipt.method.${part.method}`) + " · " + money(part.amount)),
    terminal.terminalConfirmed && t("approval.verified"),
  ].filter(Boolean).join("\n");
  const operation = refund ? { path: "orders/refunds", body: refundBody(command.input) }
    : { path: "orders/" + command.input.orderId + "/void", body: { reason: command.input.reason } };
  const submit = (approval: ApprovalGrant) => onSubmit(approval.token, card ? {
    terminalConfirmed: true, terminalReference: terminal.terminalReference.trim() || undefined,
  } : undefined);
  if (!grant || renew) return <ManagerApprovalDialog action={command.action} operation={operation} summary={summary}
    onClose={() => renew ? setRenew(false) : onClose()} onApproved={approved => {
      setGrant(approved);
      setRenew(false);
      setExpired(false);
      if (!card || terminal.terminalConfirmed) submit(approved);
    }} />;
  const needsApproval = !retry && (expired || invalidGrant);
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-h-[94dvh] overflow-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="whitespace-pre-line break-words text-base font-semibold text-foreground">{summary}</DialogDescription>
      </DialogHeader>
      {card && <fieldset disabled={busy || (!!error && terminal.terminalConfirmed)}>
        <TerminalConfirmation refund={refund} reversal={!refund} value={terminal} onChange={setTerminal} />
      </fieldset>}
      {(needsApproval || error) && <p role="alert" className="text-sm text-destructive">{needsApproval ? t("approval.expired") : error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
        {needsApproval ? <Button disabled={busy} onClick={() => setRenew(true)}>{t("approval.request")}</Button>
          : <Button disabled={busy || (card && !terminal.terminalConfirmed)} onClick={retry ?? (() => submit(grant))}>
            {t(busy ? "common.loading" : error ? "common.retry" : refund ? "orders.refundDialog.confirm" : "orders.void.confirm")}
          </Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
