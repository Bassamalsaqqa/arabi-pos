import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { QueryState } from "@/components/QueryState";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { TerminalConfirmation } from "@/features/pos/components/TerminalConfirmation";
import { unconfirmed } from "@/features/pos/types";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { CreateRefundInput, VoidOrderInput } from "@/services/api/orders";
import { ApiError } from "@/services/http";
import type { Order } from "@/types";
import type { ReceiptAction } from "./ReceiptList";

type Command = { action: "pos.refund"; input: CreateRefundInput; amount: number } | { action: "pos.void"; input: VoidOrderInput };

export function ReceiptActions({ selection, sessionId, onClose }: {
  selection: ReceiptAction;
  sessionId?: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { abilities, user } = useAuth();
  const money = useMoney();
  const client = useQueryClient();
  const ledger = useLedger();
  const [refund, setRefund] = useState<Order>();
  const [approval, setApproval] = useState<Command>();
  const [reason, setReason] = useState("");
  const [terminal, setTerminal] = useState(unconfirmed);
  const [error, setError] = useState("");
  const receipt = useQuery({ queryKey: ["receipt", selection.id], queryFn: () => api.orders.getById(selection.id), staleTime: 0 });
  const order = receipt.data;
  const original = useQuery({
    queryKey: ["receipt", order?.refundOfOrderId],
    queryFn: () => api.orders.getById(order!.refundOfOrderId!),
    enabled: !!order?.refundOfOrderId && !order.originalReceiptNumber,
  });
  const submit = useMutation({
    mutationFn: (command: Command & { approvalToken?: string }) => command.action === "pos.refund"
      ? api.orders.refund({ ...command.input, approvalToken: command.approvalToken })
      : api.orders.voidCompleted({ ...command.input, approvalToken: command.approvalToken }),
    onSuccess: (document, command) => {
      void ledger.refresh();
      for (const key of ["products", "receipt", "inventory"]) void client.invalidateQueries({ queryKey: [key], refetchType: "none" });
      if (command.action === "pos.void") {
        toast.success(t("orders.void.success"));
        onClose();
      } else {
        toast.success(t("orders.refundDialog.successful"));
        setRefund(document);
      }
    },
    onError: (cause, command) => {
      if (cause instanceof ApiError && cause.status === 422 && command.action === "pos.refund" && !cause.fields?.approval) {
        setError(t("orders.returnChange"));
        void client.invalidateQueries({ queryKey: ["orders"] });
      } else setError(ledger.explain(cause));
    },
  });
  const request = (command: Command) => {
    if (submit.isPending) return;
    setError("");
    if (abilities.includes("*") || abilities.includes(command.action)) submit.mutate(command);
    else setApproval(command);
  };
  const close = () => { if (!submit.isPending) onClose(); };
  if (receipt.isError || !order || receipt.isFetching) {
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent><DialogHeader><DialogTitle>{t("history.detail")}</DialogTitle></DialogHeader>
        <QueryState query={{ isError: receipt.isError || receipt.data === null, refetch: receipt.refetch }} />
      </DialogContent>
    </Dialog>;
  }
  if (refund || selection.kind === "copy") {
    return <ReceiptDialog key={(refund ?? order).id} order={refund ?? order} isReprint={!refund} onClose={close}
      originalReceiptNumber={refund ? order.receiptNumber : order.originalReceiptNumber ?? original.data?.receiptNumber} />;
  }
  const card = order.payments.some(p => p.method === "card");
  return <>
    {selection.kind === "refund"
      ? <RefundDialog open order={order} sessionId={sessionId} cashierId={user?.id} onClose={close}
        onSubmit={(input, amount) => request({ action: "pos.refund", input, amount })} submitting={submit.isPending} failure={error} />
      : <Dialog open onOpenChange={open => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("orders.void.title")} · <bdi>{order.receiptNumber}</bdi></DialogTitle>
            <DialogDescription>{t("history.voidConfirm")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2 font-bold">
            {t("history.amount")} <bdi className="num text-xl">{money(order.total)}</bdi>
          </div>
          <label className="space-y-2 text-sm font-medium">
            <span>{t("orders.void.reason")}</span>
            <Textarea rows={2} value={reason} maxLength={500} disabled={submit.isPending} onChange={event => setReason(event.target.value)} />
          </label>
          {card && <TerminalConfirmation value={terminal} onChange={setTerminal} reversal />}
          {!!error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={submit.isPending}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={!reason.trim() || submit.isPending || (card && !terminal.terminalConfirmed)}
              onClick={() => request({ action: "pos.void", input: { orderId: order.id, reason: reason.trim(),
                ...(card ? terminal : {}) } })}>{t("orders.void.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    {approval && <ManagerApprovalDialog action={approval.action}
      summary={approval.action === "pos.refund" ? [t("orders.return.mode.refund"), order.receiptNumber, money(approval.amount)].join(" · ") :
        [t("orders.void"), order.receiptNumber, money(order.total), approval.input.reason].join(" · ")} onClose={() => setApproval(undefined)}
      onApproved={grant => {
        if (approval.action === grant.action) submit.mutate({ ...approval, approvalToken: grant.token });
        setApproval(undefined);
      }} />}
  </>;
}
