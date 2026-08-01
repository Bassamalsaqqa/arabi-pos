import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import type { Order } from "@/types";
import type { ReceiptReprintReason, RecordReceiptReprintInput } from "@/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Receipt } from "./Receipt";

interface ReceiptDialogProps {
  order: Order | null;
  originalReceiptNumber?: string;
  open: boolean;
  onClose: () => void;
  /** Auto-print after open. Default false (preview first). */
  autoPrint?: boolean;
  isReprint?: boolean;
  onRecordReprint?: (input: RecordReceiptReprintInput) => Promise<unknown>;
}

export function ReceiptDialog({ order, originalReceiptNumber, open, onClose, autoPrint, isReprint, onRecordReprint }: ReceiptDialogProps) {
  const { t } = useI18n();
  const receiptRef = useRef<HTMLDivElement>(null);
  const [reasonCode, setReasonCode] = useState<ReceiptReprintReason | "">("");
  const [reasonNote, setReasonNote] = useState("");
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    if (open) {
      setReasonCode("");
      setReasonNote("");
    }
  }, [open, order?.id]);

  useEffect(() => {
    if (open && autoPrint && order) {
      // Give the DOM a tick to render the receipt before triggering print.
      const handle = window.setTimeout(() => window.print(), 250);
      return () => window.clearTimeout(handle);
    }
  }, [open, autoPrint, order]);

  const canPrint = !isReprint || (!!onRecordReprint && !!reasonCode && (reasonCode !== "other" || !!reasonNote.trim()));
  const handlePrint = async () => {
    if (!order || !canPrint || recording) return;
    if (isReprint && onRecordReprint) {
      setRecording(true);
      try {
        await onRecordReprint({ reasonCode: reasonCode as ReceiptReprintReason, reasonNote: reasonNote.trim() || undefined, copies: 1 });
      } catch {
        return;
      } finally {
        setRecording(false);
      }
    }
    window.print();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("receipt.title")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[65vh] overflow-y-auto scroll-soft p-2 bg-muted/40 rounded-lg">
          {order && <Receipt ref={receiptRef} order={order} originalReceiptNumber={originalReceiptNumber} />}
        </div>
        {isReprint && (
          <div className="grid gap-3 rounded-md border p-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <CheckCircle2 className="h-4 w-4 text-success" /> {t("receipt.reprintAudit")}
            </div>
            <Select value={reasonCode} onValueChange={(value) => setReasonCode(value as ReceiptReprintReason)}>
              <SelectTrigger><SelectValue placeholder={t("receipt.reprintReason")} /></SelectTrigger>
              <SelectContent>
                {(["customer_request", "printer_failure", "accounting_copy", "duplicate", "other"] as ReceiptReprintReason[]).map((reason) => (
                  <SelectItem key={reason} value={reason}>{t(`receipt.reprintReason.${reason}` as "receipt.reprintReason.other")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {reasonCode === "other" && <Textarea value={reasonNote} onChange={(event) => setReasonNote(event.target.value)} maxLength={500} placeholder={t("receipt.reprintNote")} />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="gap-2">
            <X className="h-4 w-4" /> {t("common.close")}
          </Button>
          <AnimatedButton variant="sweep" onClick={handlePrint} disabled={!canPrint || recording}>
            <Printer className="h-4 w-4" /> {recording ? t("receipt.recording") : t("receipt.printNow")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
