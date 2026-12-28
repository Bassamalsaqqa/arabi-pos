import { useI18n } from "@/i18n/I18nProvider";
import { isRangeValid, type DateRange, type Period } from "@/utils/storeTime";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function BusinessDates({ period, options, range, onChange, onPeriod }: {
  period: Period;
  options: Period[];
  range: DateRange;
  onChange: (range: DateRange) => void;
  onPeriod: (period: Period) => void;
}) {
  const { t } = useI18n();
  return <div className="flex flex-wrap items-center gap-2">
    <div className="inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
      {options.map(key => <Button type="button" key={key} aria-pressed={period === key} variant="choice" size="sm"
        onClick={() => onPeriod(key)}
        className="grow px-2.5">
        {t(key === "today" ? "common.today" : key === "all" ? "history.all" : `dates.${key}`)}
      </Button>)}
    </div>
    {period === "custom" && <>
      <div className="grid max-w-full grow grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2 sm:grow-0 sm:grid-cols-2">
        {(["from", "to"] as const).map(key => <label key={key} className="block min-w-0 font-medium">
          <span>{t(`dates.${key}`)}</span>
          <Input type="date" value={range[key]} className="mt-1 min-w-0" dir="ltr"
            onChange={event => onChange({ ...range, [key]: event.target.value })} />
        </label>)}
      </div>
      {!isRangeValid(range) && <p className="basis-full text-sm font-medium text-destructive" role="alert">{t("dates.invalid")}</p>}
    </>}
  </div>;
}
