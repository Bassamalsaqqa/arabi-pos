import type { BranchInput, StarterPreset } from "@/types/platform";
import { toWesternDigits } from "@/utils/numbers";
import { usePlatform } from "../usePlatform";
import { Choice, Field } from "./Fields";

export function BranchFields({ value, update, initial, allowSamples }: {
  value: BranchInput; update: (input: BranchInput) => void; initial?: string; allowSamples?: boolean;
}) {
  const { text, t } = usePlatform();
  const sample = initial === undefined && value.preset !== "blank" ? value.preset : undefined;
  return <>
    <Field id="branchName" label={text("branchName")} required={initial === undefined} maxLength={160}
      value={value.name} placeholder={initial} hint={initial ? text("receiptName") : undefined} onChange={e => update({ ...value, name: e.target.value })} />
    <Field id="businessType" label={text("type")} maxLength={80} value={value.businessType ?? ""}
      onChange={e => update({ ...value, businessType: e.target.value })} />
    <Field id="branchPhone" label={t("common.phone")} type="tel" dir="ltr" maxLength={40}
      value={value.phone ?? ""} onChange={e => update({ ...value, phone: toWesternDigits(e.target.value) })} />
    <Field id="branchAddress" label={t("admin.address")} maxLength={255} value={value.address ?? ""}
      onChange={e => update({ ...value, address: e.target.value })} />
    {allowSamples && <Choice id="preset" label={text("preset")} value={value.preset ?? "blank"}
      onChange={e => update({ ...value, preset: e.target.value as StarterPreset })}>
      {(["blank", "market", "cafe", "bakery"] as const).map(key => <option key={key} value={key}>{text(key)}</option>)}
    </Choice>}
    {sample && <p role="status" className="self-end text-sm font-medium">
      {!allowSamples && text(sample) + " · "}{text(`${sample}Stock`)}
    </p>}
    {initial === undefined && !allowSamples && !sample && <p className="text-sm font-medium">{text("startsEmpty")}</p>}
  </>;
}
