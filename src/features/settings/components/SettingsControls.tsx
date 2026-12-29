import { useId, type ReactNode } from "react";
import { ChoiceSearch } from "@/components/ui/choice-search";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { StoreSettings } from "@/types";

export type Editor = {
  settings: StoreSettings;
  patch: <K extends keyof StoreSettings>(section: K, change: Partial<StoreSettings[K]>) => void;
};

export function Field({ label, children, hint, className }: {
  label: string;
  children: (id: string) => ReactNode;
  hint?: string;
  className?: string;
}) {
  const id = useId();
  return <div className={`grid min-w-0 content-start gap-1.5 ${className ?? ""}`}>
    <Label htmlFor={id} className="text-base leading-snug">{label}</Label>
    {children(id)}
    {hint && <p id={id + "-hint"} className="text-sm text-muted-foreground">{hint}</p>}
  </div>;
}

export function Choice<T extends string>({ label, value, options, onChange, hint, disabled, ltr }: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  hint?: string;
  disabled?: boolean;
  ltr?: boolean;
}) {
  if (!disabled && options.length >= 2 && options.length <= 4) {
    return <fieldset className="min-w-0">
      <legend className="mb-1.5 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1 rounded-2xl bg-muted p-1">
        {options.map(([key, name]) => <button key={key} type="button" aria-pressed={value === key}
          className="min-h-11 flex-auto rounded-md px-2 font-semibold aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm"
          onClick={() => onChange(key)}><bdi>{name}</bdi></button>)}
      </div>
      {hint && <p className="mt-1.5 text-sm text-muted-foreground">{hint}</p>}
    </fieldset>;
  }
  return <Field label={label} hint={hint}>{id =>
    <div className="flex min-w-0 items-center gap-2">
    <Select value={value} disabled={disabled} onValueChange={next => onChange(next as T)}>
      <SelectTrigger id={id} aria-label={label} aria-describedby={hint ? id + "-hint" : undefined}
        dir={ltr ? "ltr" : undefined} className="h-auto min-h-11 text-base [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(([key, name]) => <SelectItem key={key} value={key} className="min-h-11 text-base"><bdi>{name}</bdi></SelectItem>)}
      </SelectContent>
    </Select>
    {!disabled && options.length > 4 && <ChoiceSearch label={label} value={value}
      options={options.map(([key, name]) => ({ value: key, name }))} onChange={next => onChange(next as T)} />}
    </div>}
  </Field>;
}

export function SettingToggle({ label, hint, checked, onChange, icon, disabled }: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="flex min-h-12 items-center gap-3">
    {icon}
    <Label htmlFor={id} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-1 py-3 text-base leading-snug cursor-pointer">
      {label}
      {hint && <span id={id + "-hint"} className="text-sm font-normal text-muted-foreground">{hint}</span>}
    </Label>
    <Switch id={id} aria-label={label} aria-describedby={hint ? id + "-hint" : undefined}
      disabled={disabled} checked={checked} onCheckedChange={onChange} />
  </div>;
}
