import { useState } from "react";
import { Calculator, Delete } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";

interface NumericKeypadProps {
  /** Current numeric value (0 means empty for display). */
  value: number;
  /** Called whenever the keypad mutates the value. Reuses existing onChange handlers. */
  onChange: (next: number) => void;
  /** Allow a decimal separator. Defaults to true (cash, discount). */
  allowDecimal?: boolean;
  /** Optional aria-label for the trigger button. */
  triggerLabel?: string;
  /** Visual size of the trigger. Defaults to "icon". */
  triggerClassName?: string;
}

/**
 * Touch-friendly numeric keypad rendered inside a Popover. Mutates value
 * through the provided onChange callback only — no direct DOM access.
 */
export function NumericKeypad({
  value,
  onChange,
  allowDecimal = true,
  triggerLabel,
  triggerClassName,
}: NumericKeypadProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  // Keep the editable display as a string so trailing "." and "0" are preserved.
  const [draft, setDraft] = useState<string>(() => (value ? String(value) : ""));

  const sync = (next: string) => {
    setDraft(next);
    const parsed = next === "" || next === "." ? 0 : Number(next);
    if (!Number.isNaN(parsed)) onChange(parsed);
  };

  const pressDigit = (d: string) => {
    if (draft === "0") sync(d);
    else sync(draft + d);
  };
  const pressDecimal = () => {
    if (!allowDecimal) return;
    if (draft.includes(".")) return;
    sync(draft === "" ? "0." : draft + ".");
  };
  const pressBackspace = () => sync(draft.slice(0, -1));
  const pressClear = () => sync("");

  // Re-sync local draft whenever the popover (re)opens, in case external value changed.
  const handleOpenChange = (next: boolean) => {
    if (next) setDraft(value ? String(value) : "");
    setOpen(next);
  };

  const keys: Array<{ label: string; onClick: () => void; aria: string; variant?: "secondary" }> = [
    { label: "1", onClick: () => pressDigit("1"), aria: "1" },
    { label: "2", onClick: () => pressDigit("2"), aria: "2" },
    { label: "3", onClick: () => pressDigit("3"), aria: "3" },
    { label: "4", onClick: () => pressDigit("4"), aria: "4" },
    { label: "5", onClick: () => pressDigit("5"), aria: "5" },
    { label: "6", onClick: () => pressDigit("6"), aria: "6" },
    { label: "7", onClick: () => pressDigit("7"), aria: "7" },
    { label: "8", onClick: () => pressDigit("8"), aria: "8" },
    { label: "9", onClick: () => pressDigit("9"), aria: "9" },
  ];

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={triggerLabel ?? t("pos.keypad.open")}
          className={cn("h-10 w-10 shrink-0", triggerClassName)}
        >
          <Calculator className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3" align="end">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">{t("pos.keypad.title")}</span>
            <span className="text-lg font-bold num tabular-nums">{draft || "0"}</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {keys.map((k) => (
              <KeypadKey key={k.aria} aria={k.aria} onClick={k.onClick}>
                <span className="num">{k.label}</span>
              </KeypadKey>
            ))}

            <KeypadKey aria={t("pos.keypad.decimal")} onClick={pressDecimal} disabled={!allowDecimal}>
              <span className="num">.</span>
            </KeypadKey>
            <KeypadKey aria="0" onClick={() => pressDigit("0")}>
              <span className="num">0</span>
            </KeypadKey>
            <KeypadKey aria={t("pos.keypad.backspace")} onClick={pressBackspace} variant="secondary">
              <Delete className="h-5 w-5" />
            </KeypadKey>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={pressClear} className="h-11">
              {t("pos.keypad.clear")}
            </Button>
            <Button type="button" onClick={() => setOpen(false)} className="h-11">
              {t("pos.keypad.done")}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function KeypadKey({
  children,
  onClick,
  aria,
  disabled,
  variant,
}: {
  children: React.ReactNode;
  onClick: () => void;
  aria: string;
  disabled?: boolean;
  variant?: "secondary";
}) {
  return (
    <button
      type="button"
      aria-label={aria}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "h-14 rounded-xl border text-2xl font-bold flex items-center justify-center transition-all",
        "active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        "disabled:opacity-40 disabled:cursor-not-allowed",
        variant === "secondary"
          ? "bg-muted text-foreground hover:bg-muted/80"
          : "bg-card hover:border-primary hover:bg-primary-soft/50",
      )}
    >
      {children}
    </button>
  );
}
