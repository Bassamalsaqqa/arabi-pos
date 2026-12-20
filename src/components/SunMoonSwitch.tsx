import { Moon, Sun } from "lucide-react";
import { useColorMode } from "@/app/ColorModeProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function SunMoonSwitch({ className }: { className?: string }) {
  const { resolved, setMode } = useColorMode();
  const { t } = useI18n();
  const dark = resolved === "dark";
  return (
    <Button type="button" variant="ghost" size="icon" className={cn("size-11", className)}
      aria-label={t("theme.toggle")} aria-pressed={dark} title={t("theme.toggle")}
      onClick={() => setMode(dark ? "light" : "dark")}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}
