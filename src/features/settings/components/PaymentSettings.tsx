import { Banknote, CircleDollarSign, CreditCard, UserRound } from "lucide-react";
import { AmountInput } from "@/components/AmountInput";
import { useI18n } from "@/i18n/I18nProvider";
import type { StorePaymentSettings } from "@/types";
import { readMoney } from "@/utils/numbers";
import { Field, SettingToggle, type Editor } from "./SettingsControls";
import { SettingsSection } from "./SettingsSection";

const methods = [
  ["cashEnabled", "cash", "settings.cashHint", Banknote],
  ["cardEnabled", "card", "settings.cardHint", CreditCard],
  ["debtEnabled", "debt", "settings.debtHint", UserRound],
  ["storeCreditEnabled", "store_credit", "settings.creditHint", CircleDollarSign],
] as const;

export function PaymentSettings({ settings, patch, paymentLocks, limit, setLimit, threshold, setThreshold }: Editor & {
  paymentLocks: Partial<StorePaymentSettings>;
  limit: string;
  setLimit: (value: string) => void;
  threshold: string;
  setThreshold: (value: string) => void;
}) {
  const { t } = useI18n();
  const control = settings.cashControl;
  const managerOnly = settings.operations.permissionMode === "manager_pin_optional";
  return <div className="grid items-start gap-4 sm:gap-6 xl:grid-cols-2">
    <div className="space-y-4 sm:space-y-6">
      <SettingsSection title={t("settings.methods")}>
        <div className="divide-y">
          {methods.map(([key, method, hint, Icon]) => {
            const locked = paymentLocks?.[key];
            const lockHint = key === "cashEnabled" ? "settings.cashLocked" : "settings.creditLocked";
            return <div key={key} data-payment-method={method}>
              <SettingToggle icon={<Icon className="size-5 shrink-0 text-muted-foreground" />} checked={settings.payments[key]}
                disabled={locked && settings.payments[key]} hint={t(locked ? lockHint : hint)}
                onChange={enabled => patch("payments", { [key]: enabled })} label={t(`receipt.method.${method}`)} />
            </div>;
          })}
        </div>
      </SettingsSection>
      <SettingsSection title={t("ops.permissionMode")} description={t("settings.controlledHint")}>
        <SettingToggle checked={managerOnly} label={t("settings.controlled")} onChange={checked =>
          patch("operations", { permissionMode: checked ? "manager_pin_optional" : "cashier_self_service" })} />
        {!managerOnly && <Field className="mt-4" label={t("settings.limit")}>{id =>
          <AmountInput id={id} value={limit} onValueChange={setLimit} aria-invalid={limit === "" || (readMoney(limit) ?? 101) > 100} />}</Field>}
      </SettingsSection>
    </div>
    <SettingsSection title={t("settings.drawer")}>
      <div className="divide-y">
        <SettingToggle label={t("settings.blind")} hint={t("settings.blindHint")} checked={control.blindClose}
          onChange={blindClose => patch("cashControl", { blindClose })} />
        <SettingToggle label={t("settings.count")} hint={t("settings.countHint")} checked={control.denominationCountEnabled}
          onChange={denominationCountEnabled => patch("cashControl", { denominationCountEnabled })} />
        <SettingToggle label={t("settings.holds")} hint={t("settings.holdsHint")} checked={control.blockCloseWithHeldOrders}
          onChange={blockCloseWithHeldOrders => patch("cashControl", { blockCloseWithHeldOrders })} />
      </div>
      <Field className="mt-4" label={t("settings.threshold")}>{id =>
        <AmountInput id={id} value={threshold} onValueChange={setThreshold}
          aria-invalid={threshold === "" || (readMoney(threshold) ?? Infinity) > 999999999.99} />}</Field>
    </SettingsSection>
  </div>;
}
