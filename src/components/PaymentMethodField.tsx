import type { ExpensePaymentMethod } from "@/types";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";

export function PaymentMethodField<T extends ExpensePaymentMethod>({ methods, value, onChange }: {
  methods: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="text-sm font-medium">{t("expenses.method")}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(4.7rem,1fr))] gap-1 rounded-xl bg-muted p-1">
        {methods.map(method => <Button key={method} type="button" aria-pressed={value === method} onClick={() => onChange(method)}
          className="whitespace-normal px-1.5" variant={value === method ? "outline" : "ghost"}>
          {t(`expenses.method.${method as ExpensePaymentMethod}`)}
        </Button>)}
      </div>
    </fieldset>
  );
}
