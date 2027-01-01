import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { scanEvent } from "@/hooks/useScannerGuard";
import { useI18n } from "@/i18n/I18nProvider";
import { toWesternDigits } from "@/utils/numbers";
import type { Reason, ScanIssue } from "./scanIssues";

type Props = {
  issues?: ScanIssue[];
  retry: (issue: ScanIssue, code: string) => Reason | undefined;
  leaveOut: (issue: ScanIssue) => void;
  register?: (issue: ScanIssue) => void;
  canRegister?: (code: string) => boolean;
  summary?: boolean;
};

export function ScanIssues({ issues, retry, leaveOut, register, canRegister, summary }: Props) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  if (!issues?.length) return null;
  const messages = {
    unknown: t("pos.scan.notFound"),
    ambiguous: t("count.several"),
    outside: ar ? "هذا الصنف غير موجود في الطلب." : "This item is not on the order.",
    changed: ar ? "تغيّر الصنف أو رمزه. راجع الطلب." : "Item or code changed. Check the order.",
    full: ar ? "الكمية تتجاوز المتبقي في الطلب." : "That exceeds the quantity left on the order.",
    invalid: ar ? "راجع الكميات التي أدخلتها أولاً." : "Check the entered quantities first.",
    pack: ar ? "أدخل عدداً صحيحاً موجباً للقطع في كل مسحة." : "Enter a whole number of pieces per scan, at least 1.",
    inactive: ar ? "الصنف غير نشط." : "This product is inactive.",
    untracked: ar ? "تتبّع المخزون غير مفعّل لهذا الصنف." : "Stock tracking is off for this product.",
    limit: ar ? "الحد الأقصى 200 صنف." : "Limit of 200 products reached.",
  };
  const count = issues.reduce((sum, issue) => sum + issue.count, 0);
  const title = <p role="alert" className="font-semibold text-destructive">
    {ar ? "لم تُحسب" : "Not counted"} ({count}) · <bdi>{issues[0].code}</bdi>
    {issues.length > 1 && <> × {issues[0].count}</>} · {messages[issues[0].reason]}
  </p>;
  return <div className="mt-2 min-w-0 rounded-xl bg-[hsl(var(--destructive-soft))] p-2 [overflow-wrap:anywhere]">
    {summary ? <>{title}<p>{ar ? "أغلق الكاميرا لمراجعة الرموز." : "Close the camera to review codes."}</p></> :
      <ul className="max-h-72 divide-y overflow-y-auto">
        {issues.map((issue, i) => <IssueRow key={JSON.stringify([issue.code, issue.reason, issue.mode])} issue={issue}
          title={i === 0 ? title : undefined} messages={messages} retry={retry} leaveOut={leaveOut} register={issue.reason === "unknown" && canRegister?.(issue.code) ? register : undefined} />)}
      </ul>}
  </div>;
}

function IssueRow({ issue, title, messages, retry, leaveOut, register }: Props & {
  issue: ScanIssue; title?: React.ReactNode; messages: Record<Reason, string>;
}) {
  const label = useId();
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const [editing, setEditing] = useState(false);
  const [failure, setFailure] = useState<Reason>();
  const input = useRef<HTMLInputElement>(null);
  function submit(raw: string) {
    const code = toWesternDigits(raw).trim();
    if (!code || input.current?.matches(":disabled")) return;
    const reason = retry(issue, code);
    setFailure(reason);
    if (!reason) setEditing(false);
  }
  useLayoutEffect(() => {
    const node = input.current;
    const receive = (event: Event) => submit((event as CustomEvent<string>).detail);
    node?.addEventListener(scanEvent, receive);
    return () => node?.removeEventListener(scanEvent, receive);
  });
  const locate = issue.mode === "enter";
  return <li aria-labelledby={label} className="flex min-w-0 flex-wrap items-center gap-1.5 py-1">
    <div id={label} className="min-w-0 flex-auto basis-48">
      {title ?? <p><bdi className="font-semibold">{issue.code}</bdi> × {issue.count} · {messages[issue.reason]}</p>}
      {locate && (ar ? "أدخل الكمية" : "Enter quantity")}{issue.mode === "one" && <bdi dir="ltr">+1</bdi>}
    </div>
    {editing ? <>
      <Input autoFocus ref={input} data-barcode="" aria-label={ar ? "الرمز الصحيح" : "Correct code"} autoComplete="off"
        defaultValue={issue.code} onFocus={event => event.currentTarget.select()}
        onKeyDown={event => {
          if (event.key === "Escape") setEditing(false);
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit(event.currentTarget.value);
          }
        }} />
      <Button type="button" size="sm" className="whitespace-normal" onClick={() => submit(input.current?.value ?? "")}>
        {ar ? "استخدم الرمز" : "Use code"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setFailure(undefined); }}>{t("common.cancel")}</Button>
    </> : <>
      {register && <Button type="button" size="sm" variant="secondary" className="whitespace-normal"
        onClick={() => register(issue)}>{t("products.add")}</Button>}
      <Button type="button" size="sm" variant="secondary" className="whitespace-normal" onClick={() => submit(issue.code)}>
        {ar ? "أعد المحاولة" : "Retry one"}</Button>
      <Button type="button" size="sm" variant="outline" className="whitespace-normal" onClick={() => setEditing(true)}>
        {ar ? "صحّح الرمز" : "Correct code"}</Button>
      <Button type="button" size="sm" variant="ghost" className="whitespace-normal" onClick={() => leaveOut(issue)}>
        {ar ? "استبعاد" : "Leave out"} ({issue.count})</Button>
    </>}
    {failure && <p role="status" className="basis-full font-medium text-destructive">{ar ? "لم تتم الإضافة" : "Still not added"} · {messages[failure]}</p>}
  </li>;
}

export function RecoveryNotice({ conflict, failed, unreadable, restored, active, clear, retry, reset, locked }: {
  conflict: boolean; failed: boolean; unreadable: boolean; restored: boolean; active: boolean; locked: boolean;
  clear: () => boolean; retry: () => boolean; reset: () => void;
}) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  if (conflict) return <div className="flex flex-wrap items-center gap-2">
    <p role="alert">{ar ? "تغيّر العدّ في صفحة ثانية. إعادة التحميل تستبدل تعديلاتك غير المحفوظة." :
      "Another tab changed this count. Reload to replace your unsaved changes."}</p>
    <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={reset}>
      {ar ? "إعادة تحميل العدّ الحالي" : "Reload current count"}
    </Button>
  </div>;
  if (locked || !(active || failed || unreadable)) return null;
  return <div className="flex flex-wrap items-center gap-2">
    {failed ? <>
      <p role="alert" className="text-destructive">{ar ? "تعذّر تحديث العدّ المحفوظ. أبقِ الصفحة مفتوحة وراجع الكميات." :
        "Could not update the saved count. Keep this page open and check quantities."}</p>
      <Button type="button" variant="outline" onClick={() => unreadable ? reset() : retry()}>{t("common.retry")}</Button>
    </> : unreadable ? <p role="alert">{ar ? "تعذّر فتح العدّ المحفوظ. أعد العدّ من البداية." :
      "The saved count could not be opened. Count again from the beginning."}</p> :
      <p role="status">{restored ? (ar ? "استُعيد العدّ السابق. راجع الكميات قبل التأكيد." :
        "Previous count restored. Check quantities before confirming.") : (ar ? "العدّ محفوظ على هذا الجهاز" : "Count saved on this device")}</p>}
    <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => clear() && reset()}>
      {ar ? "احذف العدّ المحفوظ وابدأ من جديد" : "Discard saved count and start over"}
    </Button>
  </div>;
}
