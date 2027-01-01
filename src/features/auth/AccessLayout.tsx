import { StitchBorder } from "@/components/StitchBorder";
import type { ReactNode } from "react";
import { LangSwitch } from "@/components/LangSwitch";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { useI18n } from "@/i18n/I18nProvider";
import { useColorMode } from "@/app/ColorModeProvider";

export function AccessHeader({ login = false }: { login?: boolean }) {
  const { locale } = useI18n();
  const { resolved } = useColorMode();
  return <div className={login
    ? "mb-4 flex flex-wrap items-center justify-between gap-y-2 max-sm:border-b max-sm:pb-3 sm:mb-5"
    : "mb-3 flex flex-wrap items-center justify-between gap-1"}>
    <img width={locale === "ar" ? 310 : 520} height={136}
      className={login ? "h-[44px] w-auto max-w-[42%] object-contain sm:h-[48px]" : "h-12 w-28 object-contain sm:h-16 sm:w-36"}
      src={`/brand/${locale.toUpperCase()}-${resolved === "dark" ? "reverse" : "standard"}.svg`}
      alt={locale === "ar" ? "عربي" : "Arabi POS"} />
    <div className={login ? "flex max-w-full flex-wrap items-center" : "flex"}>
      <LangSwitch className="max-sm:[&_svg]:hidden" />
      <SunMoonSwitch />
    </div>
  </div>;
}

export function AccessLayout({ children }: { children: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center bg-card sm:bg-background sm:p-6">
    <div className="w-full min-w-0 max-w-lg bg-card p-4 [overflow-wrap:anywhere] sm:rounded-3xl sm:p-8 sm:shadow-[var(--shadow-md)]">
      <AccessHeader />
      <div className="mb-3 flex justify-center"><StitchBorder /></div>
      {children}
    </div>
  </main>;
}
