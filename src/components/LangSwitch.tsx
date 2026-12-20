import { Languages } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function LangSwitch({ className }: { className?: string }) {
  const { locale, setLocale } = useI18n();
  const next = locale === "ar" ? "en" : "ar";
  return (
    <Button type="button" variant="ghost" className={cn("h-11 gap-1.5 px-2", className)}
      lang={next} onClick={() => setLocale(next)}>
      <Languages aria-hidden />
      {next === "ar" ? "العربية" : "English"}
    </Button>
  );
}
