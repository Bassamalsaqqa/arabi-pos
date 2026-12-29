import { useLayoutEffect, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { scopedPreferenceKey } from "@/services/preferences";

const preference = () => scopedPreferenceKey("pos.text-size");

function readSize() {
  try {
    const stored = Number(localStorage.getItem(preference()));
    if (stored === 112 || stored === 125) return stored;
  } catch { /* Default to the browser setting. */ }
  return 100;
}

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

export function useOperatorTextSize() {
  const key = preference();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const size = readSize();
    if (size !== 100) root.style.fontSize = size + "%";
    return () => { root.style.removeProperty("font-size"); };
  }, [key]);
}
