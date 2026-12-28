import type { ReactNode } from "react";
import { LangSwitch } from "@/components/LangSwitch";
import { SunMoonSwitch } from "@/components/SunMoonSwitch";
import { useI18n } from "@/i18n/I18nProvider";
import counter from "@/assets/login-hero.jpg";

export function AccessLayout({ children, photo = false }: { children: ReactNode; photo?: boolean }) {
  const { t } = useI18n();
  return <main className="grid min-h-dvh place-items-center bg-card sm:bg-background sm:p-6 lg:p-8">
    <div className={"grid w-full min-w-0 overflow-hidden bg-card sm:rounded-2xl sm:shadow-[var(--shadow-md)] " +
      (photo ? "max-w-lg lg:max-w-[62rem] lg:grid-cols-[1.1fr_1fr]" : "max-w-lg")}>
      <div className="min-w-0 p-4 sm:p-6 lg:p-8 [overflow-wrap:anywhere]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-6">
          <div className="flex items-center gap-2 text-xl font-bold"><img src="/app-icon.svg" width="36" height="36" alt="" />{t("app.name")}</div>
          <div className="ms-auto flex"><LangSwitch className="max-sm:[&_svg]:hidden" /><SunMoonSwitch /></div>
        </div>
        {children}
      </div>
      {photo && <div className="relative hidden overflow-hidden lg:block" aria-hidden>
        <picture>
          <source media="(min-width: 1024px)" srcSet={counter} />
          {/* React 18 forwards the native lowercase attribute. */}
          <img alt="" className="absolute inset-0 size-full object-cover object-center" {...{ fetchpriority: "low" }} />
        </picture>
      </div>}
    </div>
  </main>;
}
