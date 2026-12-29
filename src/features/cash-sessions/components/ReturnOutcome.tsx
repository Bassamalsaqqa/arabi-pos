import { useI18n } from "@/i18n/I18nProvider";
import type { CollectionReturnDecision } from "@/types";

type Outcome = CollectionReturnDecision["decision"];

export function ReturnOutcome({ name, decision, onChange }: {
  name: string;
  decision?: Outcome;
  onChange: (value: Outcome) => void;
}) {
  const { t } = useI18n();
  return <>
    <legend className="mb-2 font-bold">{t("collection.outcome")}</legend>
    <div className="grid gap-2">
      {(["cancelled", "returned"] as const).map(value => (
        <label key={value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl bg-muted px-3 py-2 font-medium has-[:checked]:bg-primary-soft has-[:checked]:text-primary">
          <input type="radio" name={name} className="size-5 shrink-0 accent-primary" checked={decision === value}
            onChange={() => onChange(value)} />
          {t(`collection.${value}`)}
        </label>
      ))}
    </div>
  </>;
}
