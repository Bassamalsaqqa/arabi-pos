import { useState } from "react";
import { useAuth } from "@/app/AuthProvider";
import { Textarea } from "@/components/ui/textarea";
import { Receipt } from "@/features/pos/components/Receipt";
import { useI18n } from "@/i18n/I18nProvider";
import type { Order } from "@/types";
import { Choice, Field, SettingToggle, type Editor } from "./SettingsControls";
import { SettingsSection } from "./SettingsSection";

const details = [
  ["includeLogo", "settings.includeLogo"], ["includeTaxNumber", "settings.taxNumber"],
  ["includeAddress", "settings.address"], ["includePhone", "common.phone"], ["includeCashier", "settings.cashierName"],
] as const;

export function ReceiptSettings({ settings, patch }: Editor) {
  const { user, selectedStore } = useAuth();
  const { t } = useI18n();
  const [createdAt] = useState(() => new Date().toISOString());
  const { receipt, profile } = settings;
  const sample: Order = {
    id: "sample", storeId: selectedStore?.id ?? "", cashierId: user?.id ?? "", cashierName: user?.name,
    createdAt, receiptNumber: t("settings.sample"), status: "completed",
    seller: {
      name: profile.storeName, nameAr: profile.storeNameAr, phone: profile.phone, address: profile.address, taxNumber: profile.taxNumber,
      currency: settings.currency.code, timezone: settings.localization.timezone, logoUrl: settings.sidebar.logoUrl, footer: receipt.footerNote,
    },
    items: [{
      id: "sample-water", productId: "water", name: "Water", nameAr: "مياه", unit: "piece", quantity: 2,
      unitPrice: 1.5, modifiers: [], lineTotal: 3,
    }],
    subtotal: 3, discount: 0, total: 3,
    payments: [{ id: "cash", method: "cash", amount: 3, tenderedAmount: 5, changeAmount: 2 }],
  };
  return <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(330px,0.8fr)]">
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <SettingsSection title={t("settings.print")}>
        <SettingToggle checked={receipt.enabled} label={t("settings.displayReceipt")}
          onChange={enabled => patch("receipt", { enabled, autoPrint: enabled && receipt.autoPrint })} />
        <SettingToggle checked={receipt.enabled && receipt.autoPrint} disabled={!receipt.enabled} label={t("settings.printAfter")}
          onChange={autoPrint => patch("receipt", { autoPrint })} />
        {!receipt.enabled && <p className="text-sm text-muted-foreground">{t("settings.noReceipt")}</p>}
      </SettingsSection>
      <SettingsSection title={t("settings.include")}>
        <Choice label={t("settings.width")} value={receipt.paperWidth} options={[["58mm", "58 mm"], ["80mm", "80 mm"]]}
          onChange={paperWidth => patch("receipt", { paperWidth })} />
        <div className="my-4 divide-y">
          {details.map(([key, label]) => <SettingToggle key={key} checked={receipt[key]} label={t(label)}
            onChange={value => patch("receipt", { [key]: value })} />)}
        </div>
        <Field label={t("settings.footer")}>{id => <Textarea id={id} value={receipt.footerNote ?? ""} rows={2} maxLength={500}
          onChange={event => patch("receipt", { footerNote: event.target.value })} />}</Field>
      </SettingsSection>
    </div>
    <section aria-label={t("settings.sample")} className="min-w-0 space-y-4 rounded-2xl bg-muted p-4 lg:sticky lg:top-4">
      <h2 className="text-center text-sm font-semibold">{t("settings.sample")} · <bdi>{receipt.paperWidth}</bdi></h2>
      <Receipt order={sample} preview={receipt} />
    </section>
  </div>;
}
