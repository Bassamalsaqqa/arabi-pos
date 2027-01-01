import { merchantSnapshot } from "@/hooks/merchantReads";
import { useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { runtimeConfig } from "@/config/env";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { QueryState } from "@/components/QueryState";
import { ReversalApproval, type Reversal, type PayoutProof } from "./ReversalApproval";
import { ReceiptDialog } from "@/features/pos/components/ReceiptDialog";
import { RefundDialog } from "@/features/pos/components/RefundDialog";
import { createClientId } from "@/utils/runtime";
import { returnDestinations } from "@/utils/cardReturns";
import { useLedger } from "@/hooks/useLedger";
import { useMerchantSession } from "@/hooks/useMerchantSession";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { useTenderWriter } from "@/hooks/useTenderRecord";
import { refundBody } from "@/services/approvalOperation";
import type { TenderDraft } from "@/services/savedTender";
import { ApiError } from "@/services/http";
import type { Order } from "@/types";
import { receiptCustomer } from "@/features/pos/utils/receipt";
import type { ReceiptAction } from "./ReceiptList";

type Post = Reversal & { approvalToken?: string; proof?: PayoutProof };

function reversalRecord(order: Order, command: Post): TenderDraft | undefined {
  const terminal = command.proof ?? {};
  const refund = command.action === "pos.refund";
  const parts = refund ? command.quote.payments.map(p => ({ method: p.method, amount: p.amountCents / 100 })) : order.payments;
  if (!parts.length) return;
  return {
    kind: refund ? "refund" : "void", subjectId: order.id, cashSessionId: refund ? command.input.cashSessionId : order.cashSessionId ?? null,
    number: order.receiptNumber,
    path: refund ? "orders/refunds" : "orders/" + order.id + "/void",
    body: refund ? refundBody({ ...command.input, ...terminal })
      : { reason: command.input.reason, ...terminal, expectedRegisterId: command.input.expectedRegisterId },
    parts: parts.map(({ method, amount }) => ({
      method, amount, ...(method === "card" && { terminalConfirmed: terminal.terminalConfirmed, terminalReference: terminal.terminalReference }),
    })),
  };
}

export function ReceiptActions({ selection, sessionId, onClose }: {
  selection: ReceiptAction;
  sessionId?: string;
  onClose: (refunded?: boolean) => void;
}) {
  const { t } = useI18n();
  const { abilities, user, register, selectedStore } = useAuth();
  const currentSession = useMerchantSession();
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
  const [demoKey] = useState(createClientId);
  const [error, setError] = useState("");
  const forVoid = selection.kind === "void";
  const receipt = useQuery({
    queryKey: ["receipt", selection.id, forVoid, selectedStore?.id], queryFn: () => api.orders.getById(selection.id, forVoid),
    staleTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const order = receipt.data?.id === selection.id && receipt.data.storeId === selectedStore?.id ? receipt.data : undefined;
  const reversal = order && !refund && selection.kind !== "copy";
  const tender = useTenderWriter(reversal ? order.id : undefined);
  const access = tender.ready;
  // openTender releases its browser locks on pagehide. A restored page cannot reuse them.
  const [released, setReleased] = useState(false);
  useLayoutEffect(() => {
    const release = () => setReleased(true);
    window.addEventListener("pagehide", release);
    return () => window.removeEventListener("pagehide", release);
  }, []);
  const checkpoint = (command: Post) => {
    if (!currentSession()) return false;
    const record = order && reversalRecord(order, command);
    return !!record && tender.checkpoint(record);
  };
  const original = useQuery({
    queryKey: ["receipt", order?.refundOfOrderId],
    queryFn: () => api.orders.getById(order!.refundOfOrderId!),
    enabled: !!order?.refundOfOrderId && !order.originalReceiptNumber,
  });
  const reviewStock = (command: Reversal) => {
    setApproval(undefined);
    if (command.action === "pos.void") setError(t("orders.voidRestockBlocked"));
    else void client.invalidateQueries({ queryKey: ["orders", "refund-quote"] });
  };
  // A second click can arrive before React Query renders the pending state.
  const inFlight = useRef(false);
  const releaseRequest = () => { inFlight.current = false; };
  const submit = useMutation({
    onSettled: releaseRequest,
    gcTime: 0, networkMode: "always",
    mutationFn: async (command: Post) => {
      if (!currentSession()) throw new Error("Session changed");
      const record = order && reversalRecord(order, command);
      const idempotencyKey = record ? (tender.submit(record) ?? demoKey) : undefined;
      if (network.status === "offline") await network.retry();
      // The saved key and any approval belong to the login that reviewed the receipt.
      if (!currentSession()) throw new Error("Session changed");
      const options = { ...command.proof, idempotencyKey, approvalToken: command.approvalToken };
      return command.action === "pos.refund"
        ? api.orders.refund({ ...command.input, ...options })
        : api.orders.voidCompleted({ ...command.input, ...options });
    },
    onSuccess: (document, command) => {
      // A late response belongs to recovery once this workflow loses ownership.
      if (!currentSession()) return;
      tender.finish();
      setUnconfirmedPost(undefined);
      void client.cancelQueries({ predicate: merchantSnapshot });
      void ledger.refresh();
      void client.invalidateQueries({ queryKey: ["session", "card-returns"] });
      for (const key of ["receipt", "inventory"]) void client.invalidateQueries({ queryKey: [key], refetchType: "none" });
      void client.invalidateQueries({ queryKey: ["products"] });
      void client.invalidateQueries({ queryKey: ["stockMovements"] });
      if (command.action === "pos.void") {
        toast.success(t("orders.void.success"));
        onClose();
      } else {
        setRefund(document);
      }
    },
    onError: (cause, command) => {
      if (!currentSession()) return;
      const rejected = cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 408;
      // A fresh validation refusal is safe to correct. A lost reply, a prior
      // terminal payout or any later retry must survive until reconciled.
      const freshRefusal = !unconfirmedPost && cause instanceof ApiError && cause.status === 422
        && !cause.fields?.idempotencyKey && !cause.fields?.reconciled && !cause.fields?.competingVoid;
      if (freshRefusal) tender.rejectReversal();
      // A refusal on retry says nothing about whether the original post reached the drawer.
      if (!unconfirmedPost && runtimeConfig.apiMode === "remote" && !rejected) setUnconfirmedPost(command);
      if (cause instanceof ApiError && cause.fields?.restock) {
        if (command.proof?.terminalConfirmed || unconfirmedPost) setError(t("cardReturn.elsewhere"));
        else reviewStock(command);
      } else if (!unconfirmedPost && cause instanceof ApiError && cause.status === 422 && command.action === "pos.refund" && !cause.fields?.approval) {
        // A rejected cash quote needs a new review. Never abandon a card reservation or a retry.
        if (freshRefusal && !command.proof?.terminalConfirmed && !command.input.terminalConfirmed
          && !command.quote.payments.some(part => part.method === "card")) setApproval(undefined);
        setError(t("orders.returnChange"));
        void client.invalidateQueries({ queryKey: ["orders"] });
      } else setError(ledger.explain(cause));
    },
  });
  const reserve = async (command: Reversal, token?: string) => {
    if (!currentSession() || !order || !access || released) throw new Error("Receipt unavailable");
    const draft = reversalRecord(order, command);
    if (!draft || (draft.kind !== "refund" && draft.kind !== "void")) throw new Error("Missing payout");
    if (network.status === "offline") await network.retry();
    if (!currentSession()) throw new Error("Session changed");
    const claim = await api.orders.reserveCardReturn(order.id, draft.kind, draft.body, tender.key ?? demoKey, token);
    if (!currentSession()) throw new Error("Session changed");
    void client.invalidateQueries({ queryKey: ["session", "card-returns"] });
    const expected = command.action === "pos.refund" ? command.quote.cardDestinations : order.cardDestinations;
    const sum = (method: string) => draft.parts.reduce((total, p) => total + (p.method === method ? Math.round(p.amount * 100) : 0), 0);
    if (!claim?.id || claim.number !== order.receiptNumber || claim.orderId !== order.id || claim.kind !== draft.kind || claim.cashSessionId !== draft.cashSessionId
      || claim.registerId !== expectedRegisterId || !returnDestinations(claim)
      || sum("card") !== claim.cardCents || sum("cash") !== claim.cashCents
      || (claim.cardDestinations?.length ?? 0) !== (expected?.length ?? 0)
      || expected?.some((part, index) => part.paymentId !== claim.cardDestinations?.[index]?.paymentId
        || part.amountCents !== claim.cardDestinations?.[index]?.amountCents
        || part.terminalReference !== claim.cardDestinations?.[index]?.terminalReference)) {
      throw new Error("Card destinations changed");
    }
    return claim;
  };
  const post = (command: Post) => {
    if (inFlight.current) return;
    inFlight.current = true;
    submit.mutate(command);
  };
  const direct = useMutation({
    onSettled: releaseRequest,
    networkMode: "always", gcTime: 0,
    mutationFn: (command: Reversal) => reserve(command),
    onSuccess: (_, command) => { if (currentSession()) setApproval(command); },
    onError: (cause, command) => {
      if (!currentSession()) return;
      if (cause instanceof ApiError && cause.fields?.restock) reviewStock(command);
      else setError(t(cause instanceof ApiError && cause.fields?.cardReturn ? "cardReturn.elsewhere" : "approval.cannotVerify"));
    },
  });
  const request = (command: Reversal) => {
    if (inFlight.current || submit.isPending || direct.isPending || !order || !currentSession()) return;
    setError("");
    submit.reset();
    const parts = command.action === "pos.refund" ? command.quote.payments : order.payments;
    if (managerRequired) setApproval(command);
    else if (parts.some(p => p.method === "card")) {
      inFlight.current = true;
      direct.mutate(command);
    } else post(command);
  };
  const busy = submit.isPending || direct.isPending;
  const close = () => { if (!inFlight.current && !busy) onClose(!!refund); };
  const retry = unconfirmedPost ? () => post(unconfirmedPost) : undefined;
  if (forVoid && submit.error instanceof ApiError && submit.error.fields?.competingVoid) {
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent>
        <DialogHeader className="pe-6">
          <DialogTitle>{t("orders.void")} · <bdi dir="ltr">{order?.receiptNumber}</bdi></DialogTitle>
          <DialogDescription role="alert" className="text-base font-semibold text-warning">{t("tender.voidedElsewhere")}</DialogDescription>
        </DialogHeader>
        <p>{t("tender.voidReview")}</p>
        <Button onClick={close}>{t("common.close")}</Button>
      </DialogContent>
    </Dialog>;
  }
  if (unconfirmedPost && !approval && order) {
    const amount = unconfirmedPost.action === "pos.refund" ? unconfirmedPost.quote.amountCents / 100 : order.total;
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(unconfirmedPost.action === "pos.refund" ? "orders.return.mode.refund" : "orders.void")} · <bdi dir="ltr">{order.receiptNumber}</bdi></DialogTitle>
          <DialogDescription role="alert" className="text-base font-medium">{error}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 rounded-2xl bg-[hsl(var(--arabi-honey))] p-4 text-center font-bold text-[hsl(var(--arabi-warn))] [overflow-wrap:anywhere]">
          {t(unconfirmedPost.action === "pos.refund" ? "orders.refundDialog.refundTotal" : "history.amount")}
          <bdi dir="ltr" className="num block text-3xl">{money(amount)}</bdi>
        </div>
        {!(unconfirmedPost.proof?.terminalConfirmed || unconfirmedPost.input.terminalConfirmed) && <p>{t("tender.waitForReview")}</p>}
        {(unconfirmedPost.proof?.terminalConfirmed || unconfirmedPost.input.terminalConfirmed) && <p>{t("approval.verified")} <bdi dir="ltr">{unconfirmedPost.input.terminalReference}</bdi></p>}
        <Button disabled={submit.isPending} onClick={retry}>{t(submit.isPending ? "common.loading" : "common.retry")}</Button>
      </DialogContent>
    </Dialog>;
  }
  const ineligible = forVoid && (receipt.data === null || (receipt.error instanceof ApiError && receipt.error.status === 422));
  if (!approval && (ineligible || (reversal && access === false))) {
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent><DialogHeader>
        <DialogTitle>{t("history.detail")}</DialogTitle>
        <DialogDescription role="alert">{t(receipt.error instanceof ApiError && receipt.error.fields?.restock
          ? "orders.voidRestockBlocked" : ineligible ? "approval.changedReceipt" : "pos.finishOtherTab")}</DialogDescription>
      </DialogHeader>
      <Button onClick={close}>{t("common.close")}</Button></DialogContent>
    </Dialog>;
  }
  const checkingReceipt = receipt.fetchStatus !== "idle" || receipt.isError;
  const editingRefund = selection.kind === "refund" && !refund && access;
  if (!order || (!approval && ((reversal && !access) || (!editingRefund && checkingReceipt)))) {
    return <Dialog open onOpenChange={open => !open && close()}>
      <DialogContent><DialogHeader><DialogTitle>{t("history.detail")}</DialogTitle></DialogHeader>
        <QueryState query={{ isError: receipt.isError || (!order && receipt.fetchStatus === "idle"), refetch: receipt.refetch }} />
      </DialogContent>
    </Dialog>;
  }
  if (refund || selection.kind === "copy") {
    return <ReceiptDialog key={(refund ?? order).id} order={refund ?? order} isReprint={!refund} onClose={close}
      originalReceiptNumber={refund ? order.receiptNumber : order.originalReceiptNumber ?? original.data?.receiptNumber} />;
  }
  const card = !managerRequired && order.payments.some(p => p.method === "card");
  return <>
    {!direct.data && (selection.kind === "refund"
      ? <RefundDialog open order={order} sessionId={sessionId} cashierId={user?.id} onClose={close}
        managerRequired={managerRequired} receiptCheck={checkingReceipt ? receipt : undefined}
        onSubmit={(input, quote) => request({ action: "pos.refund", input: { ...input, expectedRegisterId }, quote })} submitting={busy} failure={error} />
      : <Dialog open onOpenChange={open => !open && close()}>
        <DialogContent className="gap-3">
          <DialogHeader className="pe-8">
            <DialogTitle>{t("orders.void.title")} · <bdi dir="ltr">{order.receiptNumber}</bdi></DialogTitle>
            <DialogDescription>{t("history.voidConfirm")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[hsl(var(--arabi-rose))] p-4 font-bold text-[hsl(var(--arabi-red))]">
            {t("history.amount")} <bdi dir="ltr" className="num text-3xl">{money(order.total)}</bdi>
          </div>
          <dl className="divide-y border-y [overflow-wrap:anywhere]">
            {order.customerLabel && <div className="flex flex-wrap items-center justify-between gap-2 py-2">
              <dt>{t("orders.refundDialog.creditCustomer")}</dt>
              <dd className="break-words"><bdi>{receiptCustomer(order.customerLabel)}</bdi></dd>
            </div>}
            {order.payments.map(part => <div key={part.id} className="flex flex-wrap items-start justify-between gap-x-2 py-2">
              <dt className="min-w-0">{t(`receipt.method.${part.method}`)}
                {part.terminalReference && <bdi dir="ltr" className="block break-words text-muted-foreground">{part.terminalReference}</bdi>}
              </dt>
              <dd className="num ms-auto font-semibold"><bdi dir="ltr">{money(part.amount)}</bdi></dd>
            </div>)}
          </dl>
          <label className="space-y-2 text-sm font-medium">
            <span>{t("orders.void.reason")}</span>
            <Textarea dir="auto" required rows={2} value={reason} maxLength={500} disabled={busy} onChange={event => setReason(event.target.value)} />
          </label>
          {!!error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={busy}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={!reason.trim() || busy} data-testid={card ? "review-card-return" : undefined}
              onClick={() => request({ action: "pos.void", input: { orderId: order.id, reason: reason.trim(), expectedRegisterId } })}>
              {t(managerRequired ? "approval.request" : card ? "cardReturn.review" : "orders.void.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>)}
    {approval && <ReversalApproval command={approval} order={order} busy={busy} error={error}
      currentSession={currentSession} reservationKey={tender.key ?? demoKey} released={released || !access}
      direct={direct.data} onReserve={token => reserve(approval, token)}
      invalidGrant={submit.error instanceof ApiError && submit.error.fields?.approval ? submit.variables?.approvalToken : undefined}
      onChanged={() => {
        for (const key of ["orders", "receipt", "session"]) void client.invalidateQueries({ queryKey: [key] });
        close();
      }}
      onCheckpoint={proof => checkpoint({ ...approval, proof })}
      retry={retry} onClose={reserved => (reserved || unconfirmedPost) ? close() : setApproval(undefined)}
      onSubmit={(approvalToken, proof) => { setError(""); post({ ...approval, proof, approvalToken }); }} />}
  </>;
}
