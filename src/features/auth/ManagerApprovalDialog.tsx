import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { ApprovalAction, ApprovalGrant, ApprovalOperation } from "@/types";
import { toWesternDigits } from "@/utils/numbers";

interface ApprovalProps {
  action: ApprovalAction;
  operation: ApprovalOperation;
  summary: string;
  onClose: () => void;
  onApproved: (grant: ApprovalGrant) => void;
}

export function ManagerApprovalDialog({ action, operation, summary, onClose, onApproved }: ApprovalProps) {
  const { t } = useI18n();
  const network = useNetworkStatus();
  const [selected, select] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const staff = useQuery({ queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, staleTime: 0 });
  const approvers = staff.data?.filter(item => item.role === "owner" || item.role === "manager") ?? [];
  const id = approvers.length === 1 ? approvers[0].id : approvers.find(person => person.id === selected)?.id;
  const valid = /^[0-9]{4,6}$/.test(pin);
  const submit = async () => {
    if (!id || !valid || pending || !staff.isSuccess) return;
    setPending(true);
    setError("");
    try {
      if (network.status === "offline") await network.retry();
      const grant = await api.staffAccess.approve(id, pin, action, operation);
      onApproved(grant);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 429 ? t("login.attempts")
        : cause instanceof ApiError && cause.status === 422 ? (cause.fields?.pin ? t("staff.wrongPin") : t("approval.detailsChanged"))
          : t("login.offline"));
    } finally {
      setPin("");
      setPending(false);
    }
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-h-[94dvh] overflow-y-auto sm:max-w-sm">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><ShieldCheck className="size-5" />{t("approval.title")}</DialogTitle>
        <DialogDescription className="max-h-[34dvh] overflow-y-auto whitespace-pre-line break-words text-base font-semibold text-foreground">{summary}</DialogDescription>
      </DialogHeader>
      {!staff.isSuccess ? <QueryState query={staff} /> : !approvers.length ? <div className="grid gap-3">
        <p role="status">{t("approval.none")}</p>
        <Button variant="outline" onClick={() => void staff.refetch()}>{t("common.retry")}</Button>
      </div> : <>
        {approvers.length === 1 ? <p>{t("approval.manager")} · <bdi className="font-semibold">{approvers[0].name}</bdi> · <bdi>{approvers[0].username}</bdi></p>
          : <div className="space-y-2">
            <Label htmlFor="manager-choice">{t("approval.manager")}</Label>
            <Select value={selected} disabled={pending} onValueChange={value => { select(value); setPin(""); setError(""); }}>
              <SelectTrigger id="manager-choice"><SelectValue placeholder={t("approval.selectManager")} /></SelectTrigger>
              <SelectContent>
                {approvers.map(item => <SelectItem key={item.id} value={item.id}><bdi>{item.name}</bdi> · <bdi>{item.username}</bdi></SelectItem>)}
              </SelectContent>
            </Select>
          </div>}
        <div className="space-y-2">
          <Label htmlFor="approval-pin">{t("staff.pin")}</Label>
          <Input id="approval-pin" value={pin} disabled={pending || !id} type="password" inputMode="numeric" autoComplete="off"
            className="h-14 text-center text-2xl" dir="ltr" aria-invalid={!!error || (!!pin && !/^[0-9]{1,6}$/.test(pin))}
            onChange={event => { setPin(toWesternDigits(event.target.value)); setError(""); }} />
          {(error || (!!pin && !/^[0-9]{1,6}$/.test(pin))) && <p role="alert" className="text-sm text-destructive">{error || t("staff.pinLength")}</p>}
        </div>
        <Button size="lg" disabled={!id || !valid || pending} onClick={submit}>{t(pending ? "common.loading" : "approval.authorize")}</Button>
      </>}
    </DialogContent>
  </Dialog>;
}
