import BarcodeFormat from "@zxing/library/esm/core/BarcodeFormat";
import BinaryBitmap from "@zxing/library/esm/core/BinaryBitmap";
import DecodeHintType from "@zxing/library/esm/core/DecodeHintType";
import NotFoundException from "@zxing/library/esm/core/NotFoundException";
import RGBLuminanceSource from "@zxing/library/esm/core/RGBLuminanceSource";
import GlobalHistogramBinarizer from "@zxing/library/esm/core/common/GlobalHistogramBinarizer";
import MultiFormatOneDReader from "@zxing/library/esm/core/oned/MultiFormatOneDReader";

const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [
  BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.CODE_128,
]]]);

function read(reader: MultiFormatOneDReader, image: BinaryBitmap) {
  try {
    return reader.decode(image, hints);
  } catch (error) {
    if (!(error instanceof NotFoundException)) throw error;
  }
}

export function localReader() {
  const reader = new MultiFormatOneDReader(hints);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");

  return (video: HTMLVideoElement) => {
    // Only copy the strip along the aiming line. No snapshots, URLs or uploads.
    const width = video.videoWidth;
    const height = Math.min(video.videoHeight, 96);
    if (!width || !height) return [];
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, Math.floor((video.videoHeight - height) / 2), width, height, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const source = new RGBLuminanceSource(new Int32Array(data.buffer), width, height);
    const image = new BinaryBitmap(new GlobalHistogramBinarizer(source));
    const result = read(reader, image);
    if (!result) return [];

    // The 1D reader stops at the first label. Check the remaining space on
    // either side before reporting it, even if both labels have the same code.
    const points = result.getResultPoints().map(point => point.getX());
    const start = Math.floor(Math.min(...points));
    const end = Math.ceil(Math.max(...points));
    const other = (start > 0 && read(reader, image.crop(0, 0, start, height))) ||
      (end < width && read(reader, image.crop(end, 0, width - end, height)));
    return other ? [result.getText(), other.getText()] : [result.getText()];
  };
}
