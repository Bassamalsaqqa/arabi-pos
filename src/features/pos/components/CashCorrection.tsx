import { useRef, useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";
import { lockedCashDisplay } from "../utils/cart";
import { NumericKeypad } from "./NumericKeypad";

interface CashCorrectionProps {
  legacy: boolean;
  inlineEntry: boolean;
  previous?: string;
  choice?: { previous: string; candidate: string; formatted: string };
  remainingDue: string;
  storageFailed: boolean;
  failedAmount?: string;
  canRetry: boolean;
  onResolve: (amount: string) => void;
}

export function CashCorrection({ legacy, inlineEntry, previous, choice, remainingDue, storageFailed, failedAmount, canRetry, onResolve }: CashCorrectionProps) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const [decision, setDecision] = useState<"edit" | "clear">();
  const trigger = useRef<HTMLButtonElement | null>(null);
  // A partial amount must never be published as a handback while the cashier types.
  const [amount, setAmount] = useState("");
  const value = readMoney(amount);
  const check = ar ? "تأكّد من النقد مع الزبون. لا تدفع أي مبلغ." : "Check cash with the customer. Don’t pay out any cash.";
  const correct = ar ? "صحّح المبلغ" : "Correct amount";
  const retry = failedAmount !== undefined;
  const clearing = retry ? failedAmount === "" : decision === "clear";
  const noCash = ar ? "ما استلمت نقد" : "No cash taken";
  const zero = !retry && value === 0;
  const none = <Button autoFocus={legacy && decision === "edit"} className="h-auto min-h-11 whitespace-normal" variant="outline" onClick={event => {
    if (!previous) return onResolve("");
    trigger.current = event.currentTarget;
    setDecision("clear");
  }}>{noCash}</Button>;
  return <>
    {!legacy && !retry && <div className={inlineEntry && !choice ? "till-cash-correction" : "till-cash-correction grid-cols-2"}>
      {choice && <div className="col-span-full grid grid-cols-2 gap-2" role="group" aria-labelledby="cash-choice">
        <p id="cash-choice" role="status" className="col-span-full font-semibold">
          {ar ? "كم استلمت نقدًا؟" : "How much cash did you receive?"}
        </p>
        <Button type="button" variant="outline" className="h-auto min-h-12 flex-wrap gap-y-0 whitespace-normal px-1 py-1"
          onClick={() => onResolve(choice.candidate)}>
          {ar ? "استخدم" : "Use"} <bdi className="num [overflow-wrap:anywhere]">{choice.formatted}</bdi>
        </Button>
        <Button type="button" variant="outline" className="h-auto min-h-12 flex-wrap gap-y-0 whitespace-normal px-1 py-1"
          onClick={() => onResolve(choice.previous)}>
          {ar ? "احتفظ بـ" : "Keep"} <bdi className="num [overflow-wrap:anywhere]">{previous}</bdi>
        </Button>
      </div>}
      {none}
      {!inlineEntry && <Button className="h-auto min-h-11 whitespace-normal" onClick={event => {
        trigger.current = event.currentTarget;
        setDecision("edit");
      }}>{correct}</Button>}
      {!choice && <p role="status" className="col-span-full font-medium leading-snug">{check}</p>}
      {inlineEntry && <p>{t("pos.scan.correctCash")}</p>}
    </div>}
    <AlertDialog open={legacy || !!decision || retry} onOpenChange={open => {
      if (open || retry) return;
      // The legacy check stays open. Cancel only backs out of the clearing step.
      if (legacy) {
        if (clearing) setDecision("edit");
        return;
      }
      setDecision(undefined);
      setAmount("");
    }}>
      <AlertDialogContent className="till-correction max-h-[96dvh] overflow-y-auto p-4"
        onCloseAutoFocus={event => {
          if (trigger.current?.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}>
        <AlertDialogTitle>{clearing || legacy ? (ar ? "تأكّد من النقد" : "Check the cash") : correct}</AlertDialogTitle>
        <AlertDialogDescription className="text-base text-foreground">
          {previous && <span className="mb-2 grid gap-1 [overflow-wrap:anywhere]">
            <span>{t("pos.saleDue")} <bdi className="num font-bold">{remainingDue}</bdi></span>
            <span>{ar ? "المبلغ السابق للمراجعة فقط" : "Previous entry for reference only"} <bdi className="num font-bold">{previous}</bdi></span>
          </span>}
          {check}
          {clearing && !retry && <span className="mt-2 block font-semibold">{ar
            ? "متأكّد إنك ما استلمت نقد؟ رح ينمسح المبلغ السابق."
            : "Are you sure you took no cash? This clears the previous entry."}</span>}
        </AlertDialogDescription>
        {storageFailed && <p role="alert" className="text-destructive">{t("pos.storageFailed")}{" "}
          {t("pos.keepCashOpen")}</p>}
        {clearing && retry && <p className="text-lg font-semibold">{noCash}</p>}
        {!clearing && <div className="grid gap-2">
          <label htmlFor="corrected-cash">{ar ? "المبلغ اللي استلمته نقدًا" : "Cash actually received"}</label>
          <div className="flex items-start gap-2">
            <AmountInput id="corrected-cash" wrapperClassName="flex-1" className="h-12 text-xl" value={retry ? lockedCashDisplay(failedAmount) : amount}
              aria-describedby={zero ? "cash-zero" : undefined}
              readOnly={retry} onValueChange={setAmount} />
            {!retry && <NumericKeypad value={amount} onChange={setAmount} />}
          </div>
          {zero && <p role="status" id="cash-zero">{ar
            ? `أدخل مبلغ أكبر من صفر. إذا ما استلمت نقد، اختار ${legacy ? "" : "«إلغاء» وبعدين "}«${noCash}».`
            : `Enter an amount above zero. If you took no cash, choose ${legacy ? "" : "Cancel, then "}“${noCash}”.`}</p>}
        </div>}
        {retry ? <Button className="min-h-12" disabled={!canRetry} onClick={() => onResolve(failedAmount)}>
          {t("common.retry")}
        </Button> : <div className="grid grid-cols-2 gap-2">
          {legacy && !clearing ? none : <AlertDialogCancel autoFocus={legacy} className="mt-0 min-h-11">{t("common.cancel")}</AlertDialogCancel>}
          {clearing ? <Button className="min-h-12 whitespace-normal" onClick={() => onResolve("")}>
            {ar ? "أكّد عدم استلام نقد" : "Confirm no cash"}
          </Button> : <Button className="min-h-12 whitespace-normal" disabled={!value} onClick={() => onResolve(amount)}>
            {ar ? "أكّد المبلغ" : "Confirm amount"}
          </Button>}
        </div>}
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
