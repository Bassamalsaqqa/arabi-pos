import { useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { preference, readSize } from "@/hooks/useOperatorTextSize";

export function TextSize() {
  const { locale } = useI18n();
  const [size, select] = useState(readSize);
  const label = locale === "ar" ? "حجم النص على هذا الجهاز" : "Text size on this device";
  return <fieldset className="grid gap-2">
    <legend className="mb-2 font-semibold">{label}</legend>
    <div className="task-tabs">
      {[100, 112, 125].map(value => <button type="button" key={value} aria-pressed={value === size} onClick={() => {
        select(value);
        document.documentElement.style.fontSize = value + "%";
        try { localStorage.setItem(preference(), String(value)); } catch { /* Session preview only. */ }
      }}><bdi dir="ltr">{value}%</bdi></button>)}
    </div>
  </fieldset>;
}
