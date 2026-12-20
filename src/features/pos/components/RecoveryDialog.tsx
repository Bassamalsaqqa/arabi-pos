import { useState } from "react";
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
import type { usePosCheckout } from "../hooks/usePosCheckout";

export function RecoveryDialog({ checkout }: { checkout: ReturnType<typeof usePosCheckout> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const { restricted } = useAuth();
  const navigate = useNavigate();
  const [verify, setVerify] = useState(false);
  const { pending, corrupt, busy, unposted } = checkout;
  if (!pending && !corrupt) return null;
  if (verify && pending) {
    const lines = pending.items.map(item => stockLabel(catalogName(item, locale), item) + " × " + formatQuantity(item.quantity, item.unit, locale));
    const amounts = pending.payments.map(part => [
      t(`receipt.method.${part.method}`), money(part.amount), part.terminalReference,
      part.tenderedAmount == null ? "" : t("access.returned") + " " + money(part.tenderedAmount),
      part.changeAmount == null ? "" : t("access.change") + " " + money(part.changeAmount),
    ].filter(Boolean).join(" · "));
    return <ManagerApprovalDialog action="settle" operation={{
      path: "orders", idempotencyKey: pending.idempotencyKey, body: orderBody(pending),
    }} summary={[t("access.saved"), ...amounts, ...lines].join("\n")}
      onClose={() => { setVerify(false); checkout.check(); }}
      onSettled={async document => {
        if (!("receiptNumber" in document)) throw new Error("Expected the saved receipt");
        await checkout.settle(pending, document);
        setVerify(false);
      }} />;
  }
  return (
    <Dialog open>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [&>[data-popup-close]]:hidden"
        onPointerDownOutside={e => e.preventDefault()} onEscapeKeyDown={e => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t("pos.pendingSale")}</DialogTitle>
          <DialogDescription>{t(corrupt ? "pos.storageFailed" : "pos.pendingNote")}</DialogDescription>
        </DialogHeader>
        {pending && <>
          <div className="max-h-40 divide-y overflow-y-auto">
            {pending.items.map((item, i) => <div key={i} className="flex items-center justify-between gap-2 py-1.5">
              <span>{stockLabel(catalogName(item, locale), item)}</span><bdi>{formatQuantity(item.quantity, item.unit, locale)}</bdi>
            </div>)}
          </div>
          {pending.payments.map((part, i) => <div key={i} className="flex items-center justify-between font-semibold">
            {t(`receipt.method.${part.method}`)} <bdi>{money(part.amount)}</bdi>
          </div>)}
          {unposted && <p role="status">{t(restricted ? "access.saved" : "pos.notFoundYet")}</p>}
          {restricted && <p className="text-sm text-muted-foreground">{t("access.contact")}</p>}
          <DialogFooter className="sm:flex-wrap">
            <Button disabled={busy} variant={unposted ? "outline" : "default"}
              onClick={async () => { await network.retry(); checkout.check(); }}>
              {t(busy ? "common.loading" : "pos.checkResult")}
            </Button>
            {restricted && <Button variant="outline" disabled={busy} onClick={() => navigate("/cash-sessions")}>{t("access.drawer")}</Button>}
            {unposted && (restricted ? <Button disabled={busy || network.status === "offline"} className="h-auto min-h-11 whitespace-normal"
              onClick={() => setVerify(true)}>{t("access.settle")}</Button>
              : <Button disabled={busy || network.status === "offline"} onClick={checkout.retry}>{t("pos.pendingRetry")}</Button>)}
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
