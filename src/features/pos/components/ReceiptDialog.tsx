import { ReceiptPreview } from "@/components/ReceiptPreview";
import { useState } from "react";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useReceiptPrint } from "@/hooks/useReceiptPrint";
import type { Order, ReceiptReprintReason } from "@/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Receipt } from "./Receipt";

interface ReceiptDialogProps {
  order: Order;
  originalReceiptNumber?: string;
  onClose: () => void;
  autoPrint?: boolean;
  isReprint?: boolean;
}

const reasons = ["customer_request", "printer_failure", "accounting_copy", "duplicate", "other"] as const;

export function ReceiptDialog({ order, originalReceiptNumber, onClose, autoPrint, isReprint }: ReceiptDialogProps) {
  const { t } = useI18n();
  const printer = useReceiptPrint(isReprint, autoPrint);
  const [reasonCode, setReasonCode] = useState<ReceiptReprintReason | "">("");
  const [reasonNote, setReasonNote] = useState("");
  const canPrint = !printer.duplicate || (!!reasonCode && (reasonCode !== "other" || !!reasonNote.trim()));
  const record = async () => {
    if (!reasonCode) return false;
    const input = { reasonCode, reasonNote: reasonCode === "other" ? reasonNote.trim() : undefined, copies: 1 };
    return (await api.orders.recordReprint(order.id, input)).recorded;
  };

  const controls = (
    <>
      <Select disabled={printer.pending} value={reasonCode} onValueChange={value => setReasonCode(value as ReceiptReprintReason)}>
        <SelectTrigger aria-label={t("receipt.reprintReason")}><SelectValue placeholder={t("receipt.reprintReason")} /></SelectTrigger>
        <SelectContent>
          {reasons.map(reason => <SelectItem key={reason} value={reason}>{t(`receipt.reprintReason.${reason}`)}</SelectItem>)}
        </SelectContent>
      </Select>
      {reasonCode === "other" && <Textarea aria-label={t("receipt.reprintNote")} disabled={printer.pending} value={reasonNote}
        onChange={event => setReasonNote(event.target.value)} maxLength={500} placeholder={t("receipt.reprintNote")} />}
    </>
  );
  const title = isReprint
    ? t(order.refundOfOrderId ? "receipt.refundTitle" : "receipt.title")
    : t(order.refundOfOrderId ? "orders.refundDialog.successful" : "pos.saleCompleted");
  return (
    <ReceiptPreview title={title} onClose={onClose}
      printer={printer} recordCopy={record} ready={canPrint} controls={controls}>
      <Receipt titleInDialog={isReprint} isReprint={printer.duplicate} ref={printer.ref} order={order} originalReceiptNumber={originalReceiptNumber} />
    </ReceiptPreview>
  );
}
