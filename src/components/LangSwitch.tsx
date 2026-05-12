import { Globe } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import "./LangSwitch.css";

interface Props {
  className?: string;
}

/**
 * Language toggle styled in the same visual family as `SunMoonSwitch`.
 * Pill container, sliding glossy circle that carries the active locale
 * code, two static side labels, color-themed background.
 */
export function LangSwitch({ className }: Props) {
  const { locale, setLocale } = useI18n();
  const isAr = locale === "ar";
  const label = isAr ? "تبديل اللغة" : "Switch language";

  return (
    <label
      className={`lang-switch ${className ?? ""}`}
      aria-label={label}
      title={isAr ? "English" : "العربية"}
    >
      <input
        type="checkbox"
        className="lang-switch__checkbox"
        checked={isAr}
        onChange={(e) => setLocale(e.target.checked ? "ar" : "en")}
        aria-label={label}
      />
      <div className="lang-switch__container">
        <span className="lang-switch__label lang-switch__label--en" aria-hidden="true">EN</span>
        <span className="lang-switch__label lang-switch__label--ar" aria-hidden="true">ع</span>
        <div className="lang-switch__circle" aria-hidden="true">
          <Globe className="lang-switch__globe" />
          {isAr ? (
            <span className="lang-switch__code lang-switch__code--ar">ع</span>
          ) : (
            <span className="lang-switch__code">EN</span>
          )}
        </div>
      </div>
    </label>
  );
}
