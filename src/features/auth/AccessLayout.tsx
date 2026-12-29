import type { ReactNode } from "react";
import { LangSwitch } from "@/components/LangSwitch";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { useI18n } from "@/i18n/I18nProvider";
import { useColorMode } from "@/app/ColorModeProvider";

export function AccessLayout({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const { resolved } = useColorMode();
  return <main className="grid min-h-dvh place-items-center bg-card sm:bg-background sm:p-6">
    <div className="w-full min-w-0 max-w-lg bg-card p-4 [overflow-wrap:anywhere] sm:rounded-3xl sm:p-8 sm:shadow-[var(--shadow-md)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
        <img className="h-12 w-28 object-contain sm:h-16 sm:w-36"
          src={`/brand/${locale.toUpperCase()}-${resolved === "dark" ? "reverse" : "standard"}.svg`}
          alt={locale === "ar" ? "عربي" : "Arabi POS"} />
        <div className="flex"><LangSwitch className="max-sm:[&_svg]:hidden" /><SunMoonSwitch /></div>
      </div>
      {children}
    </div>
  </main>;
}
