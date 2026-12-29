import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, X } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { StatusPill } from "@/components/StatusPill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useCatalogSave } from "@/hooks/useCatalogSave";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ModifierGroup, ModifierGroupInput, ModifierSelectionType } from "@/types";
import { localizedFields, nameDraft } from "@/utils/catalog";
import { readMoney, toWesternDigits } from "@/utils/numbers";
import { createClientId } from "@/utils/runtime";

function blank() {
  return { key: createClientId(), id: undefined as string | undefined, primary: "", secondary: "", price: "0.00" };
}

export function GroupDialog({ initial, onClose, onChanged }: {
  initial?: ModifierGroup; onClose: () => void; onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const ar = locale === "ar";
  const client = useQueryClient();
  const [name, setName] = useState(() => nameDraft(initial, locale));
  const [required, setRequired] = useState(initial ? initial.required || !!initial.minSelect : true);
  const [kind, setKind] = useState<ModifierSelectionType>(initial?.selectionType ?? "single");
  const [minimum, setMinimum] = useState(String(initial?.minSelect || 1));
  const [maximum, setMaximum] = useState(initial?.selectionType === "multiple" ? String(initial.maxSelect ?? "") : "");
  const [showTranslation, setShowTranslation] = useState(false);
  const [options, setOptions] = useState<ReturnType<typeof blank>[]>(() => initial?.options.length ?
    initial.options.map(o => ({ key: o.id, id: o.id, ...nameDraft(o, locale), price: o.priceDelta.toFixed(2) })) : [blank()]);
  const update = (index: number, changes: Partial<ReturnType<typeof blank>>) =>
    setOptions(rows => rows.map((row, i) => i === index ? { ...row, ...changes } : row));
  const min = required ? kind === "single" ? 1 : Number(minimum) : 0;
  const max = kind === "single" ? 1 : maximum ? Number(maximum) : options.length;
  const limits = Number.isInteger(min) && Number.isInteger(max) && min >= Number(required) &&
    max > 0 && min <= max && max <= options.length;
  const valid = limits && !!name.primary.trim() && options.every(o => o.primary.trim() && readMoney(o.price, true) !== null);
  const secondary = t(locale === "en" ? "catalog.arabic" : "catalog.english");
  const previewOptions = options.filter(o => o.primary.trim() || readMoney(o.price, true));
  const { submit, error, pending } = useCatalogSave(async () => {
    const input: ModifierGroupInput = {
      ...localizedFields(name, locale), version: initial?.version, selectionType: kind, required,
      minSelect: min, maxSelect: max,
      options: options.map(o => ({ id: o.id, ...localizedFields(o, locale), priceDelta: readMoney(o.price, true)! })),
    };
    try {
      return await (initial ? api.modifiers.updateGroup(initial.id, input) : api.modifiers.createGroup(input));
    } catch (reason) {
      void client.invalidateQueries({ queryKey: ["modifierGroups"] });
      throw reason;
    }
  }, onChanged);
  return <Dialog open onOpenChange={next => { if (!next && !pending) onClose(); }}>
    <DialogContent className="max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-3xl" aria-busy={pending}>
      <DialogHeader><DialogTitle>{t(initial ? "common.edit" : "modifiers.add")}</DialogTitle></DialogHeader>
      <div className="scroll-soft min-h-0 overflow-y-auto p-1">
        <fieldset className="grid min-w-0 gap-4 text-sm font-medium" disabled={pending}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1.5">{t("common.name")}
              <Input autoFocus dir="auto" value={name.primary} maxLength={120} onChange={e => setName({ ...name, primary: e.target.value })} /></label>
            <div className="grid min-w-0 gap-1.5">
              <span>{t("modifiers.selectionType")}</span>
              <div role="group" aria-label={t("modifiers.selectionType")} className="grid grid-cols-2 gap-1.5 rounded-xl bg-muted/60 p-1">
                {(["single", "multiple"] as const).map(value => (
                  <Button key={value} type="button" size="sm" variant={kind === value ? "default" : "ghost"}
                    className="min-h-10 whitespace-normal px-2" aria-pressed={kind === value} onClick={() => setKind(value)}>
                    {t(value === "single" ? "modifiers.single" : "modifiers.multiple")}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl bg-muted/40 px-3">{t("common.required")}<Switch checked={required} onCheckedChange={setRequired} /></label>
          {kind === "multiple" && <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5">{t("modifiers.min")}
              <Input dir="ltr" inputMode="numeric" maxLength={3} value={required ? minimum : "0"} disabled={!required}
                onChange={e => setMinimum(toWesternDigits(e.target.value))} /></label>
            <label className="grid gap-1.5">{t("modifiers.max")}
              <Input dir="ltr" inputMode="numeric" maxLength={3} value={maximum} placeholder={String(options.length)}
                onChange={e => setMaximum(toWesternDigits(e.target.value))} /></label>
          </div>}
          <div className="space-y-3">
            <div className="space-y-1">
              <h3 className="text-base font-bold">{t("modifiers.options")}</h3>
              <p className="font-normal text-muted-foreground">{t("modifiers.zero")}</p>
            </div>
            {options.map((option, index) => {
              const priceLabel = t("modifiers.price") + " " + (index + 1);
              return <div key={option.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px] grid-rows-[auto_auto] gap-x-2 gap-y-1.5 [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_11rem_44px]">
                <label className="row-span-2 grid min-w-0 grid-rows-subgrid"><span>{t("modifiers.option")} {index + 1}</span>
                  <Input autoFocus={!option.id && index > 0} dir="auto" value={option.primary} maxLength={120} onChange={e => update(index, { primary: e.target.value })} /></label>
                <div className="row-span-2 grid min-w-0 grid-rows-subgrid">
                  <label htmlFor={"delta-" + option.key}>{priceLabel}</label>
                  <AmountInput signed id={"delta-" + option.key} value={option.price} onValueChange={value => update(index, { price: value })} />
                </div>
                <Button type="button" size="icon" variant="ghost" className="col-start-3 row-start-2 min-h-11 min-w-11" disabled={options.length <= 1}
                  aria-label={t("common.delete") + " " + (option.primary || index + 1)} onClick={() => setOptions(rows => rows.filter(o => o.key !== option.key))}><X /></Button>
              </div>;
            })}
            <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={() => setOptions(rows => [...rows, blank()])} disabled={options.length >= 100}><Plus />{t("modifiers.addOption")}</Button>
          </div>
          <div aria-label={ar ? "معاينة الخيارات" : "Options preview"} className="space-y-2.5 rounded-2xl bg-muted/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-muted-foreground">{ar ? "معاينة كما تظهر للكاشير" : "Cashier preview"}</span>
              <div className="flex flex-wrap gap-1.5">
                <StatusPill tone={required ? "warning" : "neutral"}>{t(required ? "common.required" : "common.optional")}</StatusPill>
                <StatusPill tone="info">
                  {t(kind === "single" ? "modifiers.single" : "modifiers.multiple")}
                  {kind === "multiple" && limits && <> · <bdi dir="ltr">{min}–{max}</bdi></>}
                </StatusPill>
              </div>
            </div>
            <p className="text-base font-bold [overflow-wrap:anywhere]"><bdi>{name.primary.trim() || (ar ? "اسم المجموعة" : "Group name")}</bdi></p>
            {previewOptions.length ? <div className="flex flex-wrap gap-2">
              {previewOptions.map((option, i) => {
                const delta = readMoney(option.price, true);
                return <span key={option.key} className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl bg-card px-3 py-1.5 text-sm font-semibold">
                  <bdi className="[overflow-wrap:anywhere]">{option.primary.trim() || `${t("modifiers.option")} ${i + 1}`}</bdi>
                  {delta !== null && <bdi dir="ltr" className="num money text-muted-foreground">{delta < 0 ? "− " : delta > 0 ? "+ " : ""}{Math.abs(delta).toFixed(2)}</bdi>}
                </span>;
              })}
            </div> : <p className="text-sm font-normal text-muted-foreground">{ar ? "أضف خياراً لعرض المعاينة." : "Add an option to see the preview."}</p>}
          </div>
          <div className="rounded-2xl bg-muted/40 p-2">
            <button type="button" aria-expanded={showTranslation} onClick={() => setShowTranslation(open => !open)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-start text-base font-semibold hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
              <span>{t("modifiers.translation")}</span>
              {showTranslation ? <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            </button>
            {showTranslation && <div className="grid gap-3 px-2 pb-2 pt-2 [overflow-wrap:anywhere] sm:grid-cols-2">
              <label className="grid gap-1.5">{secondary}
                <Input dir="auto" maxLength={120} value={name.secondary} onChange={e => setName({ ...name, secondary: e.target.value })} /></label>
              {options.map((option, i) => <label key={option.key} className="grid gap-1.5">{secondary} · {option.primary || i + 1}
                <Input dir="auto" maxLength={120} value={option.secondary} onChange={e => update(i, { secondary: e.target.value })} /></label>)}
            </div>}
          </div>
        </fieldset>
      </div>
      <div className="space-y-2">
        {(error || !limits) && <p role="alert" className="rounded-xl bg-[hsl(var(--destructive-soft))] px-3 py-2 text-sm text-destructive">{error || t("modifiers.range")}</p>}
        <DialogFooter className="flex-row [&>button]:w-auto">
          <Button variant="outline" onClick={onClose} disabled={pending}>{t("common.cancel")}</Button>
          <Button className="flex-1 sm:flex-none" disabled={!valid || pending} onClick={() => submit()}>{t(pending ? "common.loading" : "common.save")}</Button>
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
