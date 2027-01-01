import { useState, type ReactNode } from "react";
import { ScanLine } from "lucide-react";
import { CameraScan } from "@/components/CameraScan";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { toWesternDigits } from "@/utils/numbers";
import { useBarcodeEntry } from "../hooks/useBarcodeEntry";

interface BarcodeScanDialogProps {
  onClose: () => void;
  pending?: boolean;
  onSubmit: React.ComponentProps<typeof CameraScan>["onScan"];
  children: ReactNode;
}

export function BarcodeScanDialog({ onClose, onSubmit, pending, children }: BarcodeScanDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState("");

  const submit = (code: string) => {
    if (!code.trim()) return;
    onSubmit(code.trim());
    onClose();
  };
  const entry = useBarcodeEntry(submit);
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-md" onOpenAutoFocus={event => {
        if (window.matchMedia("(pointer: fine)").matches) {
          event.preventDefault();
          entry.ref.current?.focus();
        }
      }}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="h-5 w-5 text-primary" />
            {t("pos.scan.title")}
          </DialogTitle>
          <DialogDescription className="text-base">{t("pos.scan.keyboardHint")}</DialogDescription>
        </DialogHeader>
        <CameraScan continuous startDisabled={pending} onScan={onSubmit} className="h-auto min-h-12 w-full px-3 py-2 after:content-[attr(aria-label)]">
          {children}
        </CameraScan>
        <div className="space-y-2">
          <Label htmlFor="barcode-manual" className="text-sm">{t("pos.scan.manual")}</Label>
          <Input
            id="barcode-manual"
            {...entry}
            value={value}
            onChange={event => setValue(toWesternDigits(event.target.value))}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            className="num h-12 font-mono text-lg"
            placeholder="0000000000000"
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="button" onClick={() => submit(value)} disabled={!value.trim()}>{t("pos.scan.submit")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
