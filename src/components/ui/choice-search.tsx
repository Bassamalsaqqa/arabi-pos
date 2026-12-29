import { useState } from "react";
import { Check, Search } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { searchKey } from "@/utils/searchKey";
import { Button } from "./button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "./dialog";
import { Input } from "./input";

type Option = { value: string; name: string };

export function ChoiceSearch({ label, options, value, onChange }: {
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (next: string) => void;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const term = searchKey(query);
  const matches = term ? options.filter(option => searchKey(option.name).includes(term)) : options;
  return <Dialog open={open} onOpenChange={next => { setQuery(""); setOpen(next); }}>
    <DialogTrigger asChild>
      <Button type="button" size="icon" className="shrink-0" variant="outline" aria-label={t("common.search") + " · " + label}>
        <Search aria-hidden />
      </Button>
    </DialogTrigger>
    <DialogContent className="grid-rows-[auto_auto_auto_minmax(44px,1fr)]">
      <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
      <Input type="search" dir="auto" aria-label={t("common.search")} placeholder={t("common.search")}
        value={query} onChange={event => setQuery(event.target.value)} />
      <p role="status">{matches.length ? label + " · " + matches.length : locale === "ar" ? "لا توجد نتائج" : "No results"}</p>
      <div className="grid gap-2 overflow-y-auto p-1.5">
        {matches.map(option => <button type="button" key={option.value} aria-pressed={option.value === value}
          className="flex min-h-12 items-center justify-between gap-2 rounded-md bg-muted p-3 text-start aria-pressed:bg-primary-soft aria-pressed:text-primary"
          onClick={() => { onChange(option.value); setOpen(false); setQuery(""); }}>
          <bdi>{option.name}</bdi>{option.value === value && <Check aria-hidden className="size-5 shrink-0" />}
        </button>)}
      </div>
    </DialogContent>
  </Dialog>;
}
