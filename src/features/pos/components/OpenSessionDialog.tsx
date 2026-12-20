import { AmountInput } from "@/components/AmountInput";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/app/AuthProvider";
import { api } from "@/services/api";
import { useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnimatedButton } from "@/components/ui/animated-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { readMoney } from "@/utils/numbers";

interface OpenSessionDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (openingFloat: number, note?: string) => void;
  submitting?: boolean;
  /** When true, dialog cannot be dismissed without a session (POS context). */
  required?: boolean;
}

export function OpenSessionDialog({ open, onClose, onSubmit, submitting, required }: OpenSessionDialogProps) {
  const { t, locale } = useI18n();
  const { register, selectedStore, selectRegister } = useAuth();
  const devices = useQuery({
    queryKey: ["registers", selectedStore?.id, "opening"],
    queryFn: () => api.staffAccess.listRegisters(),
    enabled: open,
    retry: 1,
  });
  const active = (devices.data ?? []).filter(r => r.active);
  const [chosen, setChosen] = useState(register?.id ?? "");
  const selected = active.length === 1 ? active[0] : active.find(r => r.id === chosen);
  const [selecting, setSelecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = selecting || submitting;
  const ready = devices.isSuccess && !devices.isFetching && (!active.length || !!selected);
  const retry = locale === "ar" ? "تعذّر تحديد جهاز الكاشير. حاول مجدداً" : "Could not select a register. Try again";
  const [draft, setDraft] = useState("");
  const v = readMoney(draft);
  const [note, setNote] = useState("");

  const start = async () => {
    if (busy || !ready || v === null) return;
    if (selected && selected.id !== register?.id) {
      setSelecting(true);
      setFailed(false);
      try {
        await selectRegister(selected.id);
      } catch {
        setFailed(true);
        return;
      } finally {
        setSelecting(false);
      }
    }
    onSubmit(v, note.trim() || undefined);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !required && !busy) onClose(); }}>
      <DialogContent
        className="max-w-md max-h-[92dvh] overflow-y-auto"
        onPointerDownOutside={(e) => required && e.preventDefault()}
        onEscapeKeyDown={(e) => required && e.preventDefault()}
      >
        <DialogHeader>
          <div className="h-12 w-12 rounded-xl bg-primary-soft text-primary flex items-center justify-center mb-2">
            <Wallet className="h-6 w-6" />
          </div>
          <DialogTitle>{t("pos.openSessionInline")}</DialogTitle>
          <DialogDescription>{t("pos.openSessionInlineHint")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {devices.isPending && <p role="status">{locale === "ar" ? "جارٍ تحميل الأجهزة…" : "Loading registers…"}</p>}
          {(devices.isError || failed) && (
            <Button type="button" variant="outline" onClick={() => { setFailed(false); void devices.refetch(); }}>{retry}</Button>
          )}
          {active.length === 1 && <p>{t("staff.register")} · <bdi>{active[0].name}</bdi></p>}
          {active.length > 1 && (
            <label className="block">{t("staff.register")}
              <select className="mt-1 block w-full min-h-12 rounded-lg border bg-background px-3"
                value={selected?.id ?? ""} disabled={busy} onChange={e => { setChosen(e.target.value); setFailed(false); }}>
                <option value="">{t("staff.selectRegister")}</option>
                {active.map(r => <option key={r.id} value={r.id}>{r.name} · {r.code}</option>)}
              </select>
            </label>
          )}
          <div className="space-y-2">
            <Label htmlFor="opening-float" className="text-sm font-semibold">
              {t("session.openingFloat")} <span className="text-destructive">*</span>
            </Label>
            <AmountInput
              id="opening-float"
              autoFocus value={draft}
              onValueChange={setDraft}
              placeholder="0"
              className="h-14 text-end text-2xl font-bold num"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="opening-note" className="text-sm">
              {t("session.openNote")}{" "}
              <span className="text-xs text-muted-foreground font-normal">({t("common.optional")})</span>
            </Label>
            <Textarea
              id="opening-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("session.notePlaceholder")}
              rows={2}
              className="resize-none"
            />
          </div>
        </div>

        <DialogFooter>
          {!required && (
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
          )}
          <AnimatedButton
            variant="flip"
            onClick={() => void start()}
            disabled={busy || !ready || v === null}
            doneLabel={t("session.open")}
          >
            {t("session.open")}
          </AnimatedButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
