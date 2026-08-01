import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Keyboard, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { toWesternDigits } from "@/utils/numbers";

interface BarcodeScanDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the entered/“scanned” barcode value. UI-only — no real camera. */
  onSubmit: (code: string) => void;
}

/**
 * UI-only barcode scan modal. Renders a faux camera viewport plus a manual
 * barcode entry field. No camera permissions are requested and no actual
 * scanning library is loaded.
 */
export function BarcodeScanDialog({ open, onClose, onSubmit }: BarcodeScanDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [diagnostic, setDiagnostic] = useState<"idle" | "manual" | "scanner">("idle");
  const inputRef = useRef<HTMLInputElement>(null);
  const startedAtRef = useRef(0);

  useEffect(() => {
    if (open) {
      setValue("");
      setDiagnostic("idle");
      startedAtRef.current = 0;
      // Focus manual entry after open.
      const id = window.setTimeout(() => inputRef.current?.focus(), 50);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="h-5 w-5 text-primary" />
            {t("pos.scan.title")}
          </DialogTitle>
          <DialogDescription>{t("pos.scan.hint")}</DialogDescription>
        </DialogHeader>

        <div className="rounded-md border bg-muted/30 p-4 flex items-center gap-3">
          {diagnostic === "scanner" ? <CheckCircle2 className="h-8 w-8 text-success" /> : <Keyboard className="h-8 w-8 text-primary" />}
          <div>
            <div className="text-sm font-medium">{t(diagnostic === "scanner" ? "pos.scan.scannerDetected" : "pos.scan.keyboardReady")}</div>
            <div className="text-xs text-muted-foreground">{t("pos.scan.keyboardHint")}</div>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="barcode-manual" className="text-sm">{t("pos.scan.manual")}</Label>
          <Input
            id="barcode-manual"
            ref={inputRef}
            inputMode="numeric"
            value={value}
            onChange={(event) => {
              const next = toWesternDigits(event.target.value);
              const now = performance.now();
              if (!value) startedAtRef.current = now;
              setValue(next);
              const averageDelay = next.length > 1 ? (now - startedAtRef.current) / (next.length - 1) : Number.POSITIVE_INFINITY;
              setDiagnostic(next.length >= 4 && averageDelay < 80 ? "scanner" : next ? "manual" : "idle");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSubmit();
              }
            }}
            className="h-12 text-end font-mono num text-lg tracking-wider"
            placeholder="0000000000000"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={!value.trim()}>
            {t("pos.scan.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
