import { Download } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useCsvFilename } from "@/hooks/useCsvFilename";
import { useI18n } from "@/i18n/I18nProvider";
import type { ReportCsvExport } from "@/services/api/reports";
import { ApiError } from "@/services/http";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

export interface CsvChoice {
  label: string;
  description?: string;
  download: () => Promise<ReportCsvExport>;
}

export function CsvExport({ choices, disabled }: {
  choices: CsvChoice[];
  disabled?: boolean;
}) {
  const noteId = useId();
  const [busy, setBusy] = useState(false);
  const csvFilename = useCsvFilename();
  const { t } = useI18n();
  const save = async (choice: typeof choices[number]) => {
    if (disabled || busy) return;
    setBusy(true);
    try {
      const file = await choice.download();
      const anchor = document.createElement("a");
      anchor.download = csvFilename(file.filename);
      const data = typeof file.content === "string" ? new Blob([file.content], { type: "text/csv;charset=utf-8" }) : file.content;
      const url = URL.createObjectURL(data);
      anchor.href = url;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(t(error instanceof ApiError && error.status === 403 ? "file.restricted" : "file.failed"));
    } finally {
      setBusy(false);
    }
  };
  const label = <><Download />{t(busy ? "file.exporting" : "file.export")}</>;
  const described = choices.some(choice => choice.description);
  if (choices.length === 1 && !described) return <Button variant="outline" disabled={busy || disabled} onClick={() => void save(choices[0])}>{label}</Button>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant="outline" disabled={busy || disabled}>{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" collisionPadding={8} className={described ? "w-80" : "min-w-48"}>
      {choices.map((choice, index) => (
        <DropdownMenuItem key={choice.label} textValue={choice.label} aria-label={choice.label}
          aria-describedby={choice.description ? noteId + index : undefined}
          onSelect={() => void save(choice)} className="min-h-11 flex-col items-start justify-center gap-1 text-base">
          {choice.label}
          {choice.description && <span id={noteId + index} className="text-sm text-muted-foreground">{choice.description}</span>}
        </DropdownMenuItem>
      ))}
    </DropdownMenuContent>
  </DropdownMenu>;
}
