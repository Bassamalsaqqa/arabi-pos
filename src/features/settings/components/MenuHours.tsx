import { Plus, Trash2 } from "lucide-react";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import type { StoreOnlineMenu } from "@/types";
import { menuDays, type PatchMenu } from "@/utils/menuSettings";

type Slots = StoreOnlineMenu["schedule"][string];

export function MenuHours({ draft, patch }: { draft: StoreOnlineMenu; patch: PatchMenu }) {
  const { t } = useI18n();
  return <details className="group surface-panel min-w-0">
    <summary className="flex cursor-pointer items-center gap-2 px-4 py-4 text-lg font-semibold sm:px-6">
      {t("menu.hours")}<DisclosureIndicator />
    </summary>
    <div className="px-4 pb-2 sm:px-6">
      <p className="mb-4 text-sm text-muted-foreground">{t("menu.hoursTip", { zone: draft.timezone })}</p>
      {menuDays.map(day => {
        const name = t(`menu.${day}`);
        const slots = draft.schedule[day] ?? [];
        const set = (value: Slots) => patch({ schedule: { ...draft.schedule, [day]: value } });
        return <fieldset key={day} className="min-w-0 border-t py-4">
          <legend className="sr-only">{name}</legend>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-base">{name}</strong>
            {!slots.length && <span className="text-base text-muted-foreground">{t("menu.noHours")}</span>}
            <Button variant="outline" className="max-w-full whitespace-normal text-base" disabled={slots.length >= 4}
              aria-label={t("menu.addSlot") + " · " + name}
              onClick={() => set([...slots, { open: "09:00", close: "22:00" }])}>
              <Plus />{t("menu.addSlot")}
            </Button>
          </div>
          {slots.map((slot, index) => <div key={index}
            className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 gap-y-2 min-[480px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            {(["open", "close"] as const).map(key => {
              const label = t(key === "open" ? "menu.opens" : "menu.closes");
              return <label key={key} className="col-start-1 grid min-w-0 gap-1 text-base min-[480px]:col-auto">
                <span>{label}</span>
                <Input dir="ltr" aria-label={`${name} · ${label} ${index + 1}`} type="time" value={slot[key]}
                  className="h-11 min-w-0 px-1 tabular-nums sm:px-3"
                  onChange={e => set(slots.map((current, i) => i === index ? { ...current, [key]: e.target.value } : current))} />
              </label>;
            })}
            <Button variant="ghost" size="icon" className="col-start-2 row-span-2 row-start-1 self-center text-destructive min-[480px]:col-auto min-[480px]:row-auto min-[480px]:self-end" aria-label={`${t("menu.removeSlot")} · ${name} ${index + 1}`}
              onClick={() => set(slots.filter((_, i) => i !== index))}><Trash2 /></Button>
            {slot.close && slot.close < slot.open &&
              <p className="col-span-full text-sm font-medium text-muted-foreground">{t("menu.nextDay")}</p>}
          </div>)}
        </fieldset>;
      })}
    </div>
  </details>;
}
