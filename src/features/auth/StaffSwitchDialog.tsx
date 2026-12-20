import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Monitor, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { normalizeNumericInput } from "@/utils/numbers";

export function StaffSwitchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const { user, register, selectRegister, switchStaff } = useAuth();
  const [registerId, setRegisterId] = useState(register?.id ?? "");
  const [userId, setUserId] = useState("");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const devices = useQuery({
    queryKey: ["registers"],
    queryFn: () => api.staffAccess.listRegisters(),
    enabled: open,
  });
  const members = useQuery({
    queryKey: ["staff", "pin-users"],
    queryFn: () => api.staffAccess.listPinUsers(),
    enabled: open,
  });

  const registers = devices.data ?? [];
  const staff = members.data ?? [];
  const changingRegister = !!registerId && registerId !== register?.id;
  useEffect(() => {
    if (!open) return;
    setRegisterId(register?.id ?? "");
    setUserId(user?.id ?? "");
    setPin("");
  }, [open, register?.id, user?.id]);

  const submit = async () => {
    setSubmitting(true);
    try {
      if (changingRegister) await selectRegister(registerId);
      else if (userId && userId !== user?.id) await switchStaff(userId, pin);
      else return;
      toast.success(t("staff.ready"));
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setPin("");
      toast.error([t("auth.counted"), t("pos.storageFailed")].includes(message) ? message :
        t(changingRegister ? "auth.switchFailure" : "staff.wrongPin"));
    } finally {
      setSubmitting(false);
    }
  };

  const switchingUser = userId !== "" && userId !== user?.id;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t("staff.title")}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {(devices.isError || members.isError) && <Button variant="outline" onClick={() => {
            void devices.refetch();
            void members.refetch();
          }}>{t("common.retry")}</Button>}
          {(devices.isPending || members.isPending) && <p role="status">{t("common.loading")}</p>}
          {registers.some(r => r.active) && <div className="space-y-1.5">
            <Label htmlFor="register-choice">{t("staff.register")}</Label>
            <Select value={registerId} onValueChange={setRegisterId}>
              <SelectTrigger id="register-choice"><SelectValue placeholder={t("staff.selectRegister")} /></SelectTrigger>
              <SelectContent>
                {registers.filter((item) => item.active).map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    <span className="inline-flex items-center gap-2"><Monitor className="h-4 w-4" />{item.name}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>}
          <div className="space-y-1.5">
            <Label htmlFor="staff-choice">{t("staff.changeEmployee")}</Label>
            <Select disabled={changingRegister} value={userId} onValueChange={(value) => { setUserId(value); setPin(""); }}>
              <SelectTrigger id="staff-choice"><SelectValue placeholder={t("staff.changeEmployee")} /></SelectTrigger>
              <SelectContent>
                {staff.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    <span className="inline-flex items-center gap-2">
                      <UserRoundCheck className="h-4 w-4" />{item.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {switchingUser && !changingRegister && (
            <div className="space-y-1.5">
              <Label htmlFor="staff-pin">{t("staff.pin")}</Label>
              <Input
                id="staff-pin"
                value={pin}
                onChange={(event) => setPin(normalizeNumericInput(event.target.value).replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="off"
                type="password"
                className="h-14 text-center text-2xl"
                dir="ltr"
              />
            </div>
          )}
          <Button className="w-full h-12" disabled={(!changingRegister && (!switchingUser || pin.length < 4)) || submitting} onClick={submit}>
            {t(changingRegister ? "staff.useRegister" : "staff.continue")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
