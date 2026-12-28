import { useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, Minus, Plus, X } from "lucide-react";
import { maximum, minimum } from "../../src/utils/modifierLimits";
import { amount, cents, moneyLimit, quantityLimit, validLine, unitLabel, type Language, type Choice, type Group, type Line, type Product } from "./basket";
import { createMenuLineId, localizedName } from "./menuUtils";

export function Sheet({ ar, title, children, footer, close, locked }: {
  ar: boolean; title: string; children: ReactNode; footer: ReactNode; close: () => void; locked?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="sheet" aria-labelledby={label} onCancel={event => {
    event.preventDefault();
    if (!locked) close();
  }} onClick={event => {
    if (!locked && event.target === event.currentTarget) close();
  }}>
    <div className="sheet-layout">
      <header>
        <h2 id={label}>{title}</h2>
        <button className="quiet" type="button" onClick={close} disabled={locked} aria-label={ar ? "إغلاق" : "Close"}><X /></button>
      </header>
      <div className="sheet-content">{children}</div>
      <footer>{footer}</footer>
    </div>
  </dialog>;
}

export function Stepper({ ar, name, count, onChange, canIncrease = true }: {
  ar: boolean; name?: string; count: number; onChange: (qty: number) => void; canIncrease?: boolean;
}) {
  const suffix = name ? " · " + name : "";
  return <div className="stepper">
    <button type="button" disabled={count <= 1} onClick={() => onChange(count - 1)}
      aria-label={(ar ? "إنقاص الكمية" : "Decrease quantity") + suffix}><Minus /></button>
    <output aria-label={(ar ? "الكمية" : "Quantity") + suffix}>{count}</output>
    <button type="button" disabled={!canIncrease || count >= quantityLimit} onClick={() => onChange(count + 1)}
      aria-label={(ar ? "زيادة الكمية" : "Increase quantity") + suffix}><Plus /></button>
  </div>;
}

function Options({ group, selected, onChange, language }: {
  group: Group; selected: Choice[]; onChange: (options: Choice[]) => void; language: Language;
}) {
  const { locale, ar, money } = language;
  const min = minimum(group);
  const max = maximum(group);
  const one = group.selectionType === "single";
  const hint = min === max ? (ar ? "اختر " : "Choose ") + min : min
    ? (ar ? "اختر من " : "Choose ") + min + (ar ? " إلى " : " to ") + max
    : (ar ? "اختياري، حتى " : "Optional, up to ") + max;
  return <fieldset className="choices">
    <legend>{localizedName(group, locale)} <span>{hint}</span></legend>
    {group.options.map(option => {
      const checked = selected.some(item => item.key === option.key);
      const delta = cents(option.priceDelta);
      return <label key={option.key}>
        <input type={one ? "radio" : "checkbox"} name={group.key} checked={checked}
          disabled={!one && !checked && selected.length >= max}
          onChange={() => onChange(one ? [option] : checked ? selected.filter(item => item.key !== option.key) : [...selected, option])} />
        <span>{localizedName(option, locale)}</span>
        {delta !== 0 && <bdi className="price">{delta > 0 ? "+" : "−"}{money(Math.abs(delta))}</bdi>}
      </label>;
    })}
    {one && !min && <label>
      <input type="radio" name={group.key} checked={selected.length === 0} onChange={() => onChange([])} />
      {ar ? "بدون إضافة" : "None"}
    </label>}
  </fieldset>;
}

export function Picker({ product, language, add, close, subtotal }: {
  product: Product; language: Language; add: (line: Line) => void; close: () => void; subtotal: number;
}) {
  const { ar, locale, money } = language;
  const [id] = useState(createMenuLineId);
  const [count, setCount] = useState(1);
  const [options, setOptions] = useState<Record<string, Choice[]>>({});
  const line = { product, choices: Object.values(options).flat(), quantity: count, id };
  const value = amount(line);
  const validPrice = value >= 0 && value + subtotal <= moneyLimit;
  const description = ar ? product.descriptionAr || product.description : product.description || product.descriptionAr;
  return <Sheet ar={ar} title={localizedName(product, locale)} close={close} footer={
    <div className="add-line">
      <Stepper ar={ar} count={count} onChange={setCount} />
      <button type="button" className="primary" disabled={!validLine(line) || !validPrice} onClick={() => add(line)}>
        <Check /><span>{ar ? "أضف للطلب" : "Add to request"}</span>{validPrice && <bdi>{money(value)}</bdi>}
      </button>
    </div>
  }>
    {description && <p>{description}</p>}
    <div className="price-line"><span>{ar ? "سعر الوحدة" : "Unit price"} {unitLabel(product, locale)}</span><bdi className="price">{money(cents(product.price))}</bdi></div>
    {product.modifierGroups.map(group => <Options group={group} selected={options[group.key] ?? []} key={group.key}
      language={language} onChange={value => setOptions(current => ({ ...current, [group.key]: value }))} />)}
    {!validPrice && <p role="alert">{ar ? "تحقق من الكمية والإضافات." : "Check the quantity and options."}</p>}
  </Sheet>;
}
