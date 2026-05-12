import { useEffect, useRef } from "react";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import type { Order } from "@/types";
import { Receipt } from "./Receipt";

interface ReceiptDialogProps {
  order: Order | null;
  originalReceiptNumber?: string;
  open: boolean;
  onClose: () => void;
  /** Auto-print after open. Default false (preview first). */
  autoPrint?: boolean;
}

export function ReceiptDialog({ order, originalReceiptNumber, open, onClose, autoPrint }: ReceiptDialogProps) {
  const { t } = useI18n();
  const receiptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && autoPrint && order) {
      // Give the DOM a tick to render the receipt before triggering print.
      const handle = window.setTimeout(() => window.print(), 250);
      return () => window.clearTimeout(handle);
    }
  }, [open, autoPrint, order]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("receipt.title")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[65vh] overflow-y-auto scroll-soft p-2 bg-muted/40 rounded-lg">
          {order && <Receipt ref={receiptRef} order={order} originalReceiptNumber={originalReceiptNumber} />}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="gap-2">
            <X className="h-4 w-4" /> {t("common.close")}
          </Button>
          <AnimatedButton variant="sweep" onClick={() => window.print()}>
            {t("receipt.printNow")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
