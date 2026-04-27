import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/services/api";
import { useI18n } from "@/i18n/I18nProvider";
import { useStore } from "@/app/StoreProvider";
import { useTheme, THEME_PRESETS, DEFAULT_THEME } from "@/app/ThemeProvider";
import { PageContainer, PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Check, RotateCcw, Palette } from "lucide-react";
import { toast } from "sonner";

export default function SettingsPage() {
  const { t, locale } = useI18n();
  const { store, refresh } = useStore();
  const { theme, setTheme, applyPreset, reset } = useTheme();
  const { data: currencies = [] } = useQuery({ queryKey: ["settings", "currencies"], queryFn: () => api.store.listCurrencies() });

  const [name, setName] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [currency, setCurrency] = useState("ILS");
  const [phone, setPhone] = useState("");
  const [taxNumber, setTaxNumber] = useState("");
  const [address, setAddress] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [sidebarDisplayName, setSidebarDisplayName] = useState("");
  const [sidebarTagline, setSidebarTagline] = useState("");

  useEffect(() => {
    if (store) {
      setName(store.name);
      setBusinessType(store.businessType ?? "");
      setCurrency(store.currency);
      setPhone(store.phone ?? "");
      setTaxNumber(store.taxNumber ?? "");
      setAddress(store.address ?? "");
      setLogoUrl(store.sidebar?.logoUrl ?? store.logoUrl ?? "");
      setSidebarDisplayName(store.sidebar?.displayName ?? store.name);
      setSidebarTagline(store.sidebar?.tagline ?? store.businessType ?? "");
    }
  }, [store]);

  const saveMut = useMutation({
    mutationFn: () => api.store.updateStore({
      name,
      businessType,
      currency,
      phone,
      taxNumber,
      address,
      logoUrl,
      theme,
      sidebar: {
        ...(store?.sidebar ?? {}),
        displayName: sidebarDisplayName.trim() || name,
        tagline: sidebarTagline.trim(),
        logoUrl: logoUrl.trim(),
      },
    }),
    onSuccess: () => { refresh(); toast.success(t("common.save")); },
  });

  return (
    <PageContainer>
      <PageHeader title={t("settings.title")} />

      {/* Store info */}
      <div className="card-surface p-6 max-w-3xl mb-6">
        <div className="grid sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <Label>{t("settings.storeName")}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>{t("settings.businessType")}</Label>
            <Input value={businessType} onChange={(e) => setBusinessType(e.target.value)} placeholder={t("settings.businessTypeHint")} />
          </div>
          <div className="space-y-1.5">
            <Label>{t("settings.currency")}</Label>
            <Select value={currency} onValueChange={setCurrency}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {currencies.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>{locale === "ar" ? "اسم الشريط الجانبي" : "Sidebar name"}</Label>
            <Input value={sidebarDisplayName} onChange={(e) => setSidebarDisplayName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>{locale === "ar" ? "وصف الشريط الجانبي" : "Sidebar tagline"}</Label>
            <Input value={sidebarTagline} onChange={(e) => setSidebarTagline(e.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{locale === "ar" ? "رابط الشعار" : "Logo URL"}</Label>
            <Input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} dir="ltr" />
          </div>
          <div className="space-y-1.5">
            <Label>{t("common.phone")}</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} className="num" dir="ltr" />
          </div>
          <div className="space-y-1.5">
            <Label>{t("settings.taxNumber")}</Label>
            <Input value={taxNumber} onChange={(e) => setTaxNumber(e.target.value)} className="num" dir="ltr" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>{t("settings.address")}</Label>
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>
        <div className="mt-6 flex justify-end">
          <Button className="bg-gradient-primary" onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>
            {t("common.save")}
          </Button>
        </div>
      </div>

      {/* Theme */}
      <div className="card-surface p-6 max-w-3xl">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center">
              <Palette className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-bold text-lg leading-tight">{t("settings.theme")}</h2>
              <p className="text-xs text-muted-foreground">{t("settings.themePreset")}</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={reset} className="gap-1.5">
            <RotateCcw className="h-3.5 w-3.5" />
            {t("settings.themeReset")}
          </Button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
          {THEME_PRESETS.map((p) => {
            const active = p.theme.primary === theme.primary && p.theme.sidebar === theme.sidebar;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`relative text-start rounded-xl border-2 p-3 transition-all hover:shadow-md ${active ? "border-primary shadow-md" : "border-border"}`}
              >
                <div className="flex items-center gap-2 mb-2">
                  <div className="h-8 w-8 rounded-lg" style={{ background: `linear-gradient(135deg, hsl(${p.theme.primary}), hsl(${p.theme.primaryGlow}))` }} />
                  <div className="h-8 w-8 rounded-lg" style={{ background: `hsl(${p.theme.sidebar})` }} />
                </div>
                <div className="text-sm font-semibold">{locale === "ar" ? p.labelAr : p.labelEn}</div>
                {active && (
                  <div className="absolute top-2 end-2 h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                    <Check className="h-3 w-3" />
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <div className="grid sm:grid-cols-2 gap-5">
          <ColorField
            label={t("settings.primaryColor")}
            value={theme.primary}
            onChange={(hsl, glow, soft) => setTheme({ ...theme, primary: hsl, primaryGlow: glow, primarySoft: soft })}
            kind="primary"
          />
          <ColorField
            label={t("settings.sidebarColor")}
            value={theme.sidebar}
            onChange={(hsl, accent) => setTheme({ ...theme, sidebar: hsl, sidebarAccent: accent })}
            kind="sidebar"
          />
        </div>
      </div>
    </PageContainer>
  );
}

interface ColorFieldProps {
  label: string;
  value: string;
  kind: "primary" | "sidebar";
  onChange: (hsl: string, second: string, third?: string) => void;
}

/**
 * Color picker that converts hex <-> HSL strings used by our CSS vars,
 * and derives sensible related shades (glow/soft for primary, accent for sidebar).
 */
function ColorField({ label, value, kind, onChange }: ColorFieldProps) {
  const hex = hslStringToHex(value);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={hex}
          onChange={(e) => {
            const { h, s, l } = hexToHsl(e.target.value);
            const main = `${h} ${s}% ${l}%`;
            if (kind === "primary") {
              const glow = `${h} ${s}% ${Math.min(95, l + 10)}%`;
              const soft = `${h} ${Math.max(40, s - 6)}% 94%`;
              onChange(main, glow, soft);
            } else {
              const accent = `${h} ${Math.max(15, s - 6)}% ${Math.min(30, l + 6)}%`;
              onChange(main, accent);
            }
          }}
          className="h-10 w-14 rounded-md border cursor-pointer bg-transparent"
          aria-label={label}
        />
        <Input dir="ltr" value={hex} readOnly className="font-mono text-sm uppercase" />
      </div>
    </div>
  );
}

// --- color utilities ---

function hslStringToHex(hsl: string): string {
  const m = hsl.match(/(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%/);
  if (!m) return "#000000";
  return hslToHex(Number(m[1]), Number(m[2]), Number(m[3]));
}

function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = hex.replace("#", "");
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

// Export for potential future use
export { DEFAULT_THEME };
