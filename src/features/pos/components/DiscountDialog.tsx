import { AmountInput } from "@/components/AmountInput";
import { useEffect, useState } from "react";
import { Percent, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/I18nProvider";
import type { DiscountInput, DiscountReasonCode, DiscountType } from "@/types";
import { useMoney } from "@/hooks/useMoney";
import { cents, discountAmount } from "../utils/cart";
import { readMoney } from "@/utils/numbers";

const reasons: DiscountReasonCode[] = ["promotion", "loyalty", "complaint", "damaged", "staff", "other"];

interface DiscountDialogProps {
  open: boolean;
  title: string;
  current?: DiscountInput;
  maximumFixed: number;
  onClose: () => void;
  onApply: (discount?: DiscountInput) => void;
}

export function DiscountDialog({ open, title, current, maximumFixed, onClose, onApply }: DiscountDialogProps) {
  const { locale } = useI18n();
  const money = useMoney();
  const ar = locale === "ar";
  const [type, setType] = useState<DiscountType>("fixed");
  const [value, setValue] = useState("");
  const [reasonCode, setReasonCode] = useState<DiscountReasonCode>("promotion");
  const [reasonNote, setReasonNote] = useState("");

  useEffect(() => {
    if (!open) return;
    setType(current?.type ?? "fixed");
    const saved = current ? String(current.value) : "";
    setValue(current?.type === "fixed" ? readMoney(saved)?.toFixed(2) ?? saved : saved);
    setReasonCode(current?.reasonCode ?? "promotion");
    setReasonNote(current?.reasonNote ?? "");
  }, [current, open]);

  const amount = readMoney(value) ?? 0;
  const invalid = amount <= 0 || amount >= 1e9
    || (type === "percentage" ? amount > 100 : amount > maximumFixed)
    || (reasonCode === "other" && !reasonNote.trim());

  const reduction = invalid ? 0 : discountAmount(maximumFixed, { type, value: amount, reasonCode });

  const labels = ar
    ? {
        type: "نوع الخصم", fixed: "مبلغ ثابت", percentage: "نسبة مئوية",
        value: "القيمة", reason: "سبب الخصم", note: "توضيح السبب",
        apply: "تطبيق الخصم", remove: "إزالة الخصم",
        promotion: "عرض ترويجي", loyalty: "عميل دائم", complaint: "معالجة شكوى",
        damaged: "منتج تالف", staff: "خصم موظف", other: "سبب آخر",
      }
    : {
        type: "Discount type", fixed: "Fixed amount", percentage: "Percentage",
        value: "Value", reason: "Discount reason", note: "Reason details",
        apply: "Apply discount", remove: "Remove discount",
        promotion: "Promotion", loyalty: "Loyal customer", complaint: "Complaint recovery",
        damaged: "Damaged item", staff: "Staff discount", other: "Other reason",
      };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="grid-rows-[auto_minmax(6rem,1fr)_auto]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Percent className="h-5 w-5" />{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto p-1">
          {Number.isFinite(maximumFixed) && <div className="grid gap-1 rounded-xl bg-muted p-3" aria-live="polite">
            <div className="flex flex-wrap justify-between gap-2">
              {ar ? "قبل الخصم" : "Before discount"} <bdi dir="ltr">{money(maximumFixed)}</bdi>
            </div>
            {!invalid && <div className="flex flex-wrap justify-between gap-2 font-bold">
              {ar ? "بعد الخصم" : "After discount"} <bdi dir="ltr">{money((cents(maximumFixed) - cents(reduction)) / 100)}</bdi>
            </div>}
          </div>}
          <div className="space-y-2">
            <Label htmlFor="discount-type">{labels.type}</Label>
            <Select value={type} onValueChange={(next) => setType(next as DiscountType)}>
              <SelectTrigger id="discount-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="fixed">{labels.fixed}</SelectItem>
                <SelectItem value="percentage">{labels.percentage}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="controlled-discount-value">{labels.value}</Label>
            <AmountInput
              id="controlled-discount-value"
              value={value}
              className="h-12 text-lg text-end num"
              placeholder="0"
              onValueChange={setValue}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="discount-reason">{labels.reason}</Label>
            <Select value={reasonCode} onValueChange={(next) => setReasonCode(next as DiscountReasonCode)}>
              <SelectTrigger id="discount-reason"><SelectValue /></SelectTrigger>
              <SelectContent>
                {reasons.map((reason) => <SelectItem key={reason} value={reason}>{labels[reason]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {reasonCode === "other" && (
            <div className="space-y-2">
              <Label htmlFor="controlled-discount-note">{labels.note}</Label>
              <Input
                dir="auto" id="controlled-discount-note"
                value={reasonNote}
                maxLength={500}
                onChange={(event) => setReasonNote(event.target.value)}
              />
            </div>
          )}
        </div>
        <DialogFooter className="gap-2">
          {current && (
            <Button type="button" variant="outline" className="text-destructive" onClick={() => onApply(undefined)}>
              <Trash2 className="h-4 w-4" />{labels.remove}
            </Button>
          )}
          <Button
            type="button"
            disabled={invalid}
            onClick={() => onApply({ type, value: amount, reasonCode, reasonNote: reasonNote.trim() || undefined })}
          >
            {labels.apply}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
