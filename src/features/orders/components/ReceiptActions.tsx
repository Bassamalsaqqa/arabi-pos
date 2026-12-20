import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { runtimeConfig } from "@/config/env";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { QueryState } from "@/components/QueryState";
import { ReversalApproval, type Reversal } from "./ReversalApproval";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { TerminalConfirmation } from "@/features/pos/components/TerminalConfirmation";
import { unconfirmed, type TerminalState } from "@/features/pos/types";
import { useLedger } from "@/hooks/useLedger";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { useTenderWriter } from "@/hooks/useTenderRecord";
import { refundBody } from "@/services/approvalOperation";
import type { TenderDraft } from "@/services/savedTender";
import { ApiError } from "@/services/http";
import type { Order } from "@/types";
import { cardAmount, receiptCustomer } from "@/features/pos/utils/receipt";
import type { ReceiptAction } from "./ReceiptList";

type Post = Reversal & { approvalToken?: string; proof?: Partial<TerminalState> };

function reversalRecord(order: Order, command: Post): TenderDraft | undefined {
  const proof = command.proof ?? command.input;
  const terminal = proof.terminalConfirmed
    ? { terminalConfirmed: true, terminalReference: proof.terminalReference?.trim() || undefined } : {};
  const refund = command.action === "pos.refund";
  const parts = refund ? command.quote.payments.map(p => ({ method: p.method, amount: p.amountCents / 100 })) : order.payments;
  if (!parts.length) return;
  return {
    kind: refund ? "refund" : "void", subjectId: order.id, cashSessionId: refund ? command.input.cashSessionId : order.cashSessionId ?? null,
    number: order.receiptNumber,
    path: refund ? "orders/refunds" : "orders/" + order.id + "/void",
    body: refund ? refundBody({ ...command.input, ...terminal })
      : { reason: command.input.reason, ...terminal, expectedRegisterId: command.input.expectedRegisterId },
    parts: parts.map(({ method, amount }) => ({ method, amount, ...(method === "card" ? terminal : {}) })),
  };
}

export function ReceiptActions({ selection, sessionId, onClose }: {
  selection: ReceiptAction;
  sessionId?: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { abilities, user, register } = useAuth();
  const expectedRegisterId = register?.id ?? null;
  const money = useMoney();
  const client = useQueryClient();
  const ledger = useLedger();
  const network = useNetworkStatus();
  const [unconfirmedPost, setUnconfirmedPost] = useState<Post>();
  const [refund, setRefund] = useState<Order>();
  const [approval, setApproval] = useState<Reversal>();
  const managerRequired = !abilities.includes("*") && !abilities.includes(selection.kind === "void" ? "pos.void" : "pos.refund");
  const [reason, setReason] = useState("");
  const [terminal, setTerminal] = useState(unconfirmed);
  const [error, setError] = useState("");
  const forVoid = selection.kind === "void";
  const receipt = useQuery({
    queryKey: ["receipt", selection.id, forVoid], queryFn: () => api.orders.getById(selection.id, forVoid),
    staleTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const order = receipt.data;
  const reversal = order && !refund && selection.kind !== "copy";
  const tender = useTenderWriter(reversal ? order.id : undefined);
  const access = tender.ready;
  const checkpoint = (command: Post) => {
    const record = order && reversalRecord(order, command);
    return !!record && tender.checkpoint(record);
  };
  const original = useQuery({
    queryKey: ["receipt", order?.refundOfOrderId],
    queryFn: () => api.orders.getById(order!.refundOfOrderId!),
    enabled: !!order?.refundOfOrderId && !order.originalReceiptNumber,
  });
  const submit = useMutation({
    gcTime: 0, networkMode: "always",
    mutationFn: async (command: Post) => {
      const record = order && reversalRecord(order, command);
      const idempotencyKey = record ? tender.submit(record) : undefined;
      if (network.status === "offline") await network.retry();
      const options = { ...command.proof, idempotencyKey, approvalToken: command.approvalToken };
      return command.action === "pos.refund"
        ? api.orders.refund({ ...command.input, ...options })
        : api.orders.voidCompleted({ ...command.input, ...options });
    },
    onSuccess: (document, command) => {
      tender.finish();
      setUnconfirmedPost(undefined);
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
      const rejected = cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408;
      // A fresh validation refusal is safe to correct. A lost reply, a prior
      // terminal payout or any later retry must survive until reconciled.
      if (!unconfirmedPost && cause instanceof ApiError && cause.status === 422
        && !cause.fields?.idempotencyKey && !cause.fields?.reconciled) tender.rejectReversal();
      setUnconfirmedPost(runtimeConfig.apiMode === "remote" && !rejected ? command : undefined);
      if (cause instanceof ApiError && cause.status === 422 && command.action === "pos.refund" && !cause.fields?.approval) {
        setError(t("orders.returnChange"));
        void client.invalidateQueries({ queryKey: ["orders"] });
      } else setError(ledger.explain(cause));
    },
  });
  const request = (command: Reversal) => {
    if (submit.isPending) return;
    setError("");
    if (managerRequired) { submit.reset(); setApproval(command); }
    else submit.mutate(command);
  };
  const close = () => { if (!submit.isPending) onClose(); };
  const retry = unconfirmedPost ? () => submit.mutate(unconfirmedPost) : undefined;
  if (unconfirmedPost && !approval && order) {
    const amount = unconfirmedPost.action === "pos.refund" ? unconfirmedPost.quote.amountCents / 100 : order.total;
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(unconfirmedPost.action === "pos.refund" ? "orders.return.mode.refund" : "orders.void")} · <bdi>{order.receiptNumber}</bdi></DialogTitle>
          <DialogDescription>{error}</DialogDescription>
        </DialogHeader>
        <bdi className="num font-bold">{money(amount)}</bdi>
        {!(unconfirmedPost.proof?.terminalConfirmed || unconfirmedPost.input.terminalConfirmed) && <p>{t("tender.waitForReview")}</p>}
        {(unconfirmedPost.proof?.terminalConfirmed || unconfirmedPost.input.terminalConfirmed) && <p>{t("approval.verified")} <bdi>{unconfirmedPost.input.terminalReference}</bdi></p>}
        <Button disabled={submit.isPending} onClick={retry}>{t(submit.isPending ? "common.loading" : "common.retry")}</Button>
      </DialogContent>
    </Dialog>;
  }
  const ineligible = forVoid && (receipt.data === null || (receipt.error instanceof ApiError && receipt.error.status === 422));
  if (ineligible || (reversal && access === false)) {
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent><DialogHeader>
        <DialogTitle>{t("history.detail")}</DialogTitle>
        <DialogDescription role="alert">{t(ineligible ? "approval.changedReceipt" : "pos.finishOtherTab")}</DialogDescription>
      </DialogHeader>
      <Button onClick={close}>{t("common.close")}</Button></DialogContent>
    </Dialog>;
  }
  if (!order || (reversal && !access) || (!approval && (receipt.isFetching || receipt.isError))) {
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
  const card = !managerRequired && order.payments.some(p => p.method === "card");
  return <>
    {selection.kind === "refund"
      ? <RefundDialog open order={order} sessionId={sessionId} cashierId={user?.id} onClose={close}
        managerRequired={managerRequired} onCheckpoint={(input, quote) => checkpoint({ action: "pos.refund", input: { ...input, expectedRegisterId }, quote })}
        onSubmit={(input, quote) => request({ action: "pos.refund", input: { ...input, expectedRegisterId }, quote })} submitting={submit.isPending} failure={error} />
      : <Dialog open onOpenChange={open => !open && close()}>
        <DialogContent className="gap-3">
          <DialogHeader className="pe-8">
            <DialogTitle>{t("orders.void.title")} · <bdi>{order.receiptNumber}</bdi></DialogTitle>
            <DialogDescription>{t("history.voidConfirm")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2 font-bold">
            {t("history.amount")} <bdi className="num text-xl">{money(order.total)}</bdi>
          </div>
          <dl className="divide-y rounded-lg border px-3 text-sm">
            {order.customerLabel && <div className="flex flex-wrap items-center justify-between gap-2 py-2">
              <dt>{t("orders.refundDialog.creditCustomer")}</dt>
              <dd className="break-words"><bdi>{receiptCustomer(order.customerLabel)}</bdi></dd>
            </div>}
            {order.payments.map(part => <div key={part.id} className="flex items-start justify-between gap-2 py-2">
              <dt className="min-w-0">{t(`receipt.method.${part.method}`)}
                {part.terminalReference && <bdi className="block break-words text-muted-foreground">{part.terminalReference}</bdi>}
              </dt>
              <dd className="num shrink-0 font-semibold"><bdi>{money(part.amount)}</bdi></dd>
            </div>)}
          </dl>
          <label className="space-y-2 text-sm font-medium">
            <span>{t("orders.void.reason")}</span>
            <Textarea rows={2} value={reason} maxLength={500} disabled={submit.isPending || terminal.terminalConfirmed} onChange={event => setReason(event.target.value)} />
          </label>
          {card && <fieldset disabled={!reason.trim() || submit.isPending}>
            <TerminalConfirmation amount={money(cardAmount(order.payments))} value={terminal} onChange={proof => {
              if (proof.terminalConfirmed && !checkpoint({ action: "pos.void",
                input: { orderId: order.id, reason: reason.trim(), expectedRegisterId, ...proof } })) return;
              setTerminal(proof);
            }} reversal />
          </fieldset>}
          {!!error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={submit.isPending}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={!reason.trim() || submit.isPending || (card && !terminal.terminalConfirmed)}
              onClick={() => request({ action: "pos.void", input: { orderId: order.id, reason: reason.trim(), expectedRegisterId,
                ...(card ? terminal : {}) } })}>{t(managerRequired ? "approval.request" : "orders.void.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    {approval && <ReversalApproval command={approval} order={order} busy={submit.isPending} error={error}
      invalidGrant={submit.error instanceof ApiError && !!submit.error.fields?.approval}
      onChanged={() => {
        for (const key of ["orders", "receipt", "session"]) void client.invalidateQueries({ queryKey: [key] });
        close();
      }}
      onCheckpoint={proof => checkpoint({ ...approval, proof })}
      retry={retry} onClose={() => unconfirmedPost ? close() : setApproval(undefined)}
      onSubmit={(approvalToken, proof) => { setError(""); submit.mutate({ ...approval, proof, approvalToken }); }} />}
  </>;
}
