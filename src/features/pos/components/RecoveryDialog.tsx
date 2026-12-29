import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/app/AuthProvider";
import { orderBody } from "@/services/approvalOperation";
import { ManagerApprovalDialog } from "@/features/auth/ManagerApprovalDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { catalogName, stockLabel } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import type { DiscountInput } from "@/types";
import { cents, discountAmount, paymentTotal } from "../utils/cart";
import type { usePosCheckout } from "../hooks/usePosCheckout";

export function RecoveryDialog({ checkout }: { checkout: ReturnType<typeof usePosCheckout> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const { restricted } = useAuth();
  const navigate = useNavigate();
  const { pending, corrupt, busy, unposted, ownerReview, supervisors, discountApproval, canSettle } = checkout;
  const descriptionId = useId();
  const [verify, setVerify] = useState<typeof pending>(null);
  const openVerification = () => { if (checkout.isSaleCurrent()) setVerify(pending); };
  const [readFailed, setReadFailed] = useState(false);
  const recovery = supervisors?.length ? { supervisors, verify: checkout.verifySupervisor } : undefined;
  const resumed = !restricted && ownerReview?.state !== "none" ? ownerReview : undefined;
  if (!pending && !corrupt) return null;
  if (pending && verify === pending && (canSettle || recovery || discountApproval)) {
    const discount = (label: "access.itemDiscount" | "access.ticketDiscount", d: DiscountInput, base: number) => [
      t(label), money(discountAmount(base, d)), d.type === "percentage" && d.value + "%",
      t(`discount.reason.${d.reasonCode}`), d.reasonNote,
    ].filter(Boolean).join(" · ");
    const items = checkout.verifiedItems ?? pending.items;
    const lines = items.flatMap(item => [
      stockLabel(catalogName(item, locale), item) + " × " + formatQuantity(item.quantity, item.unit, locale),
      ...item.modifiers.map(option => catalogName(option, locale) + " · " + money(option.priceDelta)),
      item.discount && discount("access.itemDiscount", item.discount, item.lineTotal ?? 0),
    ]);
    const base = items.reduce((sum, item) => sum + cents(item.lineTotal ?? 0)
      - cents(discountAmount(item.lineTotal ?? 0, item.discount)), 0) / 100;
    const amounts = pending.payments.map(part => [
      t(part.method === "cash" ? "access.cashApplied" : `receipt.method.${part.method}`), money(part.amount), part.terminalReference,
      part.tenderedAmount == null ? "" : t("access.returned") + " " + money(part.tenderedAmount),
      part.changeAmount == null ? "" : t("access.change") + " " + money(part.changeAmount),
    ].filter(Boolean).join(" · "));
    const total = paymentTotal(pending.payments);
    const summary = [!discountApproval && t("access.saved"), t("receipt.total") + " · " + money(total), ...amounts,
      ...lines, pending.orderDiscount && discount("access.ticketDiscount", pending.orderDiscount, base)].filter(Boolean).join("\n");
    const close = () => { setVerify(null); checkout.check(); };
    const body = orderBody(pending);
    if (discountApproval) {
      const gross = items.reduce((sum, item) => sum + cents(item.lineTotal ?? 0), 0);
      return <ManagerApprovalDialog action="pos.discount" summary={summary} onClose={close} isSaleCurrent={checkout.isSaleCurrent}
        operation={{ path: "orders", body, total, discount: (gross - cents(total)) / 100 }}
        onApproved={grant => { setVerify(null); checkout.approveDiscount(grant.token); }} />;
    }
    return <ManagerApprovalDialog action="settle" recovery={recovery} isSaleCurrent={checkout.isSaleCurrent}
      operation={{ path: "orders", idempotencyKey: pending.idempotencyKey, body }} summary={summary} onClose={close}
      onSettled={async document => {
        if (!("receiptNumber" in document)) throw new Error("Expected the saved receipt");
        await checkout.settle(pending, document);
        setVerify(null);
      }} />;
  }
  return (
    <Dialog open>
      <DialogContent aria-describedby={descriptionId} className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] [&>[data-popup-close]]:hidden"
        onPointerDownOutside={e => e.preventDefault()} onEscapeKeyDown={e => e.preventDefault()}>
        <DialogHeader className="pe-0">
          <DialogTitle className="leading-snug">{t(corrupt ? "pos.unreadableSale" : "pos.pendingSale")}</DialogTitle>
          <DialogDescription id={descriptionId} className="rounded-xl bg-[hsl(var(--arabi-honey))] p-3 text-base font-semibold text-[hsl(var(--arabi-warn))]">
            {t(corrupt ? "pos.unreadableNote" : "pos.pendingNote")}
          </DialogDescription>
        </DialogHeader>
        {corrupt && <>
          {readFailed && <p role="alert">{t("pos.readFailed")}</p>}
          <DialogFooter>
            <Button disabled={busy} className="whitespace-normal" onClick={() => setReadFailed(!checkout.retryRead())}>
              {t("pos.retryRead")}
            </Button>
          </DialogFooter>
        </>}
        {pending && <>
          <div className="max-h-40 divide-y overflow-y-auto">
            {pending.items.map((item, i) => <div key={i} className="flex items-center justify-between gap-2 py-1.5">
              <span>{stockLabel(catalogName(item, locale), item)}</span><bdi>{formatQuantity(item.quantity, item.unit, locale)}</bdi>
            </div>)}
          </div>
          {pending.payments.map((part, i) => <div key={i} className="space-y-1 rounded-xl bg-muted p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              {t(part.method === "cash" ? "access.cashApplied" : `receipt.method.${part.method}`)} <bdi dir="ltr" className="num font-bold">{money(part.amount)}</bdi>
            </div>
            {part.method === "cash" && part.tenderedAmount != null && <div className="flex flex-wrap justify-between gap-2">
              {t("access.returned")} <bdi dir="ltr" className="num font-bold">{money(part.tenderedAmount)}</bdi>
            </div>}
            {part.method === "cash" && part.changeAmount != null && <div className="flex flex-wrap justify-between gap-2">
              {t("access.change")} <bdi dir="ltr" className="num font-bold">{money(part.changeAmount)}</bdi>
            </div>}
            {part.method === "card" && part.terminalReference && <div className="flex flex-wrap justify-between gap-2">
              {t("ledger.referenceTerminal")} <bdi dir="ltr">{part.terminalReference}</bdi>
            </div>}
          </div>)}
          {resumed?.state === "waiting" ? <div role="status" className="space-y-2">
            <p>{t("access.waitOwner")}</p>
            <p>{t("access.reference")} · <bdi dir="ltr" data-testid="payment-reference" className="num text-xl font-bold tracking-wider">{resumed.review.reference}</bdi></p>
            <p>{t("access.checkApproval")}</p>
          </div> : resumed?.state === "approved" ? <p role="status">{t("access.saleApproved")}</p>
            : resumed?.state === "unavailable" ? <div role="alert" className="space-y-2">
              <p>{t("access.reviewUnavailable")}</p>
              {supervisors?.length === 0 && <p>{t("access.noSupervisorPin")}</p>}
              {!recovery && <p>{t("access.reviewNext")}</p>}
            </div>
            : unposted && <p role="status">{t(canSettle ? "access.saved" : restricted ? "access.paused"
              : discountApproval ? "pos.checkApproval" : "pos.notFoundYet")}</p>}
          {canSettle && <p className="text-sm text-muted-foreground">{t("access.contact")}</p>}
          <DialogFooter className="[&>button]:whitespace-normal">
            <Button disabled={busy} variant={unposted && resumed?.state !== "waiting" ? "outline" : "default"}
              onClick={async () => { await network.retry(); checkout.check(); }}>
              {t(busy ? "common.loading" : "pos.checkResult")}
            </Button>
            {(restricted || resumed?.state === "unavailable") && <Button variant={restricted || recovery ? "outline" : "default"} disabled={busy}
              onClick={() => navigate("/cash-sessions")}>{t("access.drawer")}</Button>}
            {recovery && <Button className="h-auto min-h-11 whitespace-normal" disabled={busy || network.status === "offline"}
              onClick={openVerification}>{t("access.verifyWithManager")}</Button>}
            {resumed?.state === "approved" && <Button data-testid="record-reviewed-payment" className="h-auto min-h-11 whitespace-normal"
              disabled={busy || network.status === "offline"} onClick={checkout.recordReviewed}>{t("access.record")}</Button>}
            {unposted && !resumed && (canSettle ? <Button disabled={busy || network.status === "offline"} className="h-auto min-h-11 whitespace-normal"
              onClick={openVerification}>{t("access.settle")}</Button>
              : !restricted && <Button disabled={busy || network.status === "offline"} onClick={discountApproval ? openVerification : checkout.retry}>
                {t(discountApproval ? "approval.request" : "pos.pendingRetry")}
              </Button>)}
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
