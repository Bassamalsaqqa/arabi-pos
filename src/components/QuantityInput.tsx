import { useId, type ComponentProps } from "react";
import { AmountInput } from "@/components/AmountInput";
import { NativeSelect } from "@/components/ui/native-select";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import type { ProductUnit } from "@/types";
import { measuredUnit, metricLabel, quantityDraft, readQuantityDraft, type QuantityDraft } from "@/utils/numbers";

type Props = Omit<ComponentProps<typeof AmountInput>, "value" | "quantity" | "small" | "onValueChange"> & {
  unit?: ProductUnit;
  label: string;
  nameDetail?: string;
  showConversion?: boolean;
  value: QuantityDraft;
  onValueChange: (draft: QuantityDraft) => void;
};

/** Keep raw input until the operator explicitly changes units. Switching never rounds an invalid draft. */
export function QuantityInput({ label, nameDetail, showConversion, unit, value, onValueChange, wrapperClassName, ...props }: Props) {
  const { t, locale } = useI18n();
  const id = useId();
  const measured = measuredUnit(unit);
  const suffix = measured ? metricLabel(unit, value.small, locale) : unit ? t(`products.unit.${unit}`) : "";
  const amount = readQuantityDraft(value, props.signed);
  const conversion = showConversion && measured && amount != null
    ? quantityDraft(unit, amount, !value.small) : null;
  return <div className={cn("min-w-0 space-y-1", wrapperClassName)}>
    <label htmlFor={props.id ?? id} className="block font-medium">
      {label}{!measured && suffix && " · " + suffix}
    </label>
    <div className="flex flex-wrap items-start gap-1">
      <AmountInput {...props} id={props.id ?? id} quantity small={value.small} wrapperClassName="min-w-[4.5rem] flex-1"
        aria-describedby={conversion ? id + "-conversion" : props["aria-describedby"]}
        value={value.text} onValueChange={text => onValueChange({ ...value, text })}
        aria-label={props["aria-label"] ?? [label, nameDetail, suffix].filter(Boolean).join(" · ")} />
      {measured && <NativeSelect className="w-auto min-w-14 px-1 font-semibold" value={value.small ? "small" : "base"}
        aria-label={[t("products.unit"), label, nameDetail].filter(Boolean).join(" · ")}
        disabled={props.disabled || (!!value.text && amount == null)}
        onChange={event => onValueChange(quantityDraft(unit, amount ?? undefined, event.target.value === "small"))}>
        <option value="small">{metricLabel(unit, true, locale)}</option>
        <option value="base">{metricLabel(unit, false, locale)}</option>
      </NativeSelect>}
    </div>
    {conversion && <div id={id + "-conversion"} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
      <span aria-hidden="true">= </span><bdi dir="ltr">{conversion.text} {metricLabel(unit, conversion.small, locale)}</bdi>
    </div>}
  </div>;
}
