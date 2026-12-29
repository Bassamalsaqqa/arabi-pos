import { Children, isValidElement, useId, useRef, useState, type ComponentProps } from "react";
import { Check, ListFilter, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { searchKey } from "@/utils/searchKey";
import { usePlatform } from "../usePlatform";

type ChoiceProps = ComponentProps<"select"> & { label: string; segments?: boolean };

export function PlatformChoice({ id, label, children, value, segments, ...props }: ChoiceProps) {
  const fallbackId = useId();
  const field = id ?? fallbackId;
  const control = useRef<HTMLSelectElement>(null);
  const { t, text } = usePlatform();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<ComponentProps<"option">>(child) || child.props.disabled) return [];
    return [{ value: String(child.props.value), name: Children.toArray(child.props.children).join("") }];
  });
  const tiles = segments && options.length >= 2 && options.length <= 4;
  const searchable = options.length > 4 && !props.disabled;
  const term = searchKey(query);
  const matches = term ? options.filter(option => searchKey(option.name).includes(term)) : options;
  function choose(next: string) {
    // Retain native validity, fieldset locks and the existing change handler.
    const select = control.current;
    if (!select || select.matches(":disabled")) return;
    select.value = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    setQuery("");
    setOpen(false);
  }
  const buttons = (tiles || open) && matches.map(option => <button key={option.value} type="button" disabled={props.disabled}
    aria-pressed={option.value === value} className="platform-option" onClick={() => choose(option.value)}>
    <bdi>{option.name}</bdi>{option.value === value && <Check aria-hidden className="size-4 shrink-0" />}
  </button>);
  return <div className="grid min-w-0 content-start gap-1.5">
    <Label htmlFor={field}>{label}</Label>
    <div className="flex min-w-0 items-center gap-2">
      <div className="relative flex min-w-0 flex-1 items-center">
        <select ref={control} {...props} value={value} id={field} tabIndex={tiles ? -1 : undefined}
          className={tiles ? "sr-only peer" : "form-control h-12 w-full min-w-0 cursor-pointer appearance-none truncate px-3 pe-10"}>
          {children}
        </select>
        {tiles ? <div role="group" aria-label={t("pos.chooseAccount") + " · " + label} className="flex w-full flex-wrap gap-2 rounded-xl peer-focus:ring-2 peer-focus:ring-ring">
          {buttons}
        </div> : <ListFilter aria-hidden className="pointer-events-none absolute end-3 size-5 text-primary" />}
      </div>
      {searchable && <Sheet open={open} onOpenChange={next => { setQuery(""); setOpen(next); }}>
        <SheetTrigger asChild>
          <Button type="button" size="icon" className="shrink-0" variant="outline" aria-label={t("common.search") + " · " + label}>
            <Search aria-hidden />
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" className="platform-sheet" aria-describedby={undefined}>
          <SheetHeader className="pe-10"><SheetTitle>{label}</SheetTitle></SheetHeader>
          <Input type="search" dir="auto" aria-label={t("common.search")} value={query}
            onChange={event => setQuery(event.target.value)} />
          <p role="status">{matches.length ? `${label} · ${matches.length}` : text("none")}</p>
          <div className="grid gap-2 overflow-y-auto p-1.5">{buttons}</div>
        </SheetContent>
      </Sheet>}
    </div>
  </div>;
}
