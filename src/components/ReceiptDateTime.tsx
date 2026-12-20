import { defaultTimeZone } from "@/utils/storeTime";

interface ReceiptDateTimeProps {
  iso: string;
  timeZone?: string;
  operator?: string | null;
}

const formats = new Map<string, Intl.DateTimeFormat>();

// Both receipt locales use the same day-first numeric order and 00–23 clock.
function stamp(iso: string, timeZone: string) {
  const date = new Date(iso);
  if (!Number.isFinite(date.valueOf())) return "—";

  let format = formats.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-GB", {
        timeZone, day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23", numberingSystem: "latn",
      });
    } catch {
      // An unsupported historical zone must not silently change the recorded instant.
      return <bdi dir="ltr">{iso}</bdi>;
    }
    formats.set(timeZone, format);
  }
  return (
    <time dateTime={iso} dir="ltr" className="num inline-block whitespace-nowrap font-semibold [unicode-bidi:isolate]">
      {format.format(date)}
    </time>
  );
}

export function ReceiptDateTime({ iso, timeZone = defaultTimeZone, operator }: ReceiptDateTimeProps) {
  const time = stamp(iso, timeZone);
  if (!operator) return <>{time}</>;
  return (
    <span className="inline-block min-w-0 max-w-full [overflow-wrap:anywhere]">
      {time}
      <span className="block"><bdi>{operator}</bdi></span>
    </span>
  );
}
