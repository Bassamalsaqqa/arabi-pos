import { useEffect, useRef, useState } from "react";
import { Camera, ScanLine } from "lucide-react";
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
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setValue("");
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

        <div className="rounded-xl border-2 border-dashed border-primary/40 bg-muted/40 aspect-[4/3] flex flex-col items-center justify-center gap-2 text-muted-foreground relative overflow-hidden">
          <Camera className="h-10 w-10 opacity-60" />
          <span className="text-xs font-medium px-3 text-center">{t("pos.scan.cameraOff")}</span>
          {/* Decorative scan line */}
          <div className="absolute inset-x-6 top-1/2 h-0.5 bg-primary/60 animate-pulse" aria-hidden />
        </div>

        <div className="space-y-2">
          <Label htmlFor="barcode-manual" className="text-sm">{t("pos.scan.manual")}</Label>
          <Input
            id="barcode-manual"
            ref={inputRef}
            inputMode="numeric"
            value={value}
            onChange={(e) => setValue(e.target.value)}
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
