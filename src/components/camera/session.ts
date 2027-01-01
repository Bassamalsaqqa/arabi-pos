import { documentScope } from "@/services/preferences";

const formats = ["ean_13", "ean_8", "upc_a", "code_128"];
type Detector = {
  new(options: { formats: string[] }): { detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
  getSupportedFormats(): Promise<string[]>;
};

async function nativeReader() {
  const Detector = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
  if (!Detector) return;
  try {
    const supported = await Detector.getSupportedFormats();
    if (formats.every(format => supported.includes(format))) return new Detector({ formats });
  } catch {
    // A browser can expose the interface without a working detector.
  }
}

export type CameraState = "starting" | "ready" | "held" | "multiple" | "denied" | "unsupported" | "failed";
type Handlers = {
  status: (state: CameraState) => void;
  close: () => void;
  scan: (code: string) => Promise<void>;
};

export async function watchCamera(video: HTMLVideoElement, signal: AbortSignal, handlers: Handlers) {
  const scope = documentScope();
  const address = window.location.href;
  const current = () => {
    if (signal.aborted) return false;
    if (document.hidden || address !== window.location.href || scope !== documentScope() ||
        !video.isConnected || video.closest('[aria-hidden="true"], [inert]')) {
      handlers.close();
      return false;
    }
    return true;
  };
  const fail = () => { if (current()) handlers.status("failed"); };
  for (const event of ["pagehide", "popstate", "hashchange", "pos:merchant-expired"]) {
    window.addEventListener(event, handlers.close, { signal });
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) handlers.close(); }, { signal });
  if (!current()) return;
  if (window.isSecureContext === false || !navigator.mediaDevices?.getUserMedia) {
    handlers.status("unsupported");
    return;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
    });
  } catch (error) {
    if (current()) handlers.status(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "failed");
    return;
  }

  // getUserMedia doesn't accept a cancellation signal. An obsolete permission
  // response owns only its returned tracks, never the video of a newer attempt.
  const tracks = stream.getTracks();
  const stop = () => tracks.forEach(track => track.stop());
  if (!current()) return stop();
  let timer: number;
  let timeout: number;
  signal.addEventListener("abort", () => {
    clearTimeout(timer);
    clearTimeout(timeout);
    stop();
    video.srcObject = null;
  }, { once: true });
  tracks.forEach(track => track.addEventListener("ended", fail, { signal }));
  video.addEventListener("error", fail, { signal });
  video.addEventListener("pause", fail, { signal });

  const watchProgress = () => {
    clearTimeout(timeout);
    timeout = window.setTimeout(fail, 15000);
  };
  watchProgress();
  let detector: Awaited<ReturnType<typeof nativeReader>>;
  let fallback: ((video: HTMLVideoElement) => string[]) | undefined;
  let last: string | undefined;
  let empty = 0;
  async function sample() {
    if (!current()) return;
    let codes: string[] | undefined;
    if (detector) {
      try {
        codes = (await detector.detect(video)).map(result => result.rawValue);
      } catch {
        detector = undefined;
      }
    }
    if (!current()) return;
    if (!codes) {
      try {
        fallback ??= (await import("./localReader")).localReader();
        if (!current()) return;
        codes = fallback(video);
      } catch {
        return fail();
      }
    }
    watchProgress();
    // A single missed frame can be glare. Rearm only after the label has
    // left the view for several samples. A different code needs no cooldown.
    empty = codes.length ? 0 : empty + 1;
    if (empty >= 3) last = undefined;
    const code = codes.length === 1 && codes[0]?.trim() ? codes[0] : undefined;
    const fresh = code !== undefined && code !== last;
    if (fresh) last = code;
    handlers.status(codes.length > 1 ? "multiple" : last ? "held" : "ready");
    if (fresh) {
      // The decoder has returned. A slow business lookup must not trigger
      // camera retry while the original scan can still reach the ticket.
      clearTimeout(timeout);
      await handlers.scan(code);
      if (!current()) return;
      watchProgress();
    }
    if (current()) timer = window.setTimeout(sample, 100);
  }

  try {
    video.srcObject = stream;
    await video.play();
    if (!current()) return;
    detector = await nativeReader();
  } catch {
    return fail();
  }
  if (current()) void sample();
}
