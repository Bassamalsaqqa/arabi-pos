import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { QueryState } from "@/components/QueryState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { useMerchantSession } from "@/hooks/useMerchantSession";
import { useAuth } from "@/app/AuthProvider";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { useI18n } from "@/i18n/I18nProvider";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { ApprovalAction, ApprovalGrant, ApprovalOperation, CustomerDebt, Order, PinUser, SettlementOperation } from "@/types";
import { toWesternDigits } from "@/utils/numbers";
import { RequestOwnerReview } from "./RequestOwnerReview";

type ApprovalProps = {
  summary: string;
  onClose: () => void;
  isSaleCurrent?: () => boolean;
} & ({
  action: ApprovalAction;
  operation: ApprovalOperation;
  onApproved: (grant: ApprovalGrant) => void;
  onReviewChanged?: () => void;
} | {
  action: "settle";
  operation: SettlementOperation;
  inspection?: string;
  recovery?: { supervisors: PinUser[]; verify: (person: PinUser) => Promise<boolean> };
  funds?: "cash" | "transfer" | "reversal";
  returnedCashCents?: number;
  onSettled: (document: Order | CustomerDebt) => void | Promise<void>;
});

export function ManagerApprovalDialog(props: ApprovalProps) {
  const { action, summary, onClose } = props;
  const { user, restricted } = useAuth();
  const currentSession = useMerchantSession();
  const [interrupted] = useState(restricted);
  const settlement = action === "settle";
  const recovery = settlement ? props.recovery : undefined;
  const confirmation = !settlement ? "access.attest"
    : props.returnedCashCents ? "tender.payoutMatch"
    : props.funds === "transfer" ? "tender.bankMatch"
    : props.funds === "reversal" ? "tender.reverseMatch"
    : props.operation.path === "orders" || props.funds === "cash"
      ? "access.attest" : "access.terminalVerified";
  const [reason, setReason] = useState("");
  const [checked, setChecked] = useState(false);
  const [owner, setOwnerPassword] = useState(false);
  const { t } = useI18n();
  const network = useNetworkStatus();
  const [selected, select] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const staff = useQuery({ queryKey: ["staff", "pin-users"], queryFn: api.staffAccess.listPinUsers, enabled: !recovery, staleTime: 0 });
  const approvers = recovery?.supervisors ?? staff.data?.filter(item => item.role === "owner" || item.role === "manager") ?? [];
  const ownAccount = settlement && !recovery && user?.role === "owner" && !approvers.some(p => p.id === user.id);
  const password = ownAccount && (!approvers.length || owner);
  const id = password ? user.id : approvers.length === 1 ? approvers[0].id : approvers.find(person => person.id === selected)?.id;
  const invalidPin = !password && !!pin && !/^[0-9]{1,6}$/.test(pin);
  const valid = (password ? !!pin : /^[0-9]{4,6}$/.test(pin)) && (!settlement || (!!reason.trim() && checked));
  const submit = async () => {
    if (!id || !valid || pending || (!recovery && !staff.isSuccess) || !currentSession()) return;
    setPending(true);
    setError("");
    try {
      if (network.status === "offline") await network.retry();
      if (!currentSession()) return;
      if (props.action === "settle") {
        if (recovery) {
          const person = recovery.supervisors.find(item => item.id === id);
          if (!person || !await recovery.verify(person) || !currentSession()) return;
        }
        if (props.operation.path === "orders" && !props.isSaleCurrent?.()) return;
        const document = await api.staffAccess.settle({
          returnedCashCents: props.returnedCashCents,
          approverUserId: id, ...(password ? { password: pin } : { pin }), operation: props.operation, verified: true, reason: reason.trim(),
        });
        if (currentSession()) await props.onSettled(document);
      } else {
        if (props.isSaleCurrent && !props.isSaleCurrent()) return;
        const grant = await api.staffAccess.approve(id, pin, props.action, props.operation);
        if (currentSession() && (!props.isSaleCurrent || props.isSaleCurrent())) props.onApproved(grant);
      }
    } catch (cause) {
      if (!currentSession()) return;
      if (recovery) {
        setChecked(false);
        if (!(cause instanceof ApiError && (cause.fields?.pin || cause.status === 429))) {
          onClose(); // Check the original receipt again, including after an uncertain reply.
          return;
        }
      }
      if (props.action === "settle" && cause instanceof ApiError && cause.fields?.competingVoid) {
        onClose(); // The drawer will inspect the saved request again before offering any action.
        return;
      }
      if (props.action !== "settle" && cause instanceof ApiError && cause.fields?.review && props.onReviewChanged) {
        props.onReviewChanged();
        return;
      }
      setError(cause instanceof ApiError && cause.status === 429 ? t("login.attempts")
        : cause instanceof ApiError && cause.status === 422 ? (cause.fields?.pin || cause.fields?.password ? t(password ? "access.ownerWrong" : "staff.wrongPin") : t("approval.detailsChanged"))
          : t(settlement ? "access.notPosted" : "login.offline"));
    } finally {
      setPin("");
      setPending(false);
    }
  };
  if (props.action === "settle" && !recovery && interrupted && user?.role === "cashier" && staff.isSuccess && !approvers.length
    && (props.operation.path === "orders" || (props.funds === "cash" && props.operation.path.endsWith("/payments")))) {
    return <RequestOwnerReview key={props.operation.idempotencyKey} {...props} />;
  }
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="sm:max-w-md [overflow-wrap:anywhere]">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><ShieldCheck className="size-5" />{t("approval.title")}</DialogTitle>
        <DialogDescription tabIndex={0} className="max-h-[34dvh] overflow-y-auto whitespace-pre-line text-base font-semibold text-foreground">{summary}</DialogDescription>
      </DialogHeader>
      {!recovery && !staff.isSuccess ? <QueryState query={staff} /> : !approvers.length && !password ? <div className="grid gap-4">
        <p role="status">{t("approval.none")}</p>
        <Button variant="outline" onClick={() => void staff.refetch()}>{t("common.retry")}</Button>
      </div> : <>
        {password ? <p>{t("access.ownerProof")}</p> : approvers.length === 1 ? <p>{t("approval.manager")} · <bdi className="font-semibold">{approvers[0].name}</bdi> · <bdi>{approvers[0].username}</bdi></p>
          : <div className="space-y-2">
            <Label htmlFor="manager-choice">{t("approval.manager")}</Label>
            <Select value={selected} disabled={pending} onValueChange={value => { select(value); setPin(""); setError(""); if (recovery) setChecked(false); }}>
              <SelectTrigger id="manager-choice" className="h-auto min-h-11 text-base [&>span]:line-clamp-none"><SelectValue placeholder={t("approval.selectManager")} /></SelectTrigger>
              <SelectContent>
                {approvers.map(item => <SelectItem key={item.id} value={item.id} className="min-h-11 text-base"><bdi>{item.name}</bdi> · <bdi>{item.username}</bdi></SelectItem>)}
              </SelectContent>
            </Select>
          </div>}
        {ownAccount && approvers.length > 0 && <Button disabled={pending} variant="link"
          onClick={() => { setOwnerPassword(!owner); setPin(""); setError(""); }}>{t(password ? "staff.pin" : "access.ownerPassword")}</Button>}
        {settlement && <>
          <div className="space-y-2">
            <Label htmlFor="settlement-reason">{t("access.reason")}</Label>
            <Input id="settlement-reason" dir="auto" required maxLength={500} value={reason} disabled={pending} onChange={event => setReason(event.target.value)} />
          </div>
          <Label className="flex min-h-11 cursor-pointer items-center gap-3 text-base leading-relaxed">
            <Checkbox checked={checked} onCheckedChange={value => setChecked(value === true)} disabled={pending} className="size-5 shrink-0" />
            {t(confirmation)}
          </Label>
        </>}
        <div className="space-y-2">
          <Label htmlFor="approval-pin">{t(password ? "access.ownerPassword" : "staff.pin")}</Label>
          <Input id="approval-pin" value={pin} disabled={pending || !id} type="password" inputMode={password ? "text" : "numeric"} autoComplete="off"
            className="h-14 text-center text-2xl md:text-2xl" dir="ltr" aria-invalid={!!error || invalidPin}
            aria-describedby={error || invalidPin ? "approval-error" : undefined}
            onChange={event => { setPin(password ? event.target.value : toWesternDigits(event.target.value)); setError(""); }} />
          {(error || invalidPin) && <p id="approval-error" role="alert" className="text-sm text-destructive">{error || t("staff.pinLength")}</p>}
        </div>
        <Button size="lg" className="h-auto min-h-11 whitespace-normal" data-testid={settlement ? "approve-verified" : undefined}
          disabled={!id || !valid || pending} onClick={submit}>{t(pending ? "common.loading" : settlement ? "access.record" : "approval.authorize")}</Button>
      </>}
    </DialogContent>
  </Dialog>;
}
