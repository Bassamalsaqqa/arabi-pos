import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AdminShell } from "./AdminShell";
import { AdminPageHeader } from "./components/AdminBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { normalizeNumericInput } from "@/utils/numbers";

export default function AdminSettingsPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "security-settings"], queryFn: api.admin.getSecuritySettings });
  const [minimum, setMinimum] = useState("6");
  const [trialDays, setTrialDays] = useState("14");

  useEffect(() => {
    if (data) {
      setMinimum(String(data.minimumPasswordLength));
      setTrialDays(String(data.trialDurationDays));
    }
  }, [data]);

  const mutation = useMutation({
    mutationFn: () => api.admin.updateSecuritySettings({ minimumPasswordLength: Number(minimum), trialDurationDays: Number(trialDays) }),
    onSuccess: (next) => {
      qc.setQueryData(["admin", "security-settings"], next);
      toast.success(t("admin.settings.saved"));
    },
  });
  const passwordValue = Number(minimum);
  const trialValue = Number(trialDays);
  const invalid = !Number.isInteger(passwordValue) || passwordValue < 6 || passwordValue > 64
    || !Number.isInteger(trialValue) || trialValue < 1 || trialValue > 90;

  return (
    <AdminShell>
      <AdminPageHeader title={t("admin.settings.title")} subtitle={t("admin.settings.subtitle")} />
      <div className="mt-6 grid max-w-4xl gap-4 md:grid-cols-2">
        <SettingCard icon={<ShieldCheck className="h-5 w-5" />} title={t("admin.settings.passwordTitle")} help={t("admin.settings.passwordHelp")}>
          <Input className="mt-4 w-32 num" inputMode="numeric" value={minimum} onChange={(event) => setMinimum(normalizeNumericInput(event.target.value))} />
          <p className="mt-2 text-xs text-muted-foreground">{t("admin.settings.passwordRange")}</p>
        </SettingCard>
        <SettingCard icon={<CalendarClock className="h-5 w-5" />} title={t("admin.settings.trialTitle")} help={t("admin.settings.trialHelp")}>
          <Input className="mt-4 w-32 num" inputMode="numeric" value={trialDays} onChange={(event) => setTrialDays(normalizeNumericInput(event.target.value))} />
          <p className="mt-2 text-xs text-muted-foreground">{t("admin.settings.trialRange")}</p>
        </SettingCard>
        <Button className="md:col-span-2 md:w-fit" disabled={invalid || mutation.isPending} onClick={() => mutation.mutate()}>{t("admin.save")}</Button>
      </div>
    </AdminShell>
  );
}

function SettingCard({ icon, title, help, children }: { icon: React.ReactNode; title: string; help: string; children: React.ReactNode }) {
  return (
    <div className="surface-panel p-5">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-primary">{icon}</span>
        <div className="flex-1"><h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{help}</p>{children}</div>
      </div>
    </div>
  );
}
