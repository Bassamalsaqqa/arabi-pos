import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/hooks/useMoney";
import { useI18n } from "@/i18n/I18nProvider";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { catalogName } from "@/utils/catalog";
import { formatQuantity } from "@/utils/numbers";
import type { usePosCheckout } from "../hooks/usePosCheckout";

export function RecoveryDialog({ checkout }: { checkout: ReturnType<typeof usePosCheckout> }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const network = useNetworkStatus();
  const { pending, corrupt, busy, unposted } = checkout;
  if (!pending && !corrupt) return null;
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
              <span>{catalogName(item, locale)}</span><bdi>{formatQuantity(item.quantity, item.unit, locale)}</bdi>
            </div>)}
          </div>
          {pending.payments.map((part, i) => <div key={i} className="flex items-center justify-between font-semibold">
            {t(`receipt.method.${part.method}`)} <bdi>{money(part.amount)}</bdi>
          </div>)}
          {unposted && <p role="status">{t("pos.notFoundYet")}</p>}
          <DialogFooter>
            <Button disabled={busy} variant={unposted ? "outline" : "default"}
              onClick={async () => { await network.retry(); checkout.check(); }}>
              {t(busy ? "common.loading" : "pos.checkResult")}
            </Button>
            {unposted && <Button disabled={busy || network.status === "offline"} onClick={checkout.retry}>{t("pos.pendingRetry")}</Button>}
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
