import { useId, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import { moneyText, quantityText, readMoney, readQuantityDraft } from "@/utils/numbers";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<typeof Input>, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (draft: string) => void;
  quantity?: boolean;
  explainMoneyError?: boolean;
  small?: boolean;
  signed?: boolean;
  wrapperClassName?: string;
};

/** The owner keeps the draft, including a trailing point or zero, until submission. */
export function AmountInput({ value, onValueChange, explainMoneyError, quantity, small = false, signed, className, wrapperClassName, ...props }: Props) {
  const { locale } = useI18n();
  const hint = useId();
  const invalid = value !== "" && (quantity ? readQuantityDraft({ text: value, small }, signed) : readMoney(value, signed)) === null;
  const ar = locale === "ar";
  const reason = quantity && /[,،٬]/.test(value)
    ? (ar ? "اكتب 12000 دون فواصل أو 12٫5 للكسر." : "Use 12000 without commas or 12.5 for a decimal.")
    : explainMoneyError && !quantity && (
    !signed && /^[-−]/.test(value) ? (ar ? "لا يمكن إدخال مبلغ سالب." : "Amount cannot be negative.") :
    /^-?\d*\.\d{3,}$/.test(value) ? (ar ? "استخدم منزلتين عشريتين كحد أقصى." : "Use at most two decimal places.") : null
  );
  const example = small ? "125" : quantity ? "1.125" : "1.05";
  return (
    <div className={cn("min-w-0", wrapperClassName)}>
      <Input
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        dir="ltr"
        value={value}
        onChange={(event) => onValueChange((quantity ? quantityText : moneyText)(event.target.value))}
        className={cn("num min-h-11 text-end aria-[invalid=true]:border-destructive", className)}
        aria-invalid={invalid || props["aria-invalid"] || false}
        aria-describedby={invalid ? hint : props["aria-describedby"]}
      />
      {invalid && (
        <p id={hint} role="alert" className="mt-1 text-sm text-destructive">
          {reason || <>{ar ? "أدخل رقماً مثل " : "Enter a number like "}<bdi>{example}</bdi></>}
        </p>
      )}
    </div>
  );
}
