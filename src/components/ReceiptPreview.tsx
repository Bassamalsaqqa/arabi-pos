import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";
import type { useReceiptPrint } from "@/hooks/useReceiptPrint";

interface ReceiptPreviewProps {
  title: string;
  onClose: () => void;
  printer: ReturnType<typeof useReceiptPrint>;
  recordCopy: () => Promise<boolean>;
  ready?: boolean;
  controls?: ReactNode;
  children: ReactNode;
}

export function ReceiptPreview({ title, onClose, printer, recordCopy, ready = true, controls, children }: ReceiptPreviewProps) {
  const { t } = useI18n();
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="max-w-md grid-rows-[auto_minmax(5rem,1fr)_auto] gap-3">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="scroll-soft overflow-y-auto rounded-lg border bg-muted p-1.5" tabIndex={0} role="region" aria-label={title}>
          {children}
        </div>
        <div className="space-y-2">
          {printer.duplicate && <>
            {controls}
            <p className="text-sm text-muted-foreground">{t("receipt.reprintAudit")}</p>
          </>}
          {printer.error && <p role="alert" className="text-sm text-destructive">{t(printer.error)}</p>}
          <DialogFooter className="flex-row [&>button]:w-auto">
            <Button variant="outline" onClick={onClose}>{t("common.close")}</Button>
            <Button size="lg" className="flex-1 whitespace-normal px-3" disabled={!ready || printer.pending}
              onClick={() => void printer.print(recordCopy)}>
              <Printer /> {t(printer.pending ? "common.loading" : "receipt.printNow")}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
