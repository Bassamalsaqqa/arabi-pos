import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useI18n } from "@/i18n/I18nProvider";

export function CountDraftNotice({ draftCount, reviewing, canAdjust, pending, busy, onDiscard }: {
  draftCount: number; reviewing: boolean; canAdjust: boolean; pending: boolean; busy: boolean; onDiscard: () => void;
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const [failed, setFailed] = useState(false);
  const guidance = !reviewing
    ? (ar ? "انتهى الجرد. مسوداتك للمقارنة فقط." : "This count is closed. You can still compare your drafts.")
    : canAdjust
      ? (ar ? "أعد فتح الجرد لإعادة العد، أو امسح مسوداتك لاعتماد العد المحفوظ."
        : "Reopen to count again, or clear your drafts to approve the saved count.")
      : (ar ? "اطلب من المسؤول إعادة فتح الجرد إذا لزم تعديل العد." : "Ask a manager to reopen the count if it needs a correction.");
  return <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-[hsl(var(--warning-soft))] p-3">
    <div role="alert" className="min-w-[min(100%,15rem)] flex-1 text-warning">
      <p className="font-bold">{ar ? "مسوداتك في علامة التبويب هذه" : "Your drafts in this tab"} · {draftCount}</p>
      {pending && <p>{ar ? "لم يتأكد الحفظ. قارن الكميات بالعد المحفوظ." : "Save unconfirmed. Compare the quantities with the saved count."}</p>}
      <p>{guidance}</p>
    </div>
    <Dialog onOpenChange={() => setFailed(false)}>
      <DialogTrigger asChild><Button variant="outline" disabled={busy}>{t("count.discard")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("count.discard")} · {draftCount}</DialogTitle>
          <DialogDescription>{ar ? "ستُمسح مسوداتك من علامة التبويب هذه فقط. سيبقى العد المحفوظ كما هو."
            : "This removes your drafts from this tab only. The saved count stays unchanged."}</DialogDescription>
        </DialogHeader>
        {failed && <p role="alert" className="text-destructive">{ar ? "تعذّر مسح المسودات." : "Could not clear drafts."}</p>}
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">{t("common.close")}</Button></DialogClose>
          <Button variant="destructive" disabled={busy} onClick={() => {
            try { onDiscard(); } catch { setFailed(true); }
          }}>{t("count.discard")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
