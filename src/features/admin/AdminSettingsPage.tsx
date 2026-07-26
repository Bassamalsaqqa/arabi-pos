import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { AdminShell } from "./AdminShell";
import { AdminPageHeader } from "./components/AdminBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { normalizeNumericInput } from "@/utils/numbers";

export default function AdminSettingsPage() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "security-settings"], queryFn: api.admin.getSecuritySettings });
  const [minimum, setMinimum] = useState("6");
  useEffect(() => { if (data) setMinimum(String(data.minimumPasswordLength)); }, [data]);
  const mutation = useMutation({
    mutationFn: () => api.admin.updateSecuritySettings({ minimumPasswordLength: Number(minimum) }),
    onSuccess: (next) => {
      qc.setQueryData(["admin", "security-settings"], next);
      toast.success(ar ? "تم حفظ سياسة كلمة المرور" : "Password policy saved");
    },
  });
  const value = Number(minimum);

  return (
    <AdminShell>
      <AdminPageHeader title={ar ? "إعدادات الأمان" : "Security settings"} subtitle={ar ? "سياسات عامة لجميع حسابات المتاجر." : "Platform-wide policies for merchant accounts."} />
      <div className="mt-6 max-w-2xl surface-panel p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 text-primary" />
          <div className="flex-1">
            <h2 className="font-semibold">{ar ? "الحد الأدنى لطول كلمة المرور" : "Minimum password length"}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{ar ? "يطبق عند إنشاء مستخدم أو تغيير كلمة مروره. لا يغير كلمات المرور الحالية." : "Applied when creating users or changing passwords. Existing passwords are not changed."}</p>
            <Input className="mt-4 w-32 num" inputMode="numeric" value={minimum} onChange={(event) => setMinimum(normalizeNumericInput(event.target.value))} />
            <p className="mt-2 text-xs text-muted-foreground">{ar ? "القيمة المسموحة من 6 إلى 64." : "Allowed range: 6 to 64."}</p>
            <Button className="mt-4" disabled={!Number.isInteger(value) || value < 6 || value > 64 || mutation.isPending} onClick={() => mutation.mutate()}>
              {ar ? "حفظ" : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </AdminShell>
  );
}
