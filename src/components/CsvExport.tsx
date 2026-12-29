import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { useI18n } from "@/i18n/I18nProvider";
import type { ReportCsvExport } from "@/services/api/reports";
import { ApiError } from "@/services/http";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";

export function CsvExport({ choices, disabled }: {
  choices: { label: string; download: () => Promise<ReportCsvExport> }[];
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const { tenant } = useAuth();
  const { t } = useI18n();
  const save = async (choice: typeof choices[number]) => {
    if (disabled || busy) return;
    setBusy(true);
    try {
      const file = await choice.download();
      const anchor = document.createElement("a");
      anchor.download = tenant?.isPractice === true ? "practice-only-" + file.filename : file.filename;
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
  if (choices.length === 1) return <Button variant="outline" disabled={busy || disabled} onClick={() => void save(choices[0])}>{label}</Button>;
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant="outline" disabled={busy || disabled}>{label}</Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-48">
      {choices.map(choice => <DropdownMenuItem key={choice.label} onSelect={() => void save(choice)}
        className="min-h-11 text-base">{choice.label}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
