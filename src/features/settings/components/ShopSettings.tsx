import { useEffect } from "react";
import { Check, ShoppingBasket } from "lucide-react";
import { DEFAULT_THEME, THEME_PRESETS, useTheme } from "@/app/ThemeProvider";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { TextSize } from "@/components/TextSize";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { themeContrastIssues } from "@/utils/theme";
import { ColorControl } from "./ColorControl";
import { hexToThemePatch } from "./themeColors";
import { Choice, Field, SettingToggle, type Editor } from "./SettingsControls";
import { SettingsSection } from "./SettingsSection";

const zones = ["Asia/Hebron", "Asia/Gaza", "Asia/Jerusalem", "Asia/Amman", "Asia/Riyadh", "Asia/Dubai", "Africa/Cairo", "UTC"];

export function ShopSettings({ settings, patch, currencyLocked, timezoneLocked, questionsAvailable, invalidLogo }: Editor & {
  currencyLocked: boolean;
  timezoneLocked: boolean;
  questionsAvailable?: boolean;
  invalidLogo: boolean;
}) {
  const { locale, t } = useI18n();
  const { profile, localization, currency } = settings;
  const zoneOptions = Array.from(new Set([...zones, localization.timezone])).map(zone => [zone, zone] as const);
  return <div className="space-y-4 sm:space-y-6">
    <div className="grid gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <SettingsSection title={t("settings.identified")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("settings.storeName")}>{id => <Input id={id} dir="auto" maxLength={160} value={profile.storeName}
            aria-invalid={!profile.storeName.trim()} aria-describedby={!profile.storeName.trim() ? "settings-problem" : undefined}
            className="aria-[invalid=true]:border-destructive" onChange={e => patch("profile", { storeName: e.target.value })} required />}</Field>
          <Field label={t("settings.profileAr")}>{id => <Input id={id} dir="rtl" lang="ar" maxLength={160} value={profile.storeNameAr ?? ""}
            onChange={e => patch("profile", { storeNameAr: e.target.value })} />}</Field>
          <Field label={t("common.phone")}>{id => <Input id={id} type="tel" dir="ltr" maxLength={40} value={profile.phone ?? ""}
            onChange={e => patch("profile", { phone: e.target.value })} />}</Field>
          <Field label={t("settings.taxNumber")}>{id => <Input id={id} dir="ltr" maxLength={40} value={profile.taxNumber ?? ""}
            onChange={e => patch("profile", { taxNumber: e.target.value })} />}</Field>
          <Field className="sm:col-span-2" label={t("settings.address")}>{id => <Textarea id={id} rows={2} maxLength={255}
            dir="auto" value={profile.address ?? ""} onChange={e => patch("profile", { address: e.target.value })} />}</Field>
        </div>
      </SettingsSection>
      <SettingsSection title={t("settings.local")}>
        <div className="space-y-4">
          <Choice label={t("settings.currency")} value={currency.code} disabled={currencyLocked} hint={currencyLocked ? t("settings.lock") : undefined}
            options={currency.available.map(code => [code, code])} onChange={code => patch("currency", { code })} />
          <Choice label={t("settings.zone")} value={localization.timezone} options={zoneOptions}
            disabled={timezoneLocked} hint={t(timezoneLocked ? "settings.zoneLocked" : "settings.zoneHint")}
            onChange={timezone => patch("localization", { timezone })} ltr />
          <Choice label={t("settings.language")} value={localization.defaultLocale} options={[["ar", "العربية"], ["en", "English"]]}
            onChange={defaultLocale => patch("localization", {
              defaultLocale, availableLocales: Array.from(new Set([...localization.availableLocales, defaultLocale])),
            })} hint={t("settings.localeHint")} />
          <TextSize />
          {questionsAvailable && <SettingToggle label={t("questions.title")} hint={t("questions.optIn")}
            checked={settings.operations.ownerQuestions === true}
            onChange={ownerQuestions => patch("operations", { ownerQuestions })} />}
        </div>
      </SettingsSection>
    </div>
    <Appearance settings={settings} patch={patch} invalidLogo={invalidLogo} />
    <details className="group surface-panel min-w-0 px-4 open:pb-4 sm:px-6 sm:open:pb-6">
      <summary className="flex cursor-pointer items-center gap-2 py-4 text-lg font-semibold">
        {t("settings.parameters")}<DisclosureIndicator />
      </summary>
      <p className="text-sm text-muted-foreground">{t("settings.preferencesHint")}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t("settings.businessType")}>{id => <Input id={id} dir="auto" maxLength={80} value={profile.businessType ?? ""}
          onChange={event => patch("profile", { businessType: event.target.value })} />}</Field>
        <Choice label={t("ops.operatingMode")} value={settings.operations.operatingMode}
          options={Presets.operatingMode.map(key => [key, t(`ops.operatingMode.${key}`)])}
          onChange={operatingMode => patch("operations", { operatingMode })} />
        <Choice label={t("ops.inventoryMode")} value={settings.operations.inventoryMode}
          options={Presets.inventoryMode.map(key => [key, t(`ops.inventoryMode.${key}`)])}
          onChange={inventoryMode => patch("operations", { inventoryMode })} />
        <Choice label={t("ops.inputMode")} value={settings.operations.inputMode}
          options={Presets.inputMode.map(key => [key, t(`ops.inputMode.${key}`)])}
          onChange={inputMode => patch("operations", { inputMode })} />
        {(["businessTypes", "categories"] as const).map((key, i) => <Field key={key}
          label={locale === "ar" ? ["أنواع النشاط المقترحة", "التصنيفات المقترحة"][i] : ["Business types", "Category presets"][i]}>
          {id => <Textarea id={id} rows={3} value={settings.presets[key].join("\n")}
            onChange={event => patch("presets", { [key]: event.target.value.split(/\r?\n/) })} />}
        </Field>)}
      </div>
    </details>
  </div>;
}

const Presets = {
  operatingMode: ["retail", "food_service", "hybrid"],
  inventoryMode: ["simple_stock", "recipe_ingredients", "both"],
  inputMode: ["touch_first", "barcode_first", "keyboard_mouse", "hybrid"],
} as const;

function Appearance({ settings, patch, invalidLogo }: Editor & { invalidLogo: boolean }) {
  const { t, locale } = useI18n();
  const { tenant, selectedStore } = useAuth();
  const { previewTheme } = useTheme();
  const { appearance, sidebar, profile } = settings;
  useEffect(() => {
    previewTheme(appearance);
    return () => previewTheme();
  }, [appearance, previewTheme]);
  const name = sidebar.displayName && sidebar.displayName !== profile.storeName ? sidebar.displayName :
    locale === "ar" && profile.storeNameAr ? profile.storeNameAr : profile.storeName;
  const colors = [
    ["primary", t("settings.primaryColor"), t("settings.primaryColor")],
    ["accent", "لون التمييز", "Accent color"],
    ["sidebarBackground", "خلفية الشريط الجانبي", "Sidebar background"],
    ["sidebarForeground", "نص الشريط الجانبي", "Sidebar text color"],
    ["sidebarMutedForeground", "النص الثانوي", "Sidebar muted text"],
    ["sidebarActiveBackground", "خلفية العنصر النشط", "Active item background"],
    ["sidebarActiveForeground", "نص العنصر النشط", "Active item text"],
  ] as const;
  return <div className="grid items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
    <SettingsSection title={t("settings.themeHeading")} description={t("settings.previewHint")}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
        {THEME_PRESETS.map(({ id, theme, labelAr, labelEn }) => {
          const active = theme.primary === appearance.primary && theme.sidebarBackground === appearance.sidebarBackground &&
            theme.accent === appearance.accent && theme.sidebarActiveBackground === appearance.sidebarActiveBackground;
          return <button key={id} type="button" aria-pressed={active} onClick={() => patch("appearance", theme)}
            className="flex min-h-12 items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-start text-sm font-medium hover:bg-muted aria-pressed:bg-primary-soft aria-pressed:ring-2 aria-pressed:ring-primary">
            <span className="size-5 shrink-0 rounded-full" style={{ backgroundColor: `hsl(${theme.primary})` }} />
            {locale === "ar" ? labelAr : labelEn}
            {active && <Check className="ms-auto size-4 shrink-0" />}
          </button>;
        })}
      </div>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {colors.map(([key, ar, en]) => <ColorControl key={key} label={locale === "ar" ? ar : en} value={appearance[key]}
          onChange={hex => patch("appearance", hexToThemePatch(hex, key))} />)}
      </div>
      {!!themeContrastIssues(appearance).length && <p className="mt-4 text-sm text-muted-foreground">{t("settings.contrast")}</p>}
      <Button variant="outline" className="mt-4" onClick={() => patch("appearance", DEFAULT_THEME)}>{t("settings.themeReset")}</Button>
    </SettingsSection>
    <SettingsSection title={t("settings.sidebarPreview")}>
      <div className="mb-4 space-y-4 rounded-lg bg-sidebar p-4 text-sidebar-foreground">
        <div className="flex items-center gap-3">
          <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            {sidebar.logoUrl?.startsWith("https://")
              ? <img src={sidebar.logoUrl} referrerPolicy="no-referrer" alt="" className="size-full object-contain" />
              : <bdi className="truncate">{sidebar.logoPlaceholder || sidebar.logoInitials || name.slice(0, 2)}</bdi>}
          </div>
          <div className="min-w-0"><div className="truncate font-semibold">{name}</div>
            <div className="truncate text-sm text-sidebar-muted">{sidebar.tagline || profile.businessType}</div>
          </div>
        </div>
        <p className="text-sm text-sidebar-muted">
          <bdi>{locale === "ar" ? tenant?.nameAr || tenant?.name : tenant?.name}</bdi> · <bdi>{locale === "ar" ? selectedStore?.nameAr || selectedStore?.name : selectedStore?.name}</bdi>
        </p>
        <div className="flex items-center gap-2 rounded-lg bg-sidebar-active p-3 text-sidebar-active-foreground">
          <ShoppingBasket className="size-5" />{t("nav.pos")}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("settings.sidebarName")}>{id => <Input id={id} value={sidebar.displayName ?? ""} dir="auto" maxLength={160}
          onChange={event => patch("sidebar", { displayName: event.target.value })} />}</Field>
        <Field label={t("settings.icon")}>{id => <Input id={id} value={sidebar.logoPlaceholder ?? ""} maxLength={24}
          onChange={event => patch("sidebar", { logoPlaceholder: event.target.value })} />}</Field>
        <Field className="sm:col-span-2" label={t("settings.tagline")}>{id => <Input id={id} value={sidebar.tagline ?? ""} dir="auto" maxLength={160}
          onChange={event => patch("sidebar", { tagline: event.target.value })} />}</Field>
        <Field className="sm:col-span-2" label={t("settings.logo")}>{id => <Input id={id} value={sidebar.logoUrl ?? ""} dir="ltr"
          aria-invalid={invalidLogo} aria-describedby={invalidLogo ? "settings-problem" : undefined}
          className="aria-[invalid=true]:border-destructive" type="url" maxLength={500} onChange={event => patch("sidebar", { logoUrl: event.target.value })} />}</Field>
      </div>
    </SettingsSection>
  </div>;
}
