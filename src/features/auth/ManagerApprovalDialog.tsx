import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import type { ApprovalAction, ApprovalGrant } from "@/types";
import { normalizeNumericInput } from "@/utils/numbers";

export function ManagerApprovalDialog({
  action,
  open,
  onClose,
  onApproved,
}: {
  action: ApprovalAction;
  open: boolean;
  onClose: () => void;
  onApproved: (grant: ApprovalGrant) => void;
}) {
  const { t } = useI18n();
  const [approverId, setApproverId] = useState("");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { data: staff = [] } = useQuery({
    queryKey: ["staff", "pin-users"],
    queryFn: () => api.staffAccess.listPinUsers(),
    enabled: open,
  });
  const approvers = staff.filter((item) => item.role === "owner" || item.role === "manager");

  const submit = async () => {
    setSubmitting(true);
    try {
      const grant = await api.staffAccess.approve(approverId, pin, action);
      setPin("");
      onApproved(grant);
    } catch {
      setPin("");
      toast.error(t("staff.wrongPin"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />{t("approval.title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="manager-choice">{t("approval.manager")}</Label>
            <Select value={approverId} onValueChange={setApproverId}>
              <SelectTrigger id="manager-choice"><SelectValue placeholder={t("approval.selectManager")} /></SelectTrigger>
              <SelectContent>
                {approvers.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="approval-pin">{t("staff.pin")}</Label>
            <Input
              id="approval-pin"
              value={pin}
              onChange={(event) => setPin(normalizeNumericInput(event.target.value).replace(/\D/g, "").slice(0, 6))}
              type="password"
              inputMode="numeric"
              autoComplete="off"
              className="h-14 text-center text-2xl"
              dir="ltr"
            />
          </div>
          <Button className="w-full h-12" disabled={!approverId || pin.length < 4 || submitting} onClick={submit}>
            {t("approval.authorize")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
