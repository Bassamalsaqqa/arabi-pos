import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Landmark, RefreshCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { parseLocalizedNumber } from "@/utils/numbers";

export interface DrawerEventDraft {
  type: "pay_in" | "pay_out" | "safe_drop" | "correction";
  amount: number;
  direction?: "in" | "out";
  reasonCode: string;
  reasonNote?: string;
}

const eventTypes = [
  { value: "pay_in", ar: "إيداع نقدي", en: "Pay in", icon: ArrowDownToLine },
  { value: "pay_out", ar: "سحب نقدي", en: "Pay out", icon: ArrowUpFromLine },
  { value: "safe_drop", ar: "إيداع في الخزنة", en: "Safe drop", icon: Landmark },
  { value: "correction", ar: "تصحيح", en: "Correction", icon: RefreshCcw },
] as const;

export function DrawerEventDialog({
  open,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (draft: DrawerEventDraft) => void;
}) {
  const { locale } = useI18n();
  const arabic = locale === "ar";
  const [type, setType] = useState<DrawerEventDraft["type"]>("pay_in");
  const [amount, setAmount] = useState(0);
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [reasonCode, setReasonCode] = useState("");
  const [reasonNote, setReasonNote] = useState("");

  useEffect(() => {
    if (!open) {
      setAmount(0);
      setReasonCode("");
      setReasonNote("");
      setDirection("in");
    }
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{arabic ? "حركة نقدية" : "Cash movement"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {eventTypes.map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.value}
                  type="button"
                  variant={type === item.value ? "default" : "outline"}
                  className="h-12 justify-start"
                  onClick={() => setType(item.value)}
                >
                  <Icon className="h-4 w-4" />
                  {arabic ? item.ar : item.en}
                </Button>
              );
            })}
          </div>
          {type === "correction" && (
            <div className="space-y-1.5">
              <Label>{arabic ? "اتجاه التصحيح" : "Correction direction"}</Label>
              <Select value={direction} onValueChange={(value: "in" | "out") => setDirection(value)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="in">{arabic ? "إضافة" : "Cash in"}</SelectItem>
                  <SelectItem value="out">{arabic ? "خصم" : "Cash out"}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-amount">{arabic ? "المبلغ" : "Amount"}</Label>
            <Input
              id="drawer-event-amount"
              value={amount || ""}
              inputMode="decimal"
              className="h-14 text-end text-2xl font-bold"
              onChange={(event) => setAmount(parseLocalizedNumber(event.target.value) || 0)}
              placeholder="0"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-reason">{arabic ? "رمز السبب" : "Reason code"}</Label>
            <Input
              id="drawer-event-reason"
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value)}
              placeholder={arabic ? "مثال: مصروف صندوق" : "Example: petty cash"}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-note">{arabic ? "تفاصيل" : "Details"}</Label>
            <Textarea id="drawer-event-note" value={reasonNote} onChange={(event) => setReasonNote(event.target.value)} rows={2} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{arabic ? "إلغاء" : "Cancel"}</Button>
          <Button
            disabled={submitting || amount <= 0 || !reasonCode.trim()}
            onClick={() => onSubmit({
              type, amount, direction: type === "correction" ? direction : undefined,
              reasonCode: reasonCode.trim(), reasonNote: reasonNote.trim() || undefined,
            })}
          >
            {arabic ? "تسجيل الحركة" : "Record movement"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
