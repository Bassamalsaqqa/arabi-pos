import { useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";
import { NumericKeypad } from "./NumericKeypad";

interface CashCorrectionProps {
  legacy: boolean;
  storageFailed: boolean;
  failedAmount?: string;
  canRetry: boolean;
  onResolve: (amount: string) => void;
}

export function CashCorrection({ legacy, storageFailed, failedAmount, canRetry, onResolve }: CashCorrectionProps) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const [editing, setEditing] = useState(false);
  // A partial amount must never be published as a handback while the cashier types.
  const [amount, setAmount] = useState("");
  const check = ar ? "تأكّد من النقد مع الزبون. لا تدفع أي مبلغ." : "Check the cash with the customer. Don’t pay out any cash.";
  const correct = ar ? "صحّح المبلغ" : "Correct amount";
  const retry = failedAmount !== undefined;
  const noCash = ar ? "ما استلمت نقد" : "No cash taken";
  const none = <Button className="h-auto min-h-11 whitespace-normal" variant="outline" onClick={() => onResolve("")}>
    {noCash}
  </Button>;
  return <>
    {!legacy && !retry && <div className="grid grid-cols-2 gap-2">
      <p role="status" className="col-span-full font-medium">{check}</p>
      {none}
      <Button className="h-auto min-h-11 whitespace-normal" onClick={() => setEditing(true)}>{correct}</Button>
    </div>}
    <AlertDialog open={legacy || editing || retry} onOpenChange={open => {
      if (retry) return;
      setEditing(open);
      if (!open) setAmount("");
    }}>
      <AlertDialogContent className="max-h-[96dvh] overflow-y-auto p-4">
        <AlertDialogTitle>{legacy ? (ar ? "تأكّد من النقد" : "Check the cash") : correct}</AlertDialogTitle>
        <AlertDialogDescription className="text-base">{check}</AlertDialogDescription>
        {storageFailed && <p role="alert" className="text-destructive">{t("pos.storageFailed")}{" "}
          {ar ? "خلّي الصفحة مفتوحة وحاول مرة أخرى." : "Keep this tab open and try again."}</p>}
        {failedAmount === "" ? <p className="text-lg font-semibold">{noCash}</p> : <div className="grid gap-2">
          <label htmlFor="corrected-cash">{ar ? "المبلغ اللي استلمته نقدًا" : "Cash actually received"}</label>
          <div className="flex items-start gap-2">
            <AmountInput id="corrected-cash" wrapperClassName="flex-1" className="h-12 text-xl" value={failedAmount ?? amount}
              readOnly={retry} onValueChange={setAmount} />
            {!retry && <NumericKeypad value={amount} onChange={setAmount} />}
          </div>
        </div>}
        {retry ? <Button className="min-h-12" disabled={!canRetry} onClick={() => onResolve(failedAmount)}>
          {t("common.retry")}
        </Button> : <div className="grid grid-cols-2 gap-2">
          {legacy ? none : <AlertDialogCancel className="mt-0 min-h-11">{t("common.cancel")}</AlertDialogCancel>}
          <Button className="h-auto min-h-12 whitespace-normal" disabled={!readMoney(amount)} onClick={() => onResolve(amount)}>
            {ar ? "أكّد المبلغ" : "Confirm amount"}
          </Button>
        </div>}
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
