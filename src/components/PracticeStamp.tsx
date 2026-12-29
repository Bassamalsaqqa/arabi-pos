import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";

/** Keep the label inside the thermal print area on originals and copies. */
export function PracticeStamp() {
  const { tenant } = useAuth();
  const { t } = useI18n();
  return tenant?.isPractice === true
    ? <div className="border-2 border-current text-center text-base font-bold print:break-after-avoid">{t("access.practice")}</div>
    : null;
}
