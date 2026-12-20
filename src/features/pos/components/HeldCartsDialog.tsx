import { useState } from "react";
import { Pause, ShoppingBag, Trash2, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMoney } from "@/hooks/useMoney";
import { catalogName } from "@/utils/catalog";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import type { HeldOrder } from "@/types";

interface HeldCartsDialogProps {
  open: boolean;
  heldCarts: HeldOrder[];
  onClose: () => void;
  onResume: (id: string) => void;
  onCancel?: (id: string) => void;
}

function formatHeldAge(t: (k: never, v?: Record<string, string | number>) => string, locale: string, isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return t("pos.held.justNow" as never);
  if (minutes < 60) {
    const n = formatNumber(minutes, locale as "ar" | "en");
    return t("pos.held.heldAgo" as never, { value: t("pos.held.minutes" as never, { n }) });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const n = formatNumber(hours, locale as "ar" | "en");
    return t("pos.held.heldAgo" as never, { value: t("pos.held.hours" as never, { n }) });
  }
  const days = Math.floor(hours / 24);
  const n = formatNumber(days, locale as "ar" | "en");
  return t("pos.held.heldAgo" as never, { value: t("pos.held.days" as never, { n }) });
}

export function HeldCartsDialog({ open, heldCarts, onClose, onResume, onCancel }: HeldCartsDialogProps) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pause className="h-5 w-5 text-primary" />
            {t("pos.heldCarts")}
          </DialogTitle>
          {heldCarts.length > 0 && (
            <DialogDescription>
              {formatNumber(heldCarts.length, locale)} {t("pos.held.itemsCount")}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="space-y-2 max-h-[55vh] overflow-y-auto scroll-soft -mx-1 px-1">
          {heldCarts.length === 0 ? (
            <div className="text-center py-10 px-4">
              <div className="h-14 w-14 rounded-2xl bg-muted text-muted-foreground/70 mx-auto flex items-center justify-center mb-3">
                <ShoppingBag className="h-7 w-7" />
              </div>
              <div className="font-semibold text-base">{t("pos.held.empty")}</div>
              <p className="text-sm text-muted-foreground mt-1.5 max-w-xs mx-auto">
                {t("pos.held.emptyHint")}
              </p>
            </div>
          ) : (
            heldCarts.map((cart) => {
              const itemCount = cart.items.length;
              const age = formatHeldAge(t as never, locale, cart.heldAt);
              return (
                <div
                  key={cart.id}
                  className="rounded-xl border bg-card hover:border-primary transition-colors p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-base">{t("pos.heldCart")} <span className="num">{cart.ticketLabel}</span></span>
                        <span className="text-xs text-muted-foreground num">· {age}</span>
                        <time className="text-sm text-muted-foreground" dateTime={cart.heldAt}>{formatDateTime(cart.heldAt, locale)}</time>
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                        <span>
                          <span className="num font-semibold text-foreground">{formatNumber(itemCount, locale)}</span>{" "}
                          {t("pos.held.itemsCount")}
                        </span>
                        {cart.customerId && (
                          <span className="inline-flex items-center gap-1">
                            <UserCheck className="h-3 w-3" /> {t("pos.debt")}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-bold text-primary num text-base">{money(cart.total)}</div>
                    </div>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm">{cart.items.map(i => catalogName(i, locale)).join(" · ")}</p>
                  {cart.note && <p className="text-sm text-muted-foreground">{cart.note}</p>}
                  <div className="mt-3 flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1"
                      onClick={() => onResume(cart.id)}
                    >
                      {t("pos.resumeHeld")}
                    </Button>
                    {onCancel && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
                        aria-label={t("pos.held.cancel") + " " + cart.ticketLabel} onClick={() => setConfirmCancelId(cart.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                        <span className="hidden sm:inline">{t("pos.held.cancel")}</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.close")}</Button>
        </DialogFooter>

        {onCancel && (
          <AlertDialog open={!!confirmCancelId} onOpenChange={(o) => !o && setConfirmCancelId(null)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("pos.held.cancelConfirm")}</AlertDialogTitle>
                <AlertDialogDescription>{t("pos.void.confirmHint")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={() => {
                    if (confirmCancelId) onCancel(confirmCancelId);
                    setConfirmCancelId(null);
                  }}
                >
                  {t("common.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
