import { AmountInput } from "@/components/AmountInput";
import { useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Landmark, RefreshCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMoney } from "@/hooks/useMoney";
import { signedMovement } from "@/services/drawerMovement";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import type { DrawerEventDraft } from "../movements";
import { readMoney } from "@/utils/numbers";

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
  const { locale, t } = useI18n();
  const money = useMoney();
  const arabic = locale === "ar";
  const [type, setType] = useState<DrawerEventDraft["type"]>("pay_in");
  const [draft, setDraft] = useState("");
  const amount = readMoney(draft) ?? 0;
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [reasonCode, setReasonCode] = useState("");
  const [reasonNote, setReasonNote] = useState("");

  const movement = {
    type, amount, direction: type === "correction" ? direction : undefined,
    reasonCode: reasonCode.trim(), reasonNote: reasonNote.trim() || undefined,
  };
  const signed = signedMovement(movement);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && onClose()}>
      <DialogContent className="grid-rows-[auto_minmax(6rem,1fr)_auto] [overflow-wrap:anywhere] [@media(max-height:30rem)]:grid-rows-none">
        <DialogHeader>
          <DialogTitle>{arabic ? "حركة نقدية" : "Cash movement"}</DialogTitle>
        </DialogHeader>
        <fieldset disabled={submitting} className="scroll-soft min-w-0 space-y-4 overflow-y-auto scroll-py-3 px-1 pb-2 [@media(max-height:30rem)]:overflow-visible">
          <div className="grid grid-cols-2 gap-2">
            {eventTypes.map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.value}
                  type="button"
                  variant="ghost"
                  aria-pressed={type === item.value} className="h-auto min-h-12 justify-start whitespace-normal bg-muted px-3 text-start aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                  onClick={() => setType(item.value)}
                >
                  <Icon className="h-4 w-4" />
                  {arabic ? item.ar : item.en}
                </Button>
              );
            })}
          </div>
          {type === "correction" && (
            <fieldset id="movement-direction" className="min-w-0">
              <legend className="mb-1.5 font-medium">{arabic ? "اتجاه التصحيح" : "Correction direction"}</legend>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
                {(["in", "out"] as const).map(option => (
                  <Button key={option} type="button" variant="choice" aria-pressed={direction === option}
                    onClick={() => setDirection(option)}>
                    {option === "in" ? (arabic ? "إضافة" : "Cash in") : (arabic ? "خصم" : "Cash out")}
                  </Button>
                ))}
              </div>
            </fieldset>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-amount">{arabic ? "المبلغ" : "Amount"}</Label>
            <AmountInput
              id="drawer-event-amount" required value={draft}
              className="h-14 text-end text-2xl font-bold"
              onValueChange={setDraft}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-reason">{arabic ? "السبب" : "Reason"}</Label>
            <Input
              id="drawer-event-reason" dir="auto" required maxLength={80}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value)}
              placeholder={type === "pay_in" ? (arabic ? "فكّة إضافية" : "Extra change") : undefined}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="drawer-event-note">{arabic ? "تفاصيل" : "Details"}</Label>
            <Textarea id="drawer-event-note" dir="auto" maxLength={500} value={reasonNote} onChange={(event) => setReasonNote(event.target.value)} rows={2} />
          </div>
        </fieldset>
        <DialogFooter className="flex-row flex-wrap justify-end border-t pt-3 [&>button]:w-auto max-sm:[&>button]:grow">
          {amount > 0 && <div role="status" className={`flex w-full flex-wrap items-center justify-between gap-x-2 rounded-xl px-3 py-2 font-bold ${signed < 0
            ? "bg-[hsl(var(--arabi-honey))] text-[hsl(var(--arabi-warn))]"
            : "bg-[hsl(var(--arabi-sky))] text-[hsl(var(--arabi-blue))]"}`}>
            <span>{t(signed < 0 ? "ledger.payOut" : "ledger.payIn")}</span>
            <bdi dir="ltr" className="num text-xl">{signed > 0 && "+"}{money(signed)}</bdi>
          </div>}
          <Button variant="outline" disabled={submitting} onClick={onClose}>{arabic ? "إلغاء" : "Cancel"}</Button>
          <Button
            disabled={submitting || amount <= 0 || !reasonCode.trim()}
            onClick={() => onSubmit(movement)}
          >
            {arabic ? "تسجيل الحركة" : "Record movement"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
