import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, CreditCard, ShieldCheck, TriangleAlert, Wallet } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { DEFAULT_THEME, THEME_PRESETS, useTheme } from "@/app/ThemeProvider";
import type { StoreSettings } from "@/types";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { SettingsSection } from "./components/SettingsSection";
import { OnlineMenuSettings } from "./components/OnlineMenuSettings";
import { parseLocalizedNumber } from "@/utils/numbers";
import { ensureReadableThemeText, themeContrastIssues } from "@/utils/theme";

const STORE_TIMEZONES = [
  { value: "Asia/Hebron", ar: "الخليل والقدس", en: "Hebron / Jerusalem" },
  { value: "Asia/Amman", ar: "عمّان", en: "Amman" },
  { value: "Asia/Jerusalem", ar: "القدس", en: "Jerusalem" },
  { value: "Asia/Riyadh", ar: "الرياض", en: "Riyadh" },
  { value: "Asia/Dubai", ar: "دبي", en: "Dubai" },
  { value: "Africa/Cairo", ar: "القاهرة", en: "Cairo" },
  { value: "UTC", ar: "التوقيت العالمي", en: "UTC" },
] as const;

function cloneSettings(settings: StoreSettings): StoreSettings {
  return JSON.parse(JSON.stringify(settings)) as StoreSettings;
}

function splitLines(value: string) {
  return value
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export default function SettingsPage() {
  const { t, locale } = useI18n();
  const { store, refresh } = useStore();
  const { theme, setTheme, applyPreset, reset } = useTheme();

  const { data: storeSettings } = useQuery({
    queryKey: ["settings", "store"],
    queryFn: () => api.store.getStoreSettings(),
  });
  const { data: currencies = [] } = useQuery({
    queryKey: ["settings", "currencies"],
    queryFn: () => api.store.listCurrencies(),
  });
  const { data: locales = [] } = useQuery({
    queryKey: ["settings", "locales"],
    queryFn: () => api.store.listLocales(),
  });
  const { data: paymentMethods = [] } = useQuery({
    queryKey: ["settings", "payment-methods"],
    queryFn: () => api.store.listPaymentMethods(),
  });
  const { data: businessTypePresets = [] } = useQuery({
    queryKey: ["settings", "business-type-presets"],
    queryFn: () => api.store.listBusinessTypePresets(),
  });
  const { data: categoryPresets = [] } = useQuery({
    queryKey: ["settings", "category-presets"],
    queryFn: () => api.store.listCategoryPresets(),
  });

  const [draft, setDraft] = useState<StoreSettings | null>(null);

  useEffect(() => {
    if (storeSettings) {
      setDraft(cloneSettings(storeSettings));
    }
  }, [storeSettings]);

  const settings = draft ?? storeSettings ?? store?.settings ?? null;
  const copy = useMemo(() => (
    locale === "ar"
      ? {
          saved: "تم حفظ الإعدادات",
          ownerArea: "مساحة المالك",
          storeProfile: "الملف التجاري",
          storeProfileHint: "البيانات الأساسية التي تظهر في مواضع التطبيق المختلفة.",
          themeCustomization: "تخصيص المظهر",
          themeCustomizationHint: "اختر ألوان الاستخدام الرئيسية والشريط الجانبي.",
          sidebarCustomization: "تخصيص الشريط الجانبي",
          sidebarCustomizationHint: "الاسم، الشعار، والنص التوضيحي يتحكم بالهوية البصرية في كل الشاشات.",
          storeDisplayName: "اسم الظهور",
          sidebarPreview: "معاينة الشريط",
          logoUrl: "رابط الشعار",
          logoPlaceholder: "بديل الشعار",
          sidebarTagline: "النص التوضيحي",
          currencySettings: "إعداد العملة",
          currencySettingsHint: "العملة الافتراضية وقائمة العملات المتاحة.",
          availableCurrencies: "العملات المتاحة",
          languageSettings: "إعدادات اللغة",
          languageSettingsHint: "اختر اللغة الافتراضية واللغات المتاحة للمتجر.",
          defaultLanguage: "اللغة الافتراضية",
          businessTimezone: "المنطقة الزمنية للأعمال",
          businessTimezoneHint: "تحدد اليوم الذي تنتمي إليه المبيعات والتقارير والمصروفات.",
          languageArabic: "العربية",
          languageEnglish: "English",
          languageArabicHint: "تعمل باتجاه RTL.",
          languageEnglishHint: "تعمل باتجاه LTR.",
          paymentMethods: "طرق الدفع",
          paymentMethodsHint: "تمكين الطرق التي يسمح بها المتجر في شاشة البيع.",
          paymentMethod: { cash: "تسديد نقداً", card: "بطاقة", debt: "دين", store_credit: "رصيد المتجر" },
          receiptSettings: "إعدادات الفاتورة",
          receiptSettingsHint: "التحكم الأولي بمركبات المطبوعات في المستقبل.",
          receiptEnabled: "تمكين الفاتورة",
          receiptEnabledHint: "تمكين إصدار مخرجات البيع.",
          receiptAutoPrint: "الطباعة تلقائياً بعد البيع",
          receiptPaperWidth: "عرض الورق",
          receiptIncludeLogo: "إظهار الشعار",
          receiptIncludeTaxNumber: "إظهار الرقم الضريبي",
          receiptIncludeAddress: "إظهار العنوان",
          receiptIncludePhone: "إظهار الهاتف",
          receiptIncludeCashier: "إظهار اسم الكاشير",
          receiptFooterNote: "ملاحظة التذييل",
          receiptPlaceholderTitle: "قالب الفاتورة",
          rolesSettings: "إعدادات الصلاحيات",
          rolesSettingsHint: "مرجع للتوسع الفني في مرحلة لاحقة.",
          rolesEnabled: "تمكين الصلاحيات",
          rolesEnabledHint: "الحقوق المتقدمة ستكون متاحة بعد اتصال الخادم.",
          rolesPlaceholderTitle: "قالب الصلاحيات",
          businessPresets: "قوالب النشاط",
          businessPresetsHint: "أداة تنظيم جاهزة للاستخدام في المستقبل.",
          presetsEnabled: "تمكين القوالب",
          presetsEnabledHint: "القوالب ستعمل كمدخل بادئ عند اتصال الخادم.",
          businessTypes: "أنواع النشاط",
          categoryPresets: "تصنيفات الأقسام",
          presetsPlaceholderTitle: "قالب القوالب",
          presetsPlaceholderHint: "سيتم ربط هذه القوالب بخدمة مستقبلية لإدارة البيانات.",
          saveChanges: "حفظ التغييرات",
          themeReset: "استرجاع الافتراضي",
        }
      : {
          saved: "Settings saved",
          ownerArea: "Owner area",
          storeProfile: "Store profile",
          storeProfileHint: "Core details shown across the app.",
          themeCustomization: "Theme customization",
          themeCustomizationHint: "Choose the primary and sidebar colors used by the UI.",
          sidebarCustomization: "Sidebar customization",
          sidebarCustomizationHint: "Name, logo, and tagline define the visible store identity.",
          storeDisplayName: "Display name",
          sidebarPreview: "Sidebar preview",
          logoUrl: "Logo URL",
          logoPlaceholder: "Logo placeholder",
          sidebarTagline: "Tagline",
          currencySettings: "Currency settings",
          currencySettingsHint: "Default currency and the supported currency list.",
          availableCurrencies: "Available currencies",
          languageSettings: "Language settings",
          languageSettingsHint: "Choose the default language and the languages the store can use.",
          defaultLanguage: "Default language",
          businessTimezone: "Business timezone",
          businessTimezoneHint: "Determines which business day receives sales, reports, and expenses.",
          languageArabic: "Arabic",
          languageEnglish: "English",
          languageArabicHint: "Uses RTL direction.",
          languageEnglishHint: "Uses LTR direction.",
          paymentMethods: "Payment methods",
          paymentMethodsHint: "Enable the payment methods the store accepts at checkout.",
          paymentMethod: { cash: "Cash payment", card: "Card payment", debt: "On account", store_credit: "Store credit" },
          receiptSettings: "Receipt settings",
          receiptSettingsHint: "Placeholder control surface for printed receipts.",
          receiptEnabled: "Enable receipts",
          receiptEnabledHint: "Allow printed sale output.",
          receiptAutoPrint: "Print automatically after sale",
          receiptPaperWidth: "Paper width",
          receiptIncludeLogo: "Show logo",
          receiptIncludeTaxNumber: "Show tax number",
          receiptIncludeAddress: "Show address",
          receiptIncludePhone: "Show phone",
          receiptIncludeCashier: "Show cashier name",
          receiptFooterNote: "Footer note",
          receiptPlaceholderTitle: "Receipt template",
          rolesSettings: "Roles settings",
          rolesSettingsHint: "Placeholder for future permission management.",
          rolesEnabled: "Enable roles",
          rolesEnabledHint: "Advanced permissions will be added when user management is connected.",
          rolesPlaceholderTitle: "Roles template",
          businessPresets: "Business presets",
          businessPresetsHint: "Seed presets for future quick setup flows.",
          presetsEnabled: "Enable presets",
          presetsEnabledHint: "Presets will act as starter values once backend persistence exists.",
          businessTypes: "Business types",
          categoryPresets: "Category presets",
          presetsPlaceholderTitle: "Preset template",
          presetsPlaceholderHint: "These presets will later connect to a persisted control service.",
          saveChanges: "Save changes",
          themeReset: "Reset to default",
        }
  ), [locale]);

  const saveMut = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error("settings not ready");
      return api.store.updateStoreSettings(draft);
    },
    onSuccess: async (saved) => {
      setDraft(cloneSettings(saved));
      await refresh();
      toast.success(copy.saved);
    },
  });

  const updateProfile = (patch: Partial<StoreSettings["profile"]>) => {
    setDraft((current) => (current ? { ...current, profile: { ...current.profile, ...patch } } : current));
  };

  const updateAppearance = (patch: Partial<StoreSettings["appearance"]>) => {
    setDraft((current) => {
      if (!current) return current;
      const next = { ...current, appearance: { ...current.appearance, ...patch } };
      setTheme({ ...DEFAULT_THEME, ...next.appearance });
      return next;
    });
  };

  const updateSidebar = (patch: Partial<StoreSettings["sidebar"]>) => {
    setDraft((current) => (current ? { ...current, sidebar: { ...current.sidebar, ...patch } } : current));
  };

  const updateCurrency = (code: string) => {
    setDraft((current) => (current ? { ...current, currency: { ...current.currency, code } } : current));
  };

  const updateLocalization = (patch: Partial<StoreSettings["localization"]>) => {
    setDraft((current) => (current ? { ...current, localization: { ...current.localization, ...patch } } : current));
  };

  const updatePayments = (patch: Partial<StoreSettings["payments"]>) => {
    setDraft((current) => (current ? { ...current, payments: { ...current.payments, ...patch } } : current));
  };

  const updateReceipt = (patch: Partial<StoreSettings["receipt"]>) => {
    setDraft((current) => (current ? { ...current, receipt: { ...current.receipt, ...patch } } : current));
  };

  const updateRoles = (patch: Partial<StoreSettings["roles"]>) => {
    setDraft((current) => (current ? { ...current, roles: { ...current.roles, ...patch } } : current));
  };

  const updatePresets = (patch: Partial<StoreSettings["presets"]>) => {
    setDraft((current) => (current ? { ...current, presets: { ...current.presets, ...patch } } : current));
  };

  const currentTheme = useMemo(() => settings?.appearance ?? theme, [settings?.appearance, theme]);
  const contrastIssues = useMemo(() => themeContrastIssues(currentTheme), [currentTheme]);
  const sidebarName = settings?.sidebar.displayName || settings?.profile.storeName || store?.name || t("app.name");

  if (!settings) {
    return (
      <PageContainer>
        <PageHeader title={t("settings.title")} />
        <div className="card-surface p-6 text-sm text-muted-foreground">{t("common.empty")}</div>
      </PageContainer>
    );
  }

  const themePresetId = THEME_PRESETS.find((preset) =>
    preset.theme.primary === currentTheme.primary &&
    preset.theme.accent === currentTheme.accent &&
    preset.theme.sidebarBackground === currentTheme.sidebarBackground &&
    preset.theme.sidebarActiveBackground === currentTheme.sidebarActiveBackground,
  )?.id;

  const save = () => saveMut.mutate();

  return (
    <PageContainer>
      <PageHeader
        title={t("settings.title")}
        actions={
          <div className="flex items-center gap-2">
            <AnimatedButton variant="spark" onClick={() => { reset(); updateAppearance(DEFAULT_THEME); }}>
              {copy.themeReset}
            </AnimatedButton>
            <AnimatedButton variant="sweep" onClick={save} disabled={saveMut.isPending}>
              {copy.saveChanges}
            </AnimatedButton>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="xl:col-span-2"><OnlineMenuSettings /></div>
        <SettingsSection
          title={copy.storeProfile}
          description={copy.storeProfileHint}
          actions={<Badge variant="secondary">{copy.ownerArea}</Badge>}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t("settings.storeName")}>
              <Input value={settings.profile.storeName} onChange={(e) => updateProfile({ storeName: e.target.value })} />
            </Field>
            <Field label={t("settings.businessType")}>
              <Input value={settings.profile.businessType} onChange={(e) => updateProfile({ businessType: e.target.value })} placeholder={t("settings.businessTypeHint")} />
            </Field>
            <Field label={t("common.phone")}>
              <Input value={settings.profile.phone} onChange={(e) => updateProfile({ phone: e.target.value })} dir="ltr" className="num" />
            </Field>
            <Field label={t("settings.taxNumber")}>
              <Input value={settings.profile.taxNumber} onChange={(e) => updateProfile({ taxNumber: e.target.value })} dir="ltr" className="num" />
            </Field>
            <Field label={t("settings.address")} className="sm:col-span-2">
              <Textarea value={settings.profile.address} onChange={(e) => updateProfile({ address: e.target.value })} rows={3} />
            </Field>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.themeCustomization}
          description={copy.themeCustomizationHint}
          actions={themePresetId ? <Badge>{themePresetId}</Badge> : null}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {THEME_PRESETS.map((preset) => {
              const active = preset.id === themePresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    applyPreset(preset.id);
                    updateAppearance(preset.theme);
                  }}
                  className={`relative rounded-xl border p-3 text-start transition-shadow hover:shadow-md ${active ? "border-primary shadow-md" : "border-border"}`}
                >
                  <div className="mb-3 flex items-center gap-2">
                    <div className="h-8 w-8 rounded-lg" style={{ background: `linear-gradient(135deg, hsl(${preset.theme.primary}), hsl(${preset.theme.primaryGlow}))` }} />
                    <div className="h-8 w-8 rounded-lg" style={{ background: `hsl(${preset.theme.sidebarBackground})` }} />
                  </div>
                  <div className="text-sm font-semibold">{locale === "ar" ? preset.labelAr : preset.labelEn}</div>
                  {active ? (
                    <div className="absolute end-2 top-2 rounded-full bg-primary p-1 text-primary-foreground">
                      <Check className="h-3 w-3" />
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <ColorControl
              label={t("settings.primaryColor")}
              value={currentTheme.primary}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "primary"))}
            />
            <ColorControl
              label={locale === "ar" ? "لون التمييز" : "Accent color"}
              value={currentTheme.accent}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "accent"))}
            />
            <ColorControl
              label={locale === "ar" ? "خلفية الشريط الجانبي" : "Sidebar background"}
              value={currentTheme.sidebarBackground}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "sidebarBackground"))}
            />
            <ColorControl
              label={locale === "ar" ? "لون نص الشريط الجانبي" : "Sidebar text color"}
              value={currentTheme.sidebarForeground}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "sidebarForeground"))}
            />
            <ColorControl
              label={locale === "ar" ? "لون النص الهامس بالشريط الجانبي" : "Sidebar muted text"}
              value={currentTheme.sidebarMutedForeground}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "sidebarMutedForeground"))}
            />
            <ColorControl
              label={locale === "ar" ? "خلفية العنصر النشط" : "Active item background"}
              value={currentTheme.sidebarActiveBackground}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "sidebarActiveBackground"))}
            />
            <ColorControl
              label={locale === "ar" ? "لون نص العنصر النشط" : "Active item text"}
              value={currentTheme.sidebarActiveForeground}
              onChange={(hex) => updateAppearance(hexToThemePatch(hex, "sidebarActiveForeground"))}
            />
          </div>

          <div className="mt-6 overflow-hidden rounded-lg border bg-background">
            <div className="grid min-h-44 sm:grid-cols-[12rem_1fr]">
              <div className="space-y-3 bg-sidebar p-4 text-sidebar-foreground">
                <div className="font-semibold">{sidebarName}</div>
                <div className="rounded-md bg-sidebar-active px-3 py-2 text-sm font-medium text-sidebar-active-foreground">
                  {locale === "ar" ? "نقطة البيع" : "Point of sale"}
                </div>
                <div className="px-3 text-sm text-sidebar-muted">{locale === "ar" ? "التقارير" : "Reports"}</div>
              </div>
              <div className="flex flex-col justify-between gap-5 p-5">
                <div>
                  <div className="text-xs font-medium text-muted-foreground">{locale === "ar" ? "معاينة المظهر" : "Theme preview"}</div>
                  <div className="mt-1 text-lg font-semibold">{locale === "ar" ? "واجهة واضحة وسريعة" : "Clear, fast workspace"}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm">{locale === "ar" ? "إجراء رئيسي" : "Primary action"}</Button>
                  <Button type="button" size="sm" variant="secondary">{locale === "ar" ? "إجراء ثانوي" : "Secondary action"}</Button>
                </div>
              </div>
            </div>
          </div>

          <div className={`mt-4 flex items-start gap-3 rounded-md border p-3 text-sm ${contrastIssues.length ? "border-amber-500/40 bg-amber-500/10" : "border-emerald-500/30 bg-emerald-500/10"}`}>
            {contrastIssues.length ? <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /> : <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
            <div>
              <div className="font-medium">{contrastIssues.length ? (locale === "ar" ? "تباين بعض الألوان منخفض" : "Some colors have low contrast") : (locale === "ar" ? "تباين الألوان واضح" : "Color contrast is clear")}</div>
              <p className="mt-1 text-muted-foreground">{contrastIssues.length ? (locale === "ar" ? "سيصحح التطبيق لون النص تلقائياً عند العرض. عدّل الألوان المشار إليها قبل الحفظ للحصول على أفضل هوية بصرية." : "Text is corrected automatically when rendered. Adjust the highlighted color pairs before saving for the best brand result.") : (locale === "ar" ? "ألوان النصوص والخلفيات مناسبة للقراءة في الواجهة." : "Text and background colors meet the interface readability targets.")}</p>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.sidebarCustomization}
          description={copy.sidebarCustomizationHint}
        >
          <div className="grid gap-5">
            <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-center">
              <Field label={copy.storeDisplayName}>
                <Input value={settings.sidebar.displayName} onChange={(e) => updateSidebar({ displayName: e.target.value })} />
              </Field>
              <div className="rounded-xl border bg-muted/30 p-4">
                <div className="mb-2 text-xs font-medium text-muted-foreground">{copy.sidebarPreview}</div>
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl bg-sidebar-active text-sidebar-active-foreground font-semibold">
                    {settings.sidebar.logoUrl ? (
                      <img src={settings.sidebar.logoUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-xs">{settings.sidebar.logoPlaceholder || settings.sidebar.logoInitials || "POS"}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{sidebarName}</div>
                    <div className="truncate text-xs text-sidebar-muted">{settings.sidebar.tagline || settings.profile.businessType}</div>
                  </div>
                </div>
              </div>
            </div>
            <Field label={copy.logoUrl}>
              <Input value={settings.sidebar.logoUrl || ""} onChange={(e) => updateSidebar({ logoUrl: e.target.value })} dir="ltr" />
            </Field>
            <Field label={copy.logoPlaceholder}>
              <Input value={settings.sidebar.logoPlaceholder || ""} onChange={(e) => updateSidebar({ logoPlaceholder: e.target.value })} />
            </Field>
            <Field label={copy.sidebarTagline}>
              <Input value={settings.sidebar.tagline || ""} onChange={(e) => updateSidebar({ tagline: e.target.value })} />
            </Field>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.currencySettings}
          description={copy.currencySettingsHint}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("settings.currency")}>
              <Select value={settings.currency.code} onValueChange={updateCurrency}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {currencies.map((currency) => (
                    <SelectItem key={currency} value={currency}>{currency}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={copy.availableCurrencies}>
              <div className="flex flex-wrap gap-2 rounded-md border bg-muted/20 p-3">
                {currencies.map((currency) => (
                  <Badge key={currency} variant={currency === settings.currency.code ? "default" : "secondary"}>{currency}</Badge>
                ))}
              </div>
            </Field>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.languageSettings}
          description={copy.languageSettingsHint}
        >
          <div className="grid gap-5">
            <Field label={copy.defaultLanguage}>
              <Select value={settings.localization.defaultLocale} onValueChange={(value) => updateLocalization({ defaultLocale: value as StoreSettings["localization"]["defaultLocale"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {locales.map((localeCode) => (
                    <SelectItem key={localeCode} value={localeCode}>
                      {localeCode === "ar" ? copy.languageArabic : copy.languageEnglish}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={copy.businessTimezone}>
              <Select value={settings.localization.timezone} onValueChange={(timezone) => updateLocalization({ timezone })}>
                <SelectTrigger aria-label={copy.businessTimezone} dir="ltr"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STORE_TIMEZONES.map((timezone) => (
                    <SelectItem key={timezone.value} value={timezone.value}>
                      <span dir="ltr">{timezone.value}</span> / {locale === "ar" ? timezone.ar : timezone.en}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{copy.businessTimezoneHint}</p>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              {locales.map((localeCode) => {
                const checked = settings.localization.availableLocales.includes(localeCode);
                return (
                  <label key={localeCode} className="flex items-center gap-3 rounded-xl border px-4 py-3">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(next) => {
                        const availableLocales = next
                          ? Array.from(new Set([...settings.localization.availableLocales, localeCode]))
                          : settings.localization.availableLocales.filter((item) => item !== localeCode);
                        updateLocalization({ availableLocales: availableLocales.length ? availableLocales : [settings.localization.defaultLocale] });
                      }}
                    />
                    <div>
                      <div className="font-medium">{localeCode === "ar" ? copy.languageArabic : copy.languageEnglish}</div>
                      <div className="text-xs text-muted-foreground">{localeCode === "ar" ? copy.languageArabicHint : copy.languageEnglishHint}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.paymentMethods}
          description={copy.paymentMethodsHint}
        >
          <div className="grid gap-3">
            {paymentMethods.map((method) => {
              const checked =
                method === "cash" ? settings.payments.cashEnabled :
                method === "card" ? settings.payments.cardEnabled :
                method === "debt" ? settings.payments.debtEnabled :
                settings.payments.storeCreditEnabled;
              return (
                <label key={method} className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center">
                      {method === "cash" ? <Wallet className="h-5 w-5" /> : <CreditCard className="h-5 w-5" />}
                    </div>
                    <div>
                      <div className="font-medium">
                        {method === "cash" ? t("pos.cash") : method === "card" ? t("pos.card") : t("pos.debt")}
                      </div>
                      <div className="text-xs text-muted-foreground">{copy.paymentMethod[method as "cash" | "card" | "debt"]}</div>
                    </div>
                  </div>
                  <Switch
                    checked={checked}
                    onCheckedChange={(next) => {
                      if (method === "cash") updatePayments({ cashEnabled: next });
                      if (method === "card") updatePayments({ cardEnabled: next });
                      if (method === "debt") updatePayments({ debtEnabled: next });
                      if (method === "store_credit") updatePayments({ storeCreditEnabled: next });
                    }}
                  />
                </label>
              );
            })}
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.receiptSettings}
          description={copy.receiptSettingsHint}
        >
          <div className="grid gap-4">
            <div className="flex items-center justify-between rounded-xl border px-4 py-3">
              <div>
                <div className="font-medium">{copy.receiptEnabled}</div>
                <div className="text-xs text-muted-foreground">{copy.receiptEnabledHint}</div>
              </div>
              <Switch checked={settings.receipt.enabled} onCheckedChange={(next) => updateReceipt({ enabled: next })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.autoPrint} onCheckedChange={(next) => updateReceipt({ autoPrint: Boolean(next) })} />
                <span>{copy.receiptAutoPrint}</span>
              </label>
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.includeLogo} onCheckedChange={(next) => updateReceipt({ includeLogo: Boolean(next) })} />
                <span>{copy.receiptIncludeLogo}</span>
              </label>
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.includeTaxNumber} onCheckedChange={(next) => updateReceipt({ includeTaxNumber: Boolean(next) })} />
                <span>{copy.receiptIncludeTaxNumber}</span>
              </label>
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.includeAddress} onCheckedChange={(next) => updateReceipt({ includeAddress: Boolean(next) })} />
                <span>{copy.receiptIncludeAddress}</span>
              </label>
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.includePhone} onCheckedChange={(next) => updateReceipt({ includePhone: Boolean(next) })} />
                <span>{copy.receiptIncludePhone}</span>
              </label>
              <label className="flex items-center gap-3 rounded-xl border px-4 py-3">
                <Checkbox checked={settings.receipt.includeCashier} onCheckedChange={(next) => updateReceipt({ includeCashier: Boolean(next) })} />
                <span>{copy.receiptIncludeCashier}</span>
              </label>
            </div>
            <Field label={copy.receiptPaperWidth}>
              <Select value={settings.receipt.paperWidth} onValueChange={(value) => updateReceipt({ paperWidth: value as "58mm" | "80mm" })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="80mm">80 mm</SelectItem><SelectItem value="58mm">58 mm</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label={copy.receiptFooterNote}>
              <Textarea value={settings.receipt.footerNote} onChange={(e) => updateReceipt({ footerNote: e.target.value })} rows={3} />
            </Field>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.rolesSettings}
          description={copy.rolesSettingsHint}
        >
          <div className="grid gap-4">
            <div className="flex items-center justify-between rounded-xl border px-4 py-3">
              <div>
                <div className="font-medium">{copy.rolesEnabled}</div>
                <div className="text-xs text-muted-foreground">{copy.rolesEnabledHint}</div>
              </div>
              <Switch checked={settings.roles.enabled} onCheckedChange={(next) => updateRoles({ enabled: next })} />
            </div>
            <div className="rounded-xl border border-dashed bg-muted/20 p-4 text-sm text-muted-foreground">
              <div className="font-medium text-foreground">{copy.rolesPlaceholderTitle}</div>
              <p className="mt-1">{settings.roles.placeholder}</p>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          title={copy.businessPresets}
          description={copy.businessPresetsHint}
        >
          <div className="grid gap-4">
            <div className="flex items-center justify-between rounded-xl border px-4 py-3">
              <div>
                <div className="font-medium">{copy.presetsEnabled}</div>
                <div className="text-xs text-muted-foreground">{copy.presetsEnabledHint}</div>
              </div>
              <Switch checked={settings.presets.enabled} onCheckedChange={(next) => updatePresets({ enabled: next })} />
            </div>
            <Field label={copy.businessTypes}>
              <Textarea
                value={(settings.presets.businessTypes.length ? settings.presets.businessTypes : businessTypePresets).join("\n")}
                onChange={(e) => updatePresets({ businessTypes: splitLines(e.target.value) })}
                rows={4}
              />
            </Field>
            <Field label={copy.categoryPresets}>
              <Textarea
                value={(settings.presets.categories.length ? settings.presets.categories : categoryPresets).join("\n")}
                onChange={(e) => updatePresets({ categories: splitLines(e.target.value) })}
                rows={4}
              />
            </Field>
            <div className="rounded-xl border border-dashed bg-muted/20 p-4 text-sm text-muted-foreground">
              <div className="font-medium text-foreground">{copy.presetsPlaceholderTitle}</div>
              <p className="mt-1">{copy.presetsPlaceholderHint}</p>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection title={t("ops.title")} description={t("ops.hint")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("ops.operatingMode")}>
              <Select
                value={settings.operations.operatingMode}
                onValueChange={(v) =>
                  setDraft((cur) => (cur ? { ...cur, operations: { ...cur.operations, operatingMode: v as StoreSettings["operations"]["operatingMode"] } } : cur))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="retail">{t("ops.operatingMode.retail")}</SelectItem>
                  <SelectItem value="food_service">{t("ops.operatingMode.food_service")}</SelectItem>
                  <SelectItem value="hybrid">{t("ops.operatingMode.hybrid")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("ops.inventoryMode")}>
              <Select
                value={settings.operations.inventoryMode}
                onValueChange={(v) =>
                  setDraft((cur) => (cur ? { ...cur, operations: { ...cur.operations, inventoryMode: v as StoreSettings["operations"]["inventoryMode"] } } : cur))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="simple_stock">{t("ops.inventoryMode.simple_stock")}</SelectItem>
                  <SelectItem value="recipe_ingredients">{t("ops.inventoryMode.recipe_ingredients")}</SelectItem>
                  <SelectItem value="both">{t("ops.inventoryMode.both")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("ops.inputMode")}>
              <Select
                value={settings.operations.inputMode}
                onValueChange={(v) =>
                  setDraft((cur) => (cur ? { ...cur, operations: { ...cur.operations, inputMode: v as StoreSettings["operations"]["inputMode"] } } : cur))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="touch_first">{t("ops.inputMode.touch_first")}</SelectItem>
                  <SelectItem value="barcode_first">{t("ops.inputMode.barcode_first")}</SelectItem>
                  <SelectItem value="keyboard_mouse">{t("ops.inputMode.keyboard_mouse")}</SelectItem>
                  <SelectItem value="hybrid">{t("ops.inputMode.hybrid")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={t("ops.permissionMode")}>
              <Select
                value={settings.operations.permissionMode}
                onValueChange={(v) =>
                  setDraft((cur) => (cur ? { ...cur, operations: { ...cur.operations, permissionMode: v as StoreSettings["operations"]["permissionMode"] } } : cur))
                }
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cashier_self_service">{t("ops.permissionMode.cashier_self_service")}</SelectItem>
                  <SelectItem value="manager_pin_optional">{t("ops.permissionMode.manager_pin_optional")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={locale === "ar" ? "الحد المباشر لخصم الكاشير (%)" : "Cashier direct discount limit (%)"}>
              <Input
                type="text"
                inputMode="decimal"
                className="num text-end"
                value={settings.discounts.cashierMaxPercent}
                onChange={(event) => {
                  const value = Math.min(100, Math.max(0, parseLocalizedNumber(event.target.value) || 0));
                  setDraft((current) => current ? { ...current, discounts: { cashierMaxPercent: value } } : current);
                }}
              />
            </Field>
            <div className="sm:col-span-2 rounded-xl border border-dashed bg-muted/20 p-4 text-sm text-muted-foreground">
              {t("ops.permissionNote")}
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          title={locale === "ar" ? "ضبط الصندوق" : "Cash control"}
          description={locale === "ar" ? "قواعد العد والإغلاق والرقابة على فرق الصندوق." : "Counting, closing, and cash variance controls."}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <SettingToggle
              label={locale === "ar" ? "إغلاق أعمى" : "Blind close"}
              description={locale === "ar" ? "إخفاء النقد المتوقع عن الكاشير حتى إغلاق الوردية." : "Hide expected cash until the shift is closed."}
              checked={settings.cashControl.blindClose}
              onCheckedChange={(checked) => setDraft((current) => current ? { ...current, cashControl: { ...current.cashControl, blindClose: checked } } : current)}
            />
            <SettingToggle
              label={locale === "ar" ? "عد الفئات النقدية" : "Denomination counting"}
              description={locale === "ar" ? "السماح بإغلاق الصندوق عبر عدد الأوراق والعملات." : "Allow closing by banknote and coin counts."}
              checked={settings.cashControl.denominationCountEnabled}
              onCheckedChange={(checked) => setDraft((current) => current ? { ...current, cashControl: { ...current.cashControl, denominationCountEnabled: checked } } : current)}
            />
            <SettingToggle
              label={locale === "ar" ? "منع الإغلاق مع طلبات معلقة" : "Block close with held tickets"}
              description={locale === "ar" ? "يجب استئناف أو إلغاء الطلبات المعلقة قبل الإغلاق." : "Held tickets must be resumed or cancelled before close."}
              checked={settings.cashControl.blockCloseWithHeldOrders}
              onCheckedChange={(checked) => setDraft((current) => current ? { ...current, cashControl: { ...current.cashControl, blockCloseWithHeldOrders: checked } } : current)}
            />
            <Field label={locale === "ar" ? "حد فرق الصندوق الذي يتطلب مديراً" : "Manager approval variance threshold"}>
              <Input
                type="text"
                inputMode="decimal"
                className="num text-end"
                value={settings.cashControl.varianceApprovalThreshold}
                onChange={(event) => {
                  const value = Math.max(0, parseLocalizedNumber(event.target.value) || 0);
                  setDraft((current) => current ? { ...current, cashControl: { ...current.cashControl, varianceApprovalThreshold: value } } : current);
                }}
              />
            </Field>
          </div>
        </SettingsSection>
      </div>
    </PageContainer>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function SettingToggle({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
      <div>
        <div className="text-sm font-semibold">{label}</div>
        <div className="mt-1 text-xs text-muted-foreground">{description}</div>
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />
    </div>
  );
}

function ColorControl({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const hex = hslStringToHex(value);
  const [hexDraft, setHexDraft] = useState(hex);

  useEffect(() => setHexDraft(hex), [hex]);

  const commitHex = (next: string) => {
    const normalized = next.startsWith("#") ? next : `#${next}`;
    setHexDraft(normalized);
    if (/^#[0-9a-fA-F]{6}$/.test(normalized)) onChange(normalized);
  };

  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={hex}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-14 rounded-md border bg-transparent cursor-pointer"
          aria-label={label}
        />
        <Input
          value={hexDraft}
          onChange={(event) => commitHex(event.target.value)}
          onBlur={() => setHexDraft(hex)}
          dir="ltr"
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} hex`}
          className="font-mono text-sm uppercase"
        />
      </div>
    </div>
  );
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

function hslStringToHex(hsl: string): string {
  const match = hsl.match(/(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%/);
  if (!match) return "#000000";
  return hslToHex(Number(match[1]), Number(match[2]), Number(match[3]));
}

function hexToThemePatch(hex: string, field: keyof StoreSettings["appearance"]): Partial<StoreSettings["appearance"]> {
  const { h, s, l } = hexToHsl(hex);
  const main = `${h} ${s}% ${l}%`;
  if (field === "primary") {
    return {
      primary: main,
      primaryGlow: `${h} ${s}% ${Math.min(95, l + 10)}%`,
      primarySoft: `${h} ${Math.max(40, s - 6)}% 94%`,
    };
  }
  if (field === "accent") {
    return {
      accent: main,
      accentForeground: ensureReadableThemeText(main, "0 0% 100%"),
      accentSoft: `${h} ${Math.max(35, s - 10)}% ${Math.min(96, l + 35)}%`,
    };
  }
  if (field === "sidebarBackground") {
    return {
      sidebarBackground: main,
      sidebarActiveBackground: `${h} ${Math.max(18, s - 6)}% ${Math.min(30, l + 6)}%`,
    };
  }
  if (field === "sidebarForeground") {
    return { sidebarForeground: main };
  }
  if (field === "sidebarMutedForeground") {
    return { sidebarMutedForeground: main };
  }
  if (field === "sidebarActiveBackground") {
    return { sidebarActiveBackground: main };
  }
  if (field === "sidebarActiveForeground") {
    return { sidebarActiveForeground: main };
  }
  return {};
}
