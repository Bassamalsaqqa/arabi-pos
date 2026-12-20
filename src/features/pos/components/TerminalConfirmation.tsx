import type { TerminalState } from "../types";
import { useId } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export function TerminalConfirmation({ value, amount, onChange, refund = false, reversal = false }: {
  value: TerminalState;
  amount: string;
  onChange: (value: TerminalState) => void;
  refund?: boolean;
  reversal?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <fieldset className="space-y-2 rounded-xl border p-3">
      <legend className="px-1 text-sm font-semibold">{t("pos.card.terminalTitle")}</legend>
      <p className="text-sm text-muted-foreground">{t("pos.terminalUnknown")}</p>
      <Label htmlFor={id} className="block">{t("pos.terminalRef")}</Label>
      <Input id={id} maxLength={80} autoComplete="off" dir="ltr" value={value.terminalReference}
        onChange={event => onChange({ terminalConfirmed: false, terminalReference: event.target.value })} />
      <Label className="flex min-h-11 cursor-pointer items-center gap-3 leading-6">
        <Checkbox className="size-5 shrink-0" checked={value.terminalConfirmed}
          onCheckedChange={checked => onChange({ ...value, terminalConfirmed: checked === true })} />
        <span>{t(reversal ? "history.terminalVoid" : refund ? "pos.terminalRefunded" : "pos.terminalApproved")}
          {" "}<bdi className="num inline-block font-bold">{amount}</bdi>
        </span>
      </Label>
    </fieldset>
  );
}
