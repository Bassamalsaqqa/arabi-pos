import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateTime, formatNumber, useI18n } from "@/i18n/I18nProvider";
import type { HeldCart } from "../types";

interface HeldCartsDialogProps {
  open: boolean;
  heldCarts: HeldCart[];
  onClose: () => void;
  onResume: (id: string) => void;
}

export function HeldCartsDialog({ open, heldCarts, onClose, onResume }: HeldCartsDialogProps) {
  const { t, locale } = useI18n();

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("pos.heldCarts")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 max-h-[55vh] overflow-y-auto scroll-soft">
          {heldCarts.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-8">{t("common.empty")}</div>
          ) : (
            heldCarts.map((cart) => (
              <button
                key={cart.id}
                type="button"
                onClick={() => onResume(cart.id)}
                className="w-full text-start rounded-lg border p-3 hover:border-primary hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold">{t("pos.heldCart")} {cart.name}</div>
                    <div className="text-xs text-muted-foreground num">{formatDateTime(cart.heldAt, locale)}</div>
                  </div>
                  <div className="text-end">
                    <div className="font-semibold num">{formatNumber(cart.lines.reduce((sum, line) => sum + line.quantity, 0), locale)}</div>
                    <div className="text-xs text-muted-foreground">{t("pos.items")}</div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
