import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, RotateCcw } from "lucide-react";
import { useNetworkStatus } from "@/app/NetworkStatusProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatDateTime, useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { api } from "@/services/api";
import { ApiError } from "@/services/http";
import type { Store } from "@/types";
import type { ShopAnswer } from "@/types/shopQuestions";

const prompts = {
  ar: ["قديش بعنا اليوم؟", "كم لازم يكون بالدرج؟", "شو قرب يخلص؟", "مين عليه دين؟"],
  en: ["Sales today?", "Expected cash", "Low stock?", "Who owes money?"],
};

function destination(answer: ShopAnswer) {
  switch (answer.destination) {
    case "drawer": return "/cash-sessions";
    case "stock": return "/products?lowStock=sellable";
    case "accounts": return "/customer-debts";
    case "reports": return answer.range ? "/reports?" + new URLSearchParams(answer.range) : "/reports";
  }
}

// The server isolates each formatted amount with LRI and PDI. Keep its currency on the same line.
function keepAmountsTogether(line: string) {
  return line.split(/(\u2066[^\u2069]+\u2069)/).map((part, i) =>
    i % 2 ? <span key={i} className="money whitespace-nowrap">{part}</span> : part);
}

function Answer({ result }: { result: ShopAnswer }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const link = destination(result);
  const when = result.period === "today" ? (ar ? "اليوم" : "Today") : result.range ? formatDate(result.range.from, locale)
    : result.period === "current_shift" ? (ar ? "الوردية الحالية" : "Current shift") : null;
  return <div data-testid="shop-answer" className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t pt-3">
    <div className="min-w-0 flex-1 basis-64 break-words">
      <p className="text-base font-semibold leading-relaxed">
        {result.message.split("\n").map((line, index) => (
          <span key={index} className={cn("block", result.intent === "sales_summary" &&
            "font-normal last:mt-1 last:border-t last:pt-1 last:font-bold")}>
            {result.unit === "minor" ? keepAmountsTogether(line) : line}
          </span>
        ))}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        <bdi>{result.branch}</bdi>{when && <span> · {when}</span>}
        <span className="block">{ar ? "حتى" : "As of"} <time dateTime={result.asOf}>{formatDateTime(result.asOf, locale, result.timezone)}</time></span>
      </p>
    </div>
    {link && <Button asChild variant="link" className="px-0">
      <Link to={link}>{ar ? "عرض التقرير" : "View report"}<ArrowRight className="rtl:rotate-180" /></Link>
    </Button>}
  </div>;
}

type Failure = "branch" | "private" | "busy" | "offline";

function failureOf(error: unknown): Failure {
  if (error instanceof ApiError) {
    if (error.code === "store_context_required") return "branch";
    if (error.status === 403) return "private";
    if (error.status === 429) return "busy";
  }
  return "offline";
}

export default function ShopQuestions({ store }: { store: Store }) {
  const { locale, t } = useI18n();
  const ar = locale === "ar";
  const network = useNetworkStatus();
  const active = useRef<AbortController>();
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<ShopAnswer>();
  const [failure, setFailure] = useState<Failure>();
  const pending = !!question && !failure && !result;
  useEffect(() => () => active.current?.abort(), []);

  const ask = async (value: string) => {
    const input = value.trim();
    if (!input || input === question && pending) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setQuestion(input);
    setDraft("");
    setFailure(undefined);
    setResult(undefined);
    const timer = window.setTimeout(() => {
      if (request.signal.aborted) return;
      request.abort();
      setFailure("offline");
    }, 8000);
    try {
      if (network.status === "offline") await network.retry();
      if (request.signal.aborted) return;
      const next = await api.reports.ask(input, locale, request.signal);
      if (request.signal.aborted) return;
      if (next.storeId !== store.id || next.currency !== store.currency || !next.message || !next.asOf ||
        (next.outcome === "answer" && (!next.complete || !Number.isSafeInteger(next.value)))) {
        setFailure("offline");
        return;
      }
      setResult(next);
    } catch (error) {
      if (!request.signal.aborted) setFailure(failureOf(error));
    } finally { window.clearTimeout(timer); }
  };
  const message = {
    branch: ar ? "اختر الفرع أولًا." : "Select your branch first.",
    private: ar ? "هذه المعلومة محجوبة أو ليست ضمن صلاحياتك." : "This information is private or outside your permissions.",
    busy: ar ? "بلغت حدّ الأسئلة. حاول بعد دقيقة." : "Question limit reached. Try again in a minute.",
    offline: ar ? "تعذّر الحصول على إجابة مؤكّدة." : "Couldn't verify the answer.",
  };

  return <section aria-label={t("questions.title")} className="min-w-0 p-3 sm:p-4">
    <div className="flex flex-wrap gap-3">
      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
        {prompts[locale].map(label => <Button type="button" key={label} variant="outline"
          aria-pressed={label === question} onClick={() => void ask(label)}
          className="h-auto min-h-11 whitespace-normal rounded-xl px-3 py-2 leading-5 aria-pressed:border-primary aria-pressed:bg-primary-soft aria-pressed:text-primary sm:px-4">
          {label}
        </Button>)}
      </div>
      <form className="flex min-w-0 max-w-xl flex-1 basis-72 items-center gap-2" onSubmit={e => { e.preventDefault(); void ask(draft); }}>
        <Input dir="auto" className="h-11 min-w-0 rounded-xl" value={draft} onChange={e => setDraft(e.target.value)}
          placeholder={ar ? "كم رجّعنا اليوم؟" : "Refunds today?"}
          autoComplete="off" spellCheck={false} maxLength={160} aria-label={ar ? "سؤالك" : "Your question"} />
        <Button type="submit" className="min-h-11 rounded-xl font-semibold" disabled={!draft.trim()}>{ar ? "اسأل" : "Ask"}</Button>
      </form>
    </div>
    <div role="status" aria-live="polite" aria-atomic="true">
      {pending && <p className="pt-3 text-sm text-muted-foreground">{t("common.loading")}</p>}
      {result && <Answer result={result} />}
    </div>
    {failure && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2">
      <p className="text-sm font-medium">{message[failure]}</p>
      {failure === "branch" && <Button variant="link" asChild><Link to="/select-store">{t("branch.choose")}</Link></Button>}
      {failure === "offline" && <Button variant="outline" onClick={() => void ask(question)}><RotateCcw />{t("common.retry")}</Button>}
    </div>}
  </section>;
}
