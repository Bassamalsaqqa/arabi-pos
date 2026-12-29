import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DisclosureIndicator } from "@/components/DisclosureIndicator";
import { Monitor, Wallet } from "lucide-react";
import { useAuth } from "@/app/AuthProvider";
import { api } from "@/services/api";
import { ticketScope, unsettledTicket } from "@/services/ticketStorage";
import { AmountInput } from "@/components/AmountInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/hooks/useMoney";
import type { PosCartSnapshot } from "../types";
import { readMoney } from "@/utils/numbers";

interface OpenSessionDialogProps {
  open: boolean;
  onClose: () => void;
  /** An already open, shared shift only needs an active register. */
  onSubmit?: (openingFloat: number, note?: string) => void;
  submitting?: boolean;
  switching?: boolean;
  assign?: PosCartSnapshot;
}

export function OpenSessionDialog({ open, onClose, onSubmit, submitting, switching, assign }: OpenSessionDialogProps) {
  const { t } = useI18n();
  const money = useMoney();
  const { register, user, selectedStore, selectRegister, restricted } = useAuth();
  const devices = useQuery({
    queryKey: ["registers"],
    queryFn: api.staffAccess.listRegisters,
    enabled: open,
    retry: 1,
  });
  const active = (devices.data ?? []).filter(r => r.active);
  const inactive = !!devices.data?.length && !active.length;
  const recover = (id: string) => {
    try { return !!user && !!selectedStore && unsettledTicket(ticketScope(selectedStore.id, user.id, id)); }
    catch { return true; }
  };
  const waiting = (devices.data ?? []).filter(device => !device.active && recover(device.id));
  const [chosen, setChosen] = useState(register?.id ?? "");
  const selected = active.length === 1 ? active[0] : active.find(r => r.id === chosen);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const value = onSubmit ? readMoney(draft) : 0;
  const busy = selecting || submitting;
  const ready = devices.isSuccess && !devices.isFetching && (!devices.data.length || !!selected);
  const start = async () => {
    if (busy || !ready || value === null) return;
    if (selected && selected.id !== register?.id) {
      setSelecting(true);
      setError("");
      try {
        await selectRegister(selected.id, assign?.commandId);
      } catch (cause) {
        setError(cause instanceof Error && [t("auth.counted"), t("team.busyDevice")].includes(cause.message) ? cause.message : t("auth.switchFailure"));
        void devices.refetch();
        return;
      } finally {
        setSelecting(false);
      }
    }
    if (switching) onClose();
    onSubmit?.(value, note.trim() || undefined);
  };

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {onSubmit ? <Wallet /> : <Monitor />}
            {t(onSubmit ? "pos.openSessionInline" : "staff.selectRegister")}
          </DialogTitle>
          <DialogDescription>{t(onSubmit ? "pos.openSessionInlineHint" : "pos.registerHint")}</DialogDescription>
        </DialogHeader>
        {devices.isPending && <p role="status">{t("common.loading")}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {(devices.isError || inactive) && <div role="alert" className="space-y-2">
          <p>{t(inactive ? "pos.inactiveRegister" : "common.loadError")}</p>
          {restricted && inactive && user?.role === "owner" && devices.data?.map(device => (
            <Button variant="outline" key={device.id} className="h-auto min-h-11 w-full whitespace-normal" disabled={busy} onClick={async () => {
              setSelecting(true);
              setError("");
              try {
                await api.staffAccess.updateRegister(device.id, { active: true });
                await devices.refetch();
              } catch { setError(t("common.loadError")); }
              finally { setSelecting(false); }
            }}>{t("access.register")} · <bdi>{device.name}</bdi></Button>
          ))}
          <Button variant="outline" onClick={() => void devices.refetch()}>{t("common.retry")}</Button>
        </div>}
        {waiting.map(device => <p key={device.id} role="alert">
          <strong><bdi>{device.name}</bdi> · <bdi>{device.code}</bdi></strong> {t("pos.reactivate")}
        </p>)}
        {active.length === 1 && <p>{t("staff.register")} · <bdi>{active[0].name}</bdi> · <bdi>{active[0].code}</bdi></p>}
        {active.length > 1 && <label className="block">{t("staff.register")}
          <select id="register-choice" className="mt-1 block min-h-12 w-full rounded-lg border bg-background px-3"
            value={selected?.id ?? ""} disabled={busy} onChange={e => { setChosen(e.target.value); setError(""); }}>
            <option value="">{t("staff.selectRegister")}</option>
            {active.map(r => <option key={r.id} value={r.id}>{r.name} · {r.code}{recover(r.id) && " · " + t("pos.recoverRegister")}</option>)}
          </select>
        </label>}
        {switching && selected?.id === register?.id && <p role="status">{t("team.deviceSame")}</p>}
        {selected && recover(selected.id) && <p role="status">{t("pos.recoverRegister")}</p>}
        {assign && <div className="space-y-1 rounded-xl bg-muted p-3 text-base">
          <p className="font-medium">{t("team.carry")}</p>
          {assign.cashReceived > 0 && <p>{t("pos.cashTender")} · <bdi>{money(assign.cashReceived)}</bdi></p>}
          {assign.payments.map((payment, index) => <p key={index}>{t(`receipt.method.${payment.method}`)} · <bdi>{money(payment.amount)}</bdi></p>)}
        </div>}
        {onSubmit && <>
          <div className="space-y-2">
            <Label htmlFor="opening-float">{t("session.openingFloat")}</Label>
            <AmountInput id="opening-float" autoFocus value={draft} onValueChange={setDraft} required
              placeholder="0.00" className="h-14 text-2xl font-bold" />
          </div>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground">
              {t("session.openNote")} ({t("common.optional")})<DisclosureIndicator />
            </summary>
            <Textarea dir="auto" aria-label={t("session.openNote")} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} rows={2} />
          </details>
        </>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
          <Button size="lg" onClick={start} disabled={busy || !ready || value === null || (switching && selected?.id === register?.id)}>
            {t(busy ? "common.loading" : onSubmit ? "session.open" : "staff.useRegister")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
