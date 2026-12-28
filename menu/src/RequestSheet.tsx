import { useEffect, useRef, useState } from "react";
import { Copy, MessageCircle, RefreshCw, TextSelect, Trash2 } from "lucide-react";
import { amount, compose, disclaimer, lineLimit, reconcile, serviceLabel, total, unitLabel, type Language, type Line, type Menu, type Service } from "./basket";
import { cappedWhatsAppUrl, localizedName } from "./menuUtils";
import { menuApi, MenuUnavailable } from "./menuApi";
import { Sheet, Stepper } from "./Picker";

export type CheckFailure = "offline" | "unavailable";
type Problem = "closed" | "changed" | "items" | "long" | "copy" | "mode";

const blocksRequest = (line: Line) => line.issue && line.issue !== "price";

const warnings: Record<Problem | CheckFailure, [string, string]> = {
  offline: ["تعذّر تحديث الطلب. تحقّق من الاتصال وأعد المحاولة.", "Check your connection and try again."],
  unavailable: ["القائمة غير متاحة الآن. احتفظنا بطلبك هنا.", "This menu is unavailable right now. Your request is still here."],
  closed: ["المتجر مغلق الآن. أعد المحاولة عند فتحه.", "The store is closed now. Try again when it opens."],
  changed: ["تغيّرت تفاصيل الطلب. راجع السعر الجديد قبل المتابعة.", "Your request changed. Review the updated price before continuing."],
  items: ["بعض الأصناف أو الكميات غير متاحة. عدّل الطلب وأعد المحاولة.", "Some items or quantities are no longer available. Adjust your request."],
  long: ["الطلب أطول من رابط واتساب. انسخ النص كاملًا وأرسله للمتجر.", "The request is too long for a WhatsApp link. Copy the complete text instead."],
  copy: ["تعذّر النسخ التلقائي. انسخ النص المحدّد والصقه في محادثة المتجر.", "Couldn’t copy automatically. Copy the selected text and paste it into the store’s chat."],
  mode: ["تغيّرت طريقة الاستلام. راجع اختيارك أولًا.", "The service changed. Review the selected method."],
};

export function RequestSheet({ menu, mode, table, lines, update, refresh, checkFailure, onCheckFailure, language, close }: {
  menu: Menu; mode: Service; table?: string; lines: Line[]; update: (lines: Line[]) => void;
  checkFailure?: CheckFailure; onCheckFailure: (failure: CheckFailure) => void;
  refresh: (fresh: Menu, selected: Service) => void; language: Language; close: () => void;
}) {
  const { ar, locale, money } = language;
  const [problem, warn] = useState<Problem>();
  const [manual, showManual] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const requestText = useRef<HTMLTextAreaElement>(null);
  const blockedItems = lines.some(blocksRequest);
  const warning = checkFailure ?? problem ?? (!menu.availability.isOpen ? "closed" : blockedItems ? "items" : undefined);
  const checkOnly = blockedItems || warning === "closed" || warning === "items" || warning === "offline" || warning === "unavailable";
  const primary = checkOnly ? "check" : problem === "copy" ? "select" : manual ? "copy" : "whatsapp";

  function selectText() {
    requestText.current?.focus();
    requestText.current?.select();
  }

  useEffect(() => {
    if (!busy && problem === "copy") selectText();
  }, [busy, problem]);

  const edit = (line: Line, quantity: number) => {
    if (working.current) return;
    warn(undefined);
    showManual("");
    setCopied(false);
    const next = quantity === 0 ? lines.filter(row => row.id !== line.id)
      : lines.map(current => current.id === line.id ? { ...current, quantity, issue: undefined } : current);
    // Availability is checked per product across lines, including different options.
    update(next.map(item => item.issue === "stock" && item.product.key === line.product.key
      ? { ...item, issue: undefined } : item));
    if (!next.length) close();
  };

  async function confirm(action: "check" | "copy" | "whatsapp") {
    if (!lines.length || working.current) return;
    working.current = true;
    setBusy(true);
    setCopied(false);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const fresh = await menuApi.check(menu.slug, lines, controller.signal);
      warn(undefined);
      showManual("");
      const verified = reconcile(lines, fresh);
      const currentMode = fresh.serviceModes.includes(mode) ? mode : fresh.serviceModes[0];
      update(verified);
      refresh(fresh, currentMode);
      if (!fresh.availability.isOpen) return warn("closed");
      if (currentMode !== mode) return warn("mode");
      if (verified.some(blocksRequest)) return warn("items");
      if (verified.some(line => line.issue) || fresh.store.currency !== menu.store.currency
        || fresh.whatsappNumber !== menu.whatsappNumber || fresh.store.name !== menu.store.name) return warn("changed");
      const message = compose(verified, fresh, locale, mode, table);
      if (!message) return warn("items");
      const url = cappedWhatsAppUrl(fresh.whatsappNumber, message);
      if (!url) showManual(message);
      if (action === "copy") {
        try {
          await navigator.clipboard.writeText(message);
          setCopied(true);
        } catch {
          showManual(message);
          warn("copy");
        }
        return;
      }
      if (!url) return warn("long");
      if (action === "whatsapp") window.location.assign(url);
    } catch (error) {
      showManual("");
      onCheckFailure(error instanceof MenuUnavailable ? "unavailable" : "offline");
    } finally {
      window.clearTimeout(timeout);
      working.current = false;
      setBusy(false);
    }
  }
  const itemText = (line: Line) => line.issue === "stock" ? ar ? "قلّل الكمية الكلية لهذا الصنف" : "Reduce the total quantity of this item"
    : line.issue === "options" ? ar ? "تغيّرت الخيارات. احذف الصنف واختره من جديد." : "Options changed. Remove this item and choose it again."
      : ar ? "لم يعد متاحًا. احذفه من الطلب." : "No longer available. Remove this item.";
  return <Sheet ar={ar} close={close} locked={busy} title={ar ? "طلبك" : "Your request"} footer={<>
    <div className="price-line"><span>{ar ? "المجموع التقديري" : "Estimated total"}</span><bdi>{money(total(lines))}</bdi></div>
    {!busy && warning && <p role="alert">{warnings[warning][ar ? 0 : 1]}</p>}
    <div className="send">
      <button type="button" className="primary" disabled={busy}
        onClick={() => primary === "select" ? selectText() : void confirm(primary)}>
        {primary === "check" && <><RefreshCw />{ar ? "تحقّق من التوفر مجددًا" : "Check availability again"}</>}
        {primary === "select" && <><TextSelect />{ar ? "تحديد النص كاملًا" : "Select all text"}</>}
        {primary === "copy" && <><Copy />{ar ? "نسخ الطلب" : "Copy request"}</>}
        {primary === "whatsapp" && <><MessageCircle />{ar ? "متابعة عبر واتساب" : "Continue on WhatsApp"}</>}
      </button>
      {(primary === "whatsapp" || primary === "select") &&
        <button type="button" className="quiet copy" disabled={busy} onClick={() => void confirm("copy")}>
          <Copy />{primary === "select" ? ar ? "إعادة النسخ" : "Retry copy" : ar ? "نسخ" : "Copy"}
        </button>}
    </div>
    <p role="status">{busy ? ar ? "نتحقق من الأسعار والتوفر…" : "Checking prices and availability…"
      : copied ? ar ? "نُسخ الطلب كاملًا. الصقه في محادثة المتجر." : "Complete request copied. Paste it into the store’s chat." : disclaimer(locale)}</p>
  </>}>
    <p className="mode-line">{serviceLabel(mode, locale, table)}</p>
    {lines.length >= lineLimit && <p>{ar ? "الحد الأقصى 30 صنفًا في الطلب." : "A request can contain up to 30 lines."}</p>}
    {!busy && manual && <label className="manual">
      <bdi dir="ltr">+{menu.whatsappNumber}</bdi>
      <textarea ref={requestText} aria-label={ar ? "نص الطلب" : "Request text"} readOnly rows={6} value={manual} onFocus={event => event.currentTarget.select()} />
    </label>}
    <fieldset disabled={busy} className="lines" aria-label={ar ? "أصناف الطلب" : "Requested items"}>
      {lines.map(line => {
        const name = localizedName(line.product, locale);
        return <article key={line.id}>
          <div className="price-line">
            <strong><bdi>{name}</bdi> {unitLabel(line.product, locale)}</strong>
            <bdi>{line.issue === "price" && line.previous !== undefined && <del>{money(line.previous)}</del>} {money(amount(line))}</bdi>
          </div>
          {!!line.choices.length && <p>{line.choices.map(choice => localizedName(choice, locale)).join(ar ? "، " : ", ")}</p>}
          {blocksRequest(line) && <strong>{itemText(line)}</strong>}
          <div className="edit-line">
            {line.issue === "missing" || line.issue === "options"
              ? <span>{ar ? "الكمية " : "Quantity "}{line.quantity}</span>
              : <Stepper ar={ar} count={line.quantity} name={name} canIncrease={line.issue !== "stock"} onChange={value => edit(line, value)} />}
            <button type="button" className="quiet" onClick={() => edit(line, 0)} aria-label={(ar ? "حذف " : "Remove ") + name}><Trash2 /></button>
          </div>
        </article>;
      })}
    </fieldset>
  </Sheet>;
}
