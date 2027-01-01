import { Camera } from "lucide-react";
import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/app/AuthProvider";
import { BranchContext } from "@/app/useBranchSelection";
import { useI18n } from "@/i18n/I18nProvider";
import { watchCamera, type CameraState } from "./camera/session";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Label } from "./ui/label";
import { Switch } from "./ui/switch";

type CameraScanProps = {
  onScan: (code: string) => void;
  disabled?: boolean;
  continuous?: boolean;
  className?: string;
  children?: ReactNode;
};

export function CameraScan({ onScan, disabled, continuous, className, children }: CameraScanProps) {
  const { locale, t } = useI18n();
  const { tenant, selectedStore, user, register, signedOut, unavailable } = useAuth();
  const switching = useContext(BranchContext)?.switching;
  const blocked = disabled || switching || signedOut || unavailable;
  const ar = locale === "ar";
  const label = ar ? "مسح الباركود بالكاميرا" : "Scan with camera";
  const [state, setState] = useState<CameraState>();
  const [last, setLast] = useState<string>();
  const [vibrate, setVibrate] = useState(true);
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<AbortController>();
  const latest = useRef({ onScan, vibrate });
  useLayoutEffect(() => { latest.current = { onScan, vibrate }; });

  const stop = useCallback(() => {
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
    if (blocked || session.current) return;
    // Mount the preview and request access in the activating click, including
    // on retry. Never open the camera just because a component mounted.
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
      scan(code) {
        if (latest.current.vibrate) {
          try { navigator.vibrate?.(40); } catch { /* Feedback is optional. */ }
        }
        // The consumer can immediately focus a quantity field or open a
        // required choice. Release the modal and camera before calling it.
        if (continuous) setLast(code);
        else flushSync(close);
        latest.current.onScan(code);
      },
    });
  }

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
      <Button type="button" variant="outline" size="icon" disabled={blocked} className={className}
        aria-label={label} title={label}><Camera aria-hidden /></Button>
    </DialogTrigger>
    <DialogContent className="gap-3" onOpenAutoFocus={event => {
      // Consumer controls may include a quantity field. Leave the keyboard
      // closed until the operator deliberately selects it.
      event.preventDefault();
      (event.target as HTMLElement).focus({ preventScroll: true });
    }} onCloseAutoFocus={event => {
      if (document.activeElement !== document.body) event.preventDefault();
    }}>
      <DialogHeader>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          {ar ? "تُقرأ الرموز على هذا الجهاز. لا تُحفظ الصور ولا تُرسل." : "Codes are read on this device. Images are never saved or sent."}
        </DialogDescription>
      </DialogHeader>
      {!error && <div className="relative overflow-hidden rounded-xl bg-muted">
        <video ref={video} muted playsInline disablePictureInPicture className="h-[min(34dvh,16rem)] w-full object-contain" />
        <div aria-hidden className="pointer-events-none absolute inset-x-3 top-1/2 h-0.5 bg-primary ring-1 ring-card" />
      </div>}
      <p role={error ? "alert" : "status"}>{state && message[state]}</p>
      {continuous && <>
        {last && <p role="status" className="[overflow-wrap:anywhere]">
          {ar ? "آخر باركود" : "Last code"} <bdi dir="ltr" className="font-semibold">{last}</bdi>
        </p>}
        {children}
      </>}
      {error && <p>{ar ? "أغلق الكاميرا واكتب الباركود أو استخدم القارئ." : "Close the camera to type the code or use a handheld scanner."}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!error && typeof navigator.vibrate === "function" &&
          <Label className="me-auto flex min-h-11 cursor-pointer items-center gap-2">
            <Switch checked={vibrate} onCheckedChange={setVibrate} />
            {ar ? "اهتزاز عند القراءة" : "Vibrate on scan"}
          </Label>}
        {error && state !== "unsupported" && <Button type="button" variant="outline" onClick={start}>{t("common.retry")}</Button>}
        <DialogClose asChild>
          <Button type="button">{ar ? "إغلاق الكاميرا" : "Close camera"}</Button>
        </DialogClose>
      </div>
    </DialogContent>
  </Dialog>;
}
