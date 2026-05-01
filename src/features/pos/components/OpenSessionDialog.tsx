import { useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { parseLocalizedNumber } from "@/utils/numbers";

interface OpenSessionDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (openingFloat: number) => void;
  submitting?: boolean;
  /** When true, dialog cannot be dismissed without a session (POS context). */
  required?: boolean;
}

export function OpenSessionDialog({ open, onClose, onSubmit, submitting, required }: OpenSessionDialogProps) {
  const { t } = useI18n();
  const [v, setV] = useState(0);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !required) onClose(); }}>
      <DialogContent className="max-w-md" onPointerDownOutside={(e) => required && e.preventDefault()} onEscapeKeyDown={(e) => required && e.preventDefault()}>
        <DialogHeader>
          <div className="h-12 w-12 rounded-xl bg-primary-soft text-primary flex items-center justify-center mb-2">
            <Wallet className="h-6 w-6" />
          </div>
          <DialogTitle>{t("pos.openSessionInline")}</DialogTitle>
          <DialogDescription>{t("pos.openSessionInlineHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label className="text-sm font-semibold">{t("session.openingFloat")}</Label>
          <Input
            type="text"
            inputMode="decimal"
            autoFocus
            value={v || ""}
            onChange={(e) => setV(parseLocalizedNumber(e.target.value) || 0)}
            placeholder="0"
            className="h-14 text-end text-2xl font-bold num"
          />
        </div>
        <DialogFooter>
          {!required && (
            <Button variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          )}
          <Button onClick={() => onSubmit(v)} disabled={submitting} className="bg-gradient-primary">
            {t("session.open")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
