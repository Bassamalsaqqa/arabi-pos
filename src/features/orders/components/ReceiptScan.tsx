import { useState } from "react";
import { CameraScan } from "@/components/CameraScan";
import { Input } from "@/components/ui/input";
import { useBarcodeEntry } from "@/features/pos/hooks/useBarcodeEntry";
import { useI18n } from "@/i18n/I18nProvider";
import type { OrderItem } from "@/types";
import { catalogName } from "@/utils/catalog";
import { toWesternDigits } from "@/utils/numbers";
import { resolveScan } from "@/utils/resolveScan";

export function ReceiptScan({ items, returned, disabled, onLocate }: {
  items: OrderItem[];
  returned: Record<string, number>;
  disabled: boolean;
  onLocate: (item?: OrderItem) => void;
}) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const label = ar ? "امسح الرمز للعثور على صنف في الفاتورة" : "Scan to find a receipt item";
  const [value, setValue] = useState("");
  const [result, setResult] = useState<{ code: string; match?: OrderItem | "ambiguous" }>();

  function locate(raw: string) {
    const code = toWesternDigits(raw).trim();
    if (disabled || !code) return;
    // Match the original sale, including exhausted and discounted rows. A
    // current catalog owner cannot establish which receipt row to refund.
    const match = resolveScan(items, code);
    setValue("");
    setResult({ code, match });
    onLocate(match && match !== "ambiguous" && (returned[match.id] ?? 0) < match.quantity ? match : undefined);
  }
  const entry = useBarcodeEntry(locate);
  const item = result?.match === "ambiguous" ? undefined : result?.match;
  let error;
  if (result?.match === "ambiguous") {
    error = ar ? "الرمز يطابق أكثر من سطر. اختر السطر يدويًا." : "Several lines match. Choose the line manually.";
  } else if (!item) {
    error = ar ? "الرمز غير موجود في هذه الفاتورة." : "Code not on this receipt.";
  } else if ((returned[item.id] ?? 0) >= item.quantity) {
    error = ar ? "تم إرجاع كامل الكمية." : "All units were already returned.";
  }
  return <div className="space-y-1">
    <div className="flex flex-wrap items-center gap-2">
      <Input {...entry} dir="auto" aria-label={label} placeholder={ar ? "امسح رمز الصنف" : "Scan item code"} disabled={disabled}
        className="min-h-12 min-w-0 flex-1 basis-44 text-base" autoComplete="off" spellCheck={false}
        value={value} onChange={event => {
          setValue(event.target.value);
          if (result) { setResult(undefined); onLocate(); }
        }} />
      <CameraScan disabled={disabled} onScan={locate} />
    </div>
    {result && <p role={error ? "alert" : "status"} className="font-medium">
      <bdi dir="ltr">{result.code}</bdi> · {error ?? (item && <bdi>{catalogName(item, locale)}</bdi>)}
    </p>}
  </div>;
}
