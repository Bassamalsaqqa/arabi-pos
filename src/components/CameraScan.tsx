import { Camera, CircleCheck, CircleAlert, ScanBarcode } from "lucide-react";
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { useAuth } from "@/app/AuthProvider";
import { BranchContext } from "@/app/useBranchSelection";
import { useI18n } from "@/i18n/I18nProvider";
import { watchCamera, type CameraState } from "./camera/session";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";

export type CameraOutcome = "accepted" | "rejected" | "ambiguous" | "excess" | "measurement" | "recognized";
type ScanResult = CameraOutcome | void;
type Feedback = CameraOutcome | "unconfirmed";
const rejected = (outcome: Feedback) => outcome === "rejected" || outcome === "ambiguous" || outcome === "excess";

type CameraScanProps = {
  onScan: (code: string) => ScanResult | Promise<ScanResult>;
  disabled?: boolean;
  startDisabled?: boolean;
  continuous?: boolean;
  className?: string;
  children?: ReactNode;
};

export function CameraScan({ onScan, disabled, startDisabled, continuous, className, children }: CameraScanProps) {
  const { locale, t } = useI18n();
  const { tenant, selectedStore, user, register, signedOut, unavailable } = useAuth();
  const switching = useContext(BranchContext)?.switching;
  const blocked = disabled || switching || signedOut || unavailable;
  const ar = locale === "ar";
  const label = ar ? "مسح الباركود بالكاميرا" : "Scan with camera";
  const [state, setState] = useState<CameraState>();
  const [last, setLast] = useState<{ code: string; outcome: Feedback }>();
  const pending = useRef<AbortController>();
  const [vibrate, setVibrate] = useState(true);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<AbortController>();
  const latest = useRef({ onScan, vibrate });
  useLayoutEffect(() => { latest.current = { onScan, vibrate }; });

  const stop = useCallback(() => {
    pending.current = undefined;
    session.current?.abort();
    session.current = undefined;
  }, []);
  const close = useCallback(() => {
    stop();
    setState(undefined);
    setLast(undefined);
  }, [stop]);
  useLayoutEffect(() => {
    close();
    return stop;
  }, [blocked, continuous, tenant?.id, selectedStore?.id, user?.id, register?.id, close, stop]);

  const error = state === "denied" || state === "unsupported" || state === "failed";
  function start() {
    if (blocked || startDisabled || session.current) return;
    // Mount the preview and request access in the activating click, including
    // on retry. Never open the camera just because a component mounted.
    pending.current = undefined;
    flushSync(() => { setState("starting"); setLast(undefined); });
    if (!video.current) return setState("failed");
    const controller = new AbortController();
    session.current = controller;
    void watchCamera(video.current, controller.signal, {
      close,
      status(next) {
        if (next === "denied" || next === "unsupported" || next === "failed") stop();
        setState(next);
      },
      async scan(code) {
        // Release the modal before a one-shot consumer focuses its next field.
        if (!continuous) flushSync(close);
        else setLast({ code, outcome: "recognized" });
        pending.current = controller;
        let outcome: Feedback;
        try {
          const result = latest.current.onScan(code);
          outcome = (result instanceof Promise ? await result : result) || "recognized";
        } catch {
          // A failed callback cannot tell us whether a write reached the server.
          outcome = "unconfirmed";
        }
        if (pending.current !== controller) return;
        pending.current = undefined;
        if (continuous) setLast({ code, outcome });
        else if (outcome === "unconfirmed") toast.warning(feedback.unconfirmed);
        if (latest.current.vibrate && (outcome === "accepted" || rejected(outcome))) {
          try { navigator.vibrate?.(outcome === "accepted" ? 40 : [40, 60, 40]); } catch { /* Optional hardware. */ }
        }
      },
    });
  }

  const feedback = {
    accepted: ar ? "تم قبول المسح" : "Scan accepted",
    rejected: ar ? "لم يُقبل المسح. راجع الصنف." : "Scan rejected. Check the item.",
    ambiguous: ar ? "الباركود لأكثر من صنف. اختر الصنف." : "Several matches. Choose the item.",
    excess: ar ? "الكمية أكبر من المطلوب. راجع الكمية." : "Too many units. Check the quantity.",
    measurement: ar ? "أدخل الوزن أو الكمية." : "Enter the weight or quantity.",
    unconfirmed: ar ? "تعذّر تأكيد النتيجة. راجع الكمية قبل إعادة المسح." : "Result unknown. Check the quantity before scanning again.",
    recognized: ar ? "تمت قراءة الباركود" : "Code read",
  };
  const accepted = last?.outcome === "accepted";
  const warning = last && (rejected(last.outcome) || last.outcome === "unconfirmed");
  const Icon = accepted ? CircleCheck : warning ? CircleAlert : ScanBarcode;
  const message = {
    starting: ar ? "جارٍ تشغيل الكاميرا…" : "Starting camera…",
    ready: ar ? "حاذِ باركودًا واحدًا مع الخط." : "Line up one barcode with the guide.",
    held: ar ? "أبعد الباركود قبل مسح القطعة التالية." : "Move the barcode away before scanning the next piece.",
    multiple: ar ? "ظهر أكثر من باركود. قرّب الكاميرا من واحد فقط." : "Several barcodes in view. Move closer to just one.",
    denied: ar ? "اسمح للموقع باستخدام الكاميرا من إعدادات المتصفح." : "Allow camera access for this site in your browser settings.",
    unsupported: ar ? "الكاميرا غير متاحة في هذا المتصفح. استخدم اتصالًا آمنًا." : "Camera unavailable. Use a supported browser on a secure connection.",
    failed: ar ? "توقّف المسح. تأكد أن الكاميرا متاحة وحاول مرة أخرى." : "Scanning stopped. Check that the camera is available and try again.",
  };

  return <Dialog open={!!state} onOpenChange={open => open ? start() : close()}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="icon" disabled={blocked || startDisabled} className={className}
        aria-label={label} title={label}><Camera aria-hidden /></Button>
    </DialogTrigger>
    <DialogContent className="auto-rows-max gap-2 [overflow-wrap:anywhere] max-sm:p-3" onOpenAutoFocus={event => {
      // Consumer controls may include a quantity field. Leave the keyboard
      // closed until the operator deliberately selects it.
      event.preventDefault();
      (event.target as HTMLElement).focus({ preventScroll: true });
    }} onCloseAutoFocus={event => {
      if (document.activeElement !== document.body) event.preventDefault();
    }}>
      <DialogHeader>
        <DialogTitle className="max-sm:text-lg">{label}</DialogTitle>
      </DialogHeader>
      {!error && <div className="relative overflow-hidden rounded-xl bg-muted">
        <video ref={video} muted playsInline disablePictureInPicture className="h-[min(28dvh,16rem)] w-full object-contain" />
        <div aria-hidden className="pointer-events-none absolute inset-x-3 top-1/2 h-0.5 bg-primary ring-1 ring-card" />
      </div>}
      {continuous && last && state !== "multiple" && !error && <p role="status" aria-atomic="true"
        className="flex items-start gap-2 rounded-xl bg-muted p-2 font-semibold">
        <Icon aria-hidden className={accepted ? "shrink-0 text-success" : warning ? "shrink-0 text-destructive" : "shrink-0"} />
        <span className="min-w-0">{feedback[last.outcome]} <bdi dir="ltr">{last.code}</bdi></span>
      </p>}
      <p role={error ? "alert" : "status"}>{state && message[state]}</p>
      {continuous && children}
      {error && <p>{ar ? "أغلق الكاميرا واكتب الباركود أو استخدم القارئ." : "Close the camera to type the code or use a handheld scanner."}</p>}
      <DialogDescription>
        {ar ? "تُقرأ الرموز على هذا الجهاز. لا تُحفظ الصور ولا تُرسل." : "Codes are read on this device. Images are never saved or sent."}
      </DialogDescription>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!error && typeof navigator.vibrate === "function" &&
          <Label className="me-auto flex min-h-11 min-w-0 cursor-pointer items-center gap-2">
            <Switch checked={vibrate} onCheckedChange={setVibrate} />
            {ar ? "اهتزاز عند القبول أو الرفض" : "Vibrate on acceptance or rejection"}
          </Label>}
        {error && state !== "unsupported" && <Button type="button" variant="outline" disabled={startDisabled} onClick={start}>{t("common.retry")}</Button>}
        <DialogClose asChild>
          <Button type="button">{ar ? "إغلاق الكاميرا" : "Close camera"}</Button>
        </DialogClose>
      </div>
    </DialogContent>
  </Dialog>;
}
