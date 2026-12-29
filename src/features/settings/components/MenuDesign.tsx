import { useStore } from "@/app/StoreProvider";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { dictionaries } from "@/i18n/dictionaries";
import type { OnlineMenuAppearance, StoreOnlineMenu } from "@/types";
import type { PatchMenu } from "@/utils/menuSettings";
import { menuTheme } from "@/utils/menuTheme";
import { ColorControl } from "./ColorControl";
import { Field } from "./SettingsControls";

const defaults: OnlineMenuAppearance = {
  primary: "#166534", accent: "#f59e0b", background: "#f4f6f2", surface: "#ffffff", text: "#172019",
};

export function MenuDesign({ draft, patch }: { draft: StoreOnlineMenu; patch: PatchMenu }) {
  const { t } = useI18n();
  return <details className="group surface-panel min-w-0">
    <summary className="flex cursor-pointer items-center gap-2 px-4 py-4 text-lg font-semibold sm:px-6">
      {t("menu.design")}<DisclosureIndicator />
    </summary>
    <div className="space-y-4 sm:space-y-6 px-4 pb-4 sm:px-6 sm:pb-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {(["menuNoteAr", "menuNote", "orderingNoteAr", "orderingNote"] as const).map(key =>
          <Field key={key} label={t(`menu.${key}`)}>{id =>
            <Textarea id={id} maxLength={500} dir={key.endsWith("Ar") ? "rtl" : "ltr"}
              value={draft[key] ?? ""} onChange={e => patch({ [key]: e.target.value })} />
          }</Field>)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["primary", "accent", "background", "surface", "text"] as const).map(key =>
          <ColorControl key={key} label={t(`menu.${key}`)} value={draft.appearance[key]}
            onChange={color => patch({ appearance: { ...draft.appearance, [key]: color } })} />)}
        <Button variant="outline" className="self-end whitespace-normal" onClick={() => patch({ appearance: defaults })}>
          {t("settings.themeReset")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("settings.contrast")}</p>
    </div>
  </details>;
}

export function MenuPreview({ draft }: { draft: StoreOnlineMenu }) {
  const { t } = useI18n();
  const { store } = useStore();
  const ar = draft.defaultLocale === "ar";
  const title = (ar && store?.nameAr) || store?.name || "";
  const description = (ar ? draft.menuNoteAr : draft.menuNote) || draft.menuNoteAr || draft.menuNote;
  const instruction = (ar ? draft.orderingNoteAr : draft.orderingNote) || draft.orderingNoteAr || draft.orderingNote;
  const text = dictionaries[draft.defaultLocale];
  const money = new Intl.NumberFormat(ar ? "ar-PS" : "en", {
    style: "currency", currency: store?.currency || "ILS", numberingSystem: "latn", minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
  return <figure>
    <figcaption className="mb-2 text-sm font-medium">{t("menu.preview")}</figcaption>
    <div className="overflow-hidden rounded-xl text-sm [overflow-wrap:anywhere]"
      lang={draft.defaultLocale} dir={ar ? "rtl" : "ltr"}
      style={{ ...menuTheme(draft.appearance, false), background: "var(--page)", color: "var(--page-ink)" }}>
      <div className="flex items-center gap-3 p-4" style={{ background: "var(--brand)", color: "var(--on-brand)" }}>
        <span className="grid size-11 shrink-0 place-items-center rounded-xl font-semibold"
          style={{ background: "var(--tint)", color: "var(--on-tint)" }}>{title.slice(0, 2)}</span>
        <div className="min-w-0">
          <strong className="text-base">{title}</strong>
          {description && <p className="mt-1">{description}</p>}
        </div>
      </div>
      <div className="space-y-4 p-4">
        {draft.serviceModes.length > 0 && <p>{draft.serviceModes.map(mode => text[`menu.${mode}`]).join(" · ")}</p>}
        {instruction && <p>{instruction}</p>}
        <div className="space-y-1 rounded-lg p-3" style={{ background: "var(--surface)", color: "var(--ink)" }}>
          <strong className="block">{text["menu.sample"]}</strong>
          <bdi className="font-semibold tabular-nums" style={{ color: "var(--price)" }}>{money.format(6)}</bdi>
        </div>
      </div>
    </div>
  </figure>;
}
