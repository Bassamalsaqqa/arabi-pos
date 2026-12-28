import { useEffect, useState } from "react";
import { Calculator, Delete } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";

interface NumericKeypadProps {
  value: string;
  onChange: (next: string) => void;
  /** Allow a decimal separator. Defaults to true (cash, discount). */
  allowDecimal?: boolean;
  /** Optional aria-label for the trigger button. */
  triggerLabel?: string;
  /** Visual size of the trigger. Defaults to "icon". */
  triggerClassName?: string;
  disabled?: boolean;
}

export function NumericKeypad({
  value,
  onChange,
  allowDecimal = true,
  triggerLabel,
  triggerClassName,
  disabled,
}: NumericKeypadProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const ar = locale === "ar";

  // A failed write can disable the keypad mid-entry. Retry must not reopen it.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const edit = (next: string) => {
    setError("");
    onChange(next);
  };
  const append = (next: string) => {
    if (readMoney(next) !== null) return edit(next);
    if (next.endsWith(".") && value.includes(".")) setError(ar ? "فاصلة واحدة" : "One point");
    else if (/\.\d{3,}$/.test(next)) setError(ar ? "منزلتين فقط" : "2 decimals");
    else setError(ar ? "راجع الرقم" : "Check entry");
  };
  const pressDigit = (digit: string) => append(value === "0" ? digit : value + digit);
  const pressDecimal = () => {
    if (allowDecimal) append((value || "0") + ".");
  };

  return (
    <Dialog open={open && !disabled} onOpenChange={next => { setError(""); setOpen(next); }}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={disabled}
          aria-label={triggerLabel ?? t("pos.keypad.open")}
          className={cn("size-11 shrink-0", triggerClassName)}
        >
          <Calculator className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      {/* A label-sized column can lose a fractional pixel in WebKit after rotation.
          Scale Clear and Done with the text size instead of the font's glyph widths. */}
      <DialogContent className="max-w-sm gap-2 p-3 sm:p-3 [@media(max-height:440px)]:grid-cols-[minmax(0,1fr)_4.5rem] [@media(max-height:440px)]:p-2">
        <div className="col-span-full flex min-h-10 flex-wrap items-center justify-between gap-x-2 pe-12">
          {/* Even the reduced-motion duration can leave the restored title one
              character wide for a frame, moving the keys under a second tap. */}
          <DialogTitle className={cn("transition-none", error ? "sr-only" : "flex-1 text-base leading-tight")}>
            {t("pos.keypad.title")}
          </DialogTitle>
          {error && <p role="alert" className="flex-1 text-sm font-semibold leading-tight text-destructive">
            {error}
            <span className="block">
              <span aria-hidden>⌫</span><span className="sr-only">{t("pos.keypad.backspace")}</span>{" "}
              {ar ? "للتعديل" : "to edit"}
            </span>
          </p>}
          <output dir="ltr" className="num min-w-[5ch] text-end text-2xl font-bold [overflow-wrap:anywhere]">{value || "0"}</output>
        </div>

        <div dir="ltr" className="grid grid-cols-3 gap-2 [@media(max-height:440px)]:gap-1">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => (
            <KeypadKey key={digit} aria={digit} onClick={() => pressDigit(digit)}>
              <span className="num">{digit}</span>
            </KeypadKey>
          ))}
          <KeypadKey aria={t("pos.keypad.decimal")} onClick={pressDecimal} disabled={!allowDecimal}>
            <span className="num">.</span>
          </KeypadKey>
          <KeypadKey aria="0" onClick={() => pressDigit("0")}>
            <span className="num">0</span>
          </KeypadKey>
          <KeypadKey aria={t("pos.keypad.backspace")} onClick={() => edit(value.slice(0, -1))} variant="secondary">
            <Delete className="h-5 w-5" />
          </KeypadKey>
        </div>

        <div className="grid grid-cols-2 gap-2 [@media(max-height:440px)]:grid-cols-1">
          <Button type="button" variant="outline" onClick={() => edit("")} className="px-2">
            {t("pos.keypad.clear")}
          </Button>
          <Button type="button" onClick={() => setOpen(false)} className="px-2">
            {t("pos.keypad.done")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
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
        "h-[clamp(44px,14dvh,3.5rem)] touch-manipulation rounded-xl border text-2xl font-bold flex items-center justify-center transition-colors",
        "active:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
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
