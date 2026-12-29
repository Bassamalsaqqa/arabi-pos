import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Printer } from "lucide-react";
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
  const regionId = useId();
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  const [jump, setJump] = useState<"down" | "top">();
  useLayoutEffect(() => {
    if (!region) return;
    const update = () => {
      const end = region.scrollHeight - region.clientHeight;
      setJump(end <= 1 ? undefined : region.scrollTop < end - 1 ? "down" : "top");
    };
    const observer = new ResizeObserver(update);
    observer.observe(region);
    if (region.firstElementChild) observer.observe(region.firstElementChild);
    region.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      region.removeEventListener("scroll", update);
    };
  }, [region]);
  const scroll = () => {
    if (region) region.scrollTop = jump === "down" ? region.scrollTop + Math.max(44, region.clientHeight - 44) : 0;
  };
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="receipt-preview max-w-md grid-rows-[auto_minmax(5rem,1fr)_auto] gap-3">
        <DialogHeader className="min-h-9 flex-row items-center justify-between pe-10">
          <DialogTitle>{title}</DialogTitle>
          {jump && <Button variant="ghost" size="sm" className="shrink-0 gap-1 px-2 text-primary" aria-controls={regionId} onClick={scroll}>
            {jump === "down" ? <>{t("receipt.down")}<ChevronDown aria-hidden /></>
              : <>{t("receipt.top")}<ChevronUp aria-hidden /></>}
          </Button>}
        </DialogHeader>
        <div id={regionId} ref={setRegion} className="scroll-soft overflow-y-auto rounded-lg border bg-muted p-1.5" tabIndex={0} role="region" aria-label={title}>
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
