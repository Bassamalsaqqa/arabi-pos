import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import { toWesternDigits } from "@/utils/numbers";

export function StaffSwitchDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { user, register, switchStaff } = useAuth();
  const [userId, setUserId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const members = useQuery({ queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, staleTime: 0 });
  const staff = (members.data ?? []).filter(item => item.id !== user?.id);
  const invalidPin = !!pin && !/^\d{1,6}$/.test(pin);
  const ready = members.isSuccess && staff.some(item => item.id === userId) && /^\d{4,6}$/.test(pin);
  const submit = async () => {
    if (!ready || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await switchStaff(userId, pin);
      toast.success(t("staff.ready"));
      onClose();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      setPin("");
      setError([t("auth.counted"), t("pos.storageFailed")].includes(message) ? message :
        cause instanceof ApiError && cause.status === 429 ? t("login.attempts") :
          cause instanceof ApiError && cause.status === 422 ? t("staff.wrongPin") : t("login.offline"));
      if (cause instanceof ApiError && cause.status === 422) void members.refetch();
    } finally {
      setSubmitting(false);
    }
  };
  return <Dialog open onOpenChange={open => { if (!open && !submitting) onClose(); }}>
    <DialogContent className="sm:max-w-md" aria-busy={submitting}>
      <DialogHeader>
        <DialogTitle>{t("staff.changeEmployee")}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {t("staff.employee")} · <bdi>{user?.name}</bdi> · <bdi>{user?.username}</bdi>
          {register && <> · <bdi>{register.name}</bdi> · <bdi>{register.code}</bdi></>}
        </DialogDescription>
      </DialogHeader>
      {members.isPending || members.isError ? <QueryState query={members} /> : !staff.length ?
        <p className="text-sm">{t("team.noSwitch")}</p> :
        <form className="grid min-w-0 gap-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
          <label className="grid min-w-0 gap-2 font-medium">{t("team.next")}
            <NativeSelect id="staff-choice" disabled={submitting} value={userId} onChange={event => {
              setUserId(event.target.value); setPin(""); setError("");
            }}>
              <option value="">{t("team.next")}</option>
              {staff.map(item => <option key={item.id} value={item.id}>{item.name} · {item.username}</option>)}
            </NativeSelect>
          </label>
          {userId && <label className="grid min-w-0 gap-2 font-medium">{t("staff.pin")}
            <Input autoFocus id="staff-pin" value={pin} aria-invalid={invalidPin} aria-describedby={invalidPin || error ? "staff-error" : undefined} disabled={submitting}
              onChange={e => { setPin(toWesternDigits(e.target.value)); setError(""); }}
              inputMode="numeric" autoComplete="off" type="password" className="h-14 text-center text-2xl md:text-2xl" dir="ltr" />
          </label>}
          {(invalidPin || error) && <p id="staff-error" role="alert" className="text-sm text-destructive">{invalidPin ? t("staff.pinLength") : error}</p>}
          <Button className="min-h-12 whitespace-normal" disabled={!ready || submitting} type="submit">{t(submitting ? "common.loading" : "staff.continue")}</Button>
        </form>}
    </DialogContent>
  </Dialog>;
}
