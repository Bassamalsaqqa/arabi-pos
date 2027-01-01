import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/I18nProvider";
import { CameraScan } from "./CameraScan";
import { localReader } from "./camera/localReader";

const auth = { selectedStore: { id: "branch-a" }, signedOut: false };
vi.mock("@/app/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("./camera/localReader", () => ({ localReader: vi.fn() }));

const getUserMedia = vi.fn<() => Promise<MediaStream>>();
const vibrate = vi.fn();
const detect = vi.fn<() => Promise<{ rawValue: string }[]>>();
const supported = vi.fn<() => Promise<string[]>>();
const formats = ["ean_13", "ean_8", "upc_a", "code_128"];
const codes = (...values: string[]) => values.map(rawValue => ({ rawValue }));
const track = Object.assign(new EventTarget(), { stop: vi.fn() });
const stream = { getTracks: () => [track] } as unknown as MediaStream;
const scan = vi.fn();
const view = (props: Partial<React.ComponentProps<typeof CameraScan>> = {}) => (
  <I18nProvider><CameraScan onScan={scan} {...props} /><input aria-label="Quantity" /></I18nProvider>
);
const button = (name: string) => screen.getByRole("button", { name });
const click = async (name = "Scan with camera") => {
  await act(async () => { fireEvent.click(button(name)); });
};
const tick = async (ms = 100) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("BarcodeDetector", class {
    static getSupportedFormats = supported;
    detect = detect;
    constructor(options: { formats: string[] }) { expect(options.formats).toEqual(formats); }
  });
  Object.defineProperties(navigator, {
    mediaDevices: { configurable: true, value: { getUserMedia } },
    vibrate: { configurable: true, value: vibrate },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  supported.mockResolvedValue(formats);
  detect.mockResolvedValue([]);
  getUserMedia.mockResolvedValue(stream);
  localStorage.setItem("pos.locale", "en");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(navigator, "vibrate");
  localStorage.removeItem("pos.locale");
  auth.selectedStore.id = "branch-a";
  auth.signedOut = false;
});

it("starts only on activation and closes before delivering one exact code without stealing quantity focus", async () => {
  detect.mockResolvedValue(codes("000147"));
  scan.mockImplementation(() => {
    expect(track.stop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    screen.getByRole("textbox").focus();
  });
  render(view({ children: "Only in continuous mode" }));
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(supported).not.toHaveBeenCalled();
  await click();
  expect(getUserMedia).toHaveBeenCalledWith({
    audio: false, video: expect.objectContaining({ facingMode: { ideal: "environment" } }),
  });
  await tick(1000);
  expect(scan.mock.calls).toEqual([["000147"]]);
  expect(screen.getByRole("textbox")).toHaveFocus();
  expect(localReader).not.toHaveBeenCalled();
});

it("keeps current feedback and undo controls live across rerenders and re-arms after removal", async () => {
  const undo = vi.fn();
  scan.mockReturnValue("accepted");
  const next = vi.fn(() => "accepted" as const);
  detect.mockResolvedValue(codes("001"));
  const { rerender } = render(view({ continuous: true }));
  await click();
  expect(screen.getByText("001")).toBeVisible();
  expect(vibrate).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("switch"));
  rerender(view({ continuous: true, onScan: next, children: <button onClick={undo}>Undo water</button> }));
  await click("Undo water");
  expect(undo).toHaveBeenCalledOnce();
  await tick(3000);
  detect.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(codes("001"));
  await tick(300);
  expect(scan.mock.calls).toEqual([["001"]]);
  expect(next).not.toHaveBeenCalled();
  detect.mockResolvedValueOnce(codes("001", "002"));
  await tick();
  expect(screen.getByRole("dialog")).toHaveTextContent("Several barcodes");
  detect.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce(codes("001")).mockResolvedValueOnce(codes("002"));
  await tick(600);
  expect(next.mock.calls).toEqual([["001"], ["002"], ["001"]]);
  expect(vibrate).toHaveBeenCalledOnce();
  expect(getUserMedia).toHaveBeenCalledOnce();
  await click("Close camera");
  expect(track.stop).toHaveBeenCalledOnce();
});

it.each(["absent", "incomplete", "broken"])("uses the local fallback for an %s native detector", async reason => {
  if (reason === "absent") vi.stubGlobal("BarcodeDetector", undefined);
  if (reason === "incomplete") supported.mockResolvedValue(["ean_13"]);
  if (reason === "broken") detect.mockRejectedValue(new Error("Unavailable"));
  vi.mocked(localReader).mockReturnValue(() => ["00088"]);
  render(view());
  expect(localReader).not.toHaveBeenCalled();
  await click();
  await vi.dynamicImportSettled();
  expect(scan.mock.calls).toEqual([["00088"]]);
  expect(track.stop).toHaveBeenCalledOnce();
});

it("leaves an Arabic permission denial recoverable and never requests video behind the dialog", async () => {
  localStorage.setItem("pos.locale", "ar");
  getUserMedia.mockRejectedValueOnce(new DOMException("private message", "NotAllowedError"));
  render(view());
  await click("مسح الباركود بالكاميرا");
  expect(document.body.dir).toBe("rtl");
  expect(screen.getByRole("alert")).toHaveTextContent("اسمح للموقع");
  expect(screen.getByText(/واكتب الباركود أو استخدم القارئ/)).toBeVisible();
  expect(screen.queryByText(/private message/)).toBeNull();
  expect(localReader).not.toHaveBeenCalled();
  await click("حاول مرة أخرى");
  expect(detect).toHaveBeenCalledOnce();
  await click("إغلاق الكاميرا");
  expect(track.stop).toHaveBeenCalledOnce();
  expect(screen.getByRole("textbox")).toBeEnabled();
});

it("stops the obsolete stream even if permission arrives after a new activation", async () => {
  let grant!: (stream: MediaStream) => void;
  getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
  render(view());
  await click();
  await click("Close camera");
  await click();
  const stop = vi.fn();
  await act(async () => { grant({ getTracks: () => [{ stop }] } as unknown as MediaStream); });
  expect(stop).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(document.querySelector("video")?.srcObject).toBe(stream);
  await click("Close camera");
  expect(track.stop).toHaveBeenCalledOnce();
});

it.each(["hidden", "pagehide", "popstate", "pos:merchant-expired", "branch", "logout", "disabled", "unmount"])(
  "discards in-flight results and stops video on %s", async reason => {
    let finish!: (results: { rawValue: string }[]) => void;
    detect.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const { rerender, unmount } = render(view());
    await click();
    const video = document.querySelector("video");
    expect(video?.srcObject).toBe(stream);
    if (reason === "hidden") {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      fireEvent(document, new Event("visibilitychange"));
    } else if (reason === "unmount") unmount();
    else if (["branch", "logout", "disabled"].includes(reason)) {
      if (reason === "branch") auth.selectedStore.id = "branch-b";
      if (reason === "logout") auth.signedOut = true;
      rerender(view({ disabled: reason === "disabled" }));
    } else fireEvent(window, new Event(reason));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(video?.srcObject).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => { finish(codes("001")); });
    expect(scan).not.toHaveBeenCalled();
    expect(detect).toHaveBeenCalledOnce();
  },
);

it("releases all tracks if the stream ends or a decoder stalls", async () => {
  render(view());
  await click();
  act(() => { track.dispatchEvent(new Event("ended")); });
  expect(screen.getByRole("alert")).toHaveTextContent("Scanning stopped");
  expect(track.stop).toHaveBeenCalledOnce();
  detect.mockReturnValue(new Promise(() => {}));
  await click("Try again");
  await tick(16000);
  expect(track.stop).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("alert")).toHaveTextContent("Scanning stopped");
});

it("delivers 100 deliberate scans in order including 30 identical pieces and rapid alternation", async () => {
  const sequence = Array.from({ length: 100 }, (_, i) => i < 30 || i % 2 ? "0001" : "0002");
  const frames = sequence.flatMap((code, i) => [
    ...(i < 30 ? [[], [], []] : []), codes(code), codes(code),
  ]);
  for (const frame of frames) detect.mockResolvedValueOnce(frame);
  render(view({ continuous: true, children: <input aria-label="Total" /> }));
  await click();
  expect(screen.getByRole("dialog")).toHaveFocus();
  await tick(frames.length * 100);
  expect(scan.mock.calls).toEqual(sequence.map(code => [code]));
  expect(getUserMedia).toHaveBeenCalledOnce();
});

it("does not request permission on an insecure origin or while disabled", async () => {
  const { rerender } = render(view({ disabled: true }));
  expect(button("Scan with camera")).toBeDisabled();
  await click();
  expect(screen.queryByRole("dialog")).toBeNull();
  vi.stubGlobal("isSecureContext", false);
  rerender(view());
  await click();
  expect(screen.getByRole("alert")).toHaveTextContent("secure connection");
  expect(getUserMedia).not.toHaveBeenCalled();
  await click("Close camera");
  expect(screen.getByRole("textbox")).toBeEnabled();
});

it("releases the camera if the browser cannot play the preview", async () => {
  vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new DOMException("Unavailable"));
  render(view());
  await click();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(detect).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent("Scanning stopped");
});

it("stops scanning on a fallback error, and an unavailable vibration cannot eat the retry result", async () => {
  vi.stubGlobal("BarcodeDetector", undefined);
  vi.mocked(localReader).mockImplementationOnce(() => { throw new Error("Cannot read"); })
    .mockReturnValueOnce(() => ["0005"]);
  scan.mockReturnValue("accepted");
  vibrate.mockImplementation(() => { throw new Error("No haptic feedback"); });
  render(view());
  await click();
  await vi.dynamicImportSettled();
  expect(track.stop).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent("Scanning stopped");
  await click("Try again");
  await vi.dynamicImportSettled();
  expect(scan.mock.calls).toEqual([["0005"]]);
  expect(track.stop).toHaveBeenCalledTimes(2);
});

it.each([
  ["accepted", "Scan accepted", "تم قبول المسح", 40],
  ["rejected", "Scan rejected", "لم يُقبل المسح", [40, 60, 40]],
  ["ambiguous", "Several matches", "الباركود لأكثر من صنف", [40, 60, 40]],
  ["excess", "Too many units", "الكمية أكبر من المطلوب", [40, 60, 40]],
  ["measurement", "Enter the weight", "أدخل الوزن", undefined],
  ["recognized", "Code read", "تمت قراءة الباركود", undefined],
  [undefined, "Code read", "تمت قراءة الباركود", undefined],
] as const)("reports %s only after consumer validation in both languages", async (result, en, ar, pulse) => {
  for (const locale of ["en", "ar"]) {
    localStorage.setItem("pos.locale", locale);
    detect.mockResolvedValue(codes("0001"));
    let finish!: () => void;
    scan.mockReturnValue(new Promise(resolve => { finish = () => resolve(result); }));
    render(view({ continuous: true }));
    await click(locale === "en" ? "Scan with camera" : "مسح الباركود بالكاميرا");
    await tick(500);
    expect(scan).toHaveBeenCalledOnce();
    expect(vibrate).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.getByRole("dialog")).toHaveTextContent(locale === "en" ? en : ar);
    expect(screen.getByText("0001")).toHaveAttribute("dir", "ltr");
    await tick(500);
    expect(vibrate.mock.calls).toEqual(pulse ? [[pulse]] : []);
    cleanup();
    vi.clearAllMocks();
  }
});

it("discards delayed acceptance after the camera is closed", async () => {
  detect.mockResolvedValue(codes("001"));
  let finish!: () => void;
  scan.mockReturnValue(new Promise(resolve => { finish = () => resolve("accepted"); }));
  render(view({ continuous: true }));
  await click();
  await click("Close camera");
  await act(async () => finish());
  expect(vibrate).not.toHaveBeenCalled();
});

it("never aliases native UPC-A and EAN-13 output or accepts multiple labels", async () => {
  const upc = "036000291452";
  const ean = "0" + upc;
  detect.mockResolvedValueOnce(codes(upc, upc)).mockResolvedValueOnce(codes(ean, upc))
    .mockResolvedValueOnce(codes(ean)).mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce(codes(ean)).mockResolvedValueOnce(codes(upc));
  render(view({ continuous: true }));
  await click();
  await tick();
  expect(screen.getByRole("dialog")).toHaveTextContent("Several barcodes");
  expect(scan).not.toHaveBeenCalled();
  await tick(500);
  expect(scan.mock.calls).toEqual([[ean], [upc]]);
  expect(vibrate).not.toHaveBeenCalled();
});

it("never reports acceptance or rejection for an indeterminate callback failure", async () => {
  detect.mockResolvedValue(codes("001"));
  scan.mockRejectedValue(new Error("private failure"));
  render(view({ continuous: true }));
  await click();
  expect(screen.getByRole("dialog")).toHaveTextContent("Result unknown");
  expect(screen.queryByText(/private failure/)).toBeNull();
  expect(vibrate).not.toHaveBeenCalled();
});

it("reports single-shot rejection after closing and honors disabled vibration on retry", async () => {
  detect.mockResolvedValue(codes("001"));
  scan.mockReturnValue("rejected");
  render(view());
  await click();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(vibrate.mock.calls).toEqual([[[40, 60, 40]]]);
  detect.mockResolvedValueOnce([]);
  await click();
  fireEvent.click(screen.getByRole("switch"));
  await tick();
  expect(scan).toHaveBeenCalledTimes(2);
  expect(vibrate).toHaveBeenCalledOnce();
});

it("does not offer a second scan while the first label awaits a slow lookup", async () => {
  let finish!: (result: "accepted") => void;
  scan.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  detect.mockResolvedValue(codes("000147"));
  render(view({ continuous: true }));
  await click();
  await tick(16_000);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(track.stop).not.toHaveBeenCalled();
  expect(vibrate).not.toHaveBeenCalled();
  await act(async () => { finish("accepted"); });
  await tick(500);
  expect(scan).toHaveBeenCalledOnce();
  expect(vibrate).toHaveBeenCalledExactlyOnceWith(40);
  await click("Close camera");
  expect(track.stop).toHaveBeenCalledOnce();
});

it("blocks reopening during lookup without interrupting the current camera", async () => {
  const { rerender } = render(view({ continuous: true }));
  await click();
  rerender(view({ continuous: true, startDisabled: true }));
  expect(track.stop).not.toHaveBeenCalled();
  await click("Close camera");
  expect(button("Scan with camera")).toBeDisabled();
  rerender(view({ continuous: true }));
  await click();
  expect(getUserMedia).toHaveBeenCalledTimes(2);
});
