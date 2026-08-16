import { useEffect, useMemo, useState } from "react";
import { Check, Minus, Plus, Send, ShoppingBag, Trash2, X } from "lucide-react";
import { cappedWhatsAppUrl, createMenuLineId, formatMenuNumber as western, localizedName as label, modifierSelectionsValid, safeTableCode, setMenuDocumentMetadata } from "./menuUtils";

type Locale = "ar" | "en";
type Option = { key: string; name: string; nameAr?: string; priceDelta: number };
type Group = { key: string; name: string; nameAr?: string; selectionType: "single" | "multiple"; required: boolean; minSelect?: number; maxSelect?: number; options: Option[] };
type Product = { key: string; categoryKey: string; name: string; nameAr?: string; description?: string; descriptionAr?: string; price: number; imageUrl?: string; modifierGroups: Group[] };
type MenuTheme = { primary: string; accent: string; background: string; surface: string; text: string };
type Menu = { slug: string; store: { name: string; nameAr?: string; logoUrl?: string; currency: string; theme: MenuTheme }; defaultLocale: Locale; whatsappNumber: string; serviceModes: string[]; menuNote?: string; menuNoteAr?: string; orderingNote?: string; orderingNoteAr?: string; availability: { isOpen: boolean }; categories: Array<{ key: string; name: string; nameAr?: string; products: Product[] }> };
type CartLine = { id: string; product: Product; options: Option[]; quantity: number };

export default function App() {
  const slug = location.pathname.split("/").filter(Boolean)[0] ?? "";
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState(false);
  const [locale, setLocale] = useState<Locale>(() => localStorage.getItem("menu-locale") === "en" ? "en" : "ar");
  const [selected, setSelected] = useState<Product | null>(null);
  const [chosen, setChosen] = useState<Record<string, Option[]>>({});
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [serviceMode, setServiceMode] = useState("");
  useEffect(() => { fetch(`/api/v1/public/menu/${encodeURIComponent(slug)}?contract=2026-08`).then(async r => { if (!r.ok) throw new Error(); return r.json(); }).then(r => { setMenu(r.data); setLocale(current => localStorage.getItem("menu-locale") ? current : r.data.defaultLocale); setServiceMode(r.data.serviceModes[0] ?? ""); }).catch(() => setError(true)); }, [slug]);
  useEffect(() => { document.documentElement.lang = locale; document.documentElement.dir = locale === "ar" ? "rtl" : "ltr"; localStorage.setItem("menu-locale", locale); }, [locale]);
  useEffect(() => {
    if (!menu) return;
    setMenuDocumentMetadata({
      title: locale === "ar" ? menu.store.nameAr || menu.store.name : menu.store.name,
      description: locale === "ar" ? menu.menuNoteAr || menu.menuNote || "قائمة المتجر" : menu.menuNote || "Browse the store menu",
      slug: menu.slug,
      themeColor: menu.store.theme.primary,
    });
  }, [menu, locale]);
  const total = useMemo(() => cart.reduce((sum, line) => sum + (line.product.price + line.options.reduce((n, o) => n + o.priceDelta, 0)) * line.quantity, 0), [cart]);
  const copy = locale === "ar" ? { unavailable: "القائمة غير متاحة", closed: "الطلبات مغلقة الآن", open: "متاح للطلب", cart: "طلبك", empty: "لم تختر أي صنف بعد", noProducts: "لا توجد أصناف متاحة حالياً", add: "أضف للطلب", send: "إرسال الطلب عبر واتساب", pending: "هذا طلب مبدئي وغير مؤكد حتى يرد المتجر بالتأكيد.", total: "المجموع", required: "اختيار مطلوب", pickup: "استلام", delivery: "توصيل", dine_in: "داخل المحل", table: "الطاولة" } : { unavailable: "Menu unavailable", closed: "Ordering is closed", open: "Open for requests", cart: "Your request", empty: "Your cart is empty", noProducts: "No products are currently available", add: "Add to request", send: "Send request on WhatsApp", pending: "This is a request, not a confirmed order. The store must reply to confirm it.", total: "Total", required: "Required selection", pickup: "Pickup", delivery: "Delivery", dine_in: "Dine in", table: "Table" };
  if (error) return <State title={copy.unavailable} />;
  if (!menu) return <State title="..." />;
  const table = safeTableCode(new URLSearchParams(location.search).get("table"));

  const openProduct = (product: Product) => { setSelected(product); setChosen({}); };
  const selectionValid = selected ? modifierSelectionsValid(selected.modifierGroups, chosen) : false;
  const add = () => {
    if (!selected || !selectionValid) return;
    const options = Object.values(chosen).flat();
    setCart(lines => [...lines, { id: createMenuLineId(), product: selected, options, quantity: 1 }]); setSelected(null);
  };
  const send = () => {
    if (!cart.length || !menu.availability.isOpen) return;
    const lines = cart.slice(0, 30).map((line, i) => `${i + 1}. ${western(line.quantity, locale)} x ${label(line.product, locale)}${line.options.length ? ` (${line.options.map(o => label(o, locale)).join(", ")})` : ""}`);
    const modeLabel = copy[serviceMode as keyof typeof copy] ?? serviceMode;
    const text = [`${copy.cart} - ${locale === "ar" ? menu.store.nameAr || menu.store.name : menu.store.name}`, `${modeLabel}${table ? ` | ${copy.table}: ${table}` : ""}`, "", ...lines, "", `${copy.total}: ${western(total, locale, menu.store.currency)}`, "", copy.pending].join("\n").slice(0, 3500);
    window.open(cappedWhatsAppUrl(menu.whatsappNumber, text), "_blank", "noopener,noreferrer");
  };

  const themeStyle = { "--brand": menu.store.theme.primary, "--accent": menu.store.theme.accent, "--page": menu.store.theme.background, "--surface": menu.store.theme.surface, "--ink": menu.store.theme.text, "--brand-ink": readableText(menu.store.theme.primary), "--accent-ink": readableText(menu.store.theme.accent) } as React.CSSProperties;
  return <div className="app-shell" style={themeStyle}>
    <header className="hero">
      <div className="hero-inner"><div className="identity">{menu.store.logoUrl ? <img src={menu.store.logoUrl} alt="" /> : <span>{(menu.store.nameAr || menu.store.name).slice(0, 1)}</span>}<div><h1>{locale === "ar" ? menu.store.nameAr || menu.store.name : menu.store.name}</h1><p>{locale === "ar" ? menu.menuNoteAr || menu.menuNote : menu.menuNote}</p></div></div><button className="locale" onClick={() => setLocale(locale === "ar" ? "en" : "ar")}>{locale === "ar" ? "EN" : "ع"}</button></div>
    </header>
    <main>
      <div className={`status ${menu.availability.isOpen ? "is-open" : "is-closed"}`}><span />{menu.availability.isOpen ? copy.open : copy.closed}</div>
      {menu.serviceModes.length > 1 && <div className="modes">{menu.serviceModes.map(mode => <button key={mode} className={serviceMode === mode ? "active" : ""} onClick={() => setServiceMode(mode)}>{copy[mode as keyof typeof copy] ?? mode}</button>)}</div>}
      {(locale === "ar" ? menu.orderingNoteAr || menu.orderingNote : menu.orderingNote) && <p className="ordering-note">{locale === "ar" ? menu.orderingNoteAr || menu.orderingNote : menu.orderingNote}</p>}
      {menu.categories.length === 0 && <div className="empty-menu"><ShoppingBag/><p>{copy.noProducts}</p></div>}
      {menu.categories.map(category => <section key={category.key}><h2>{label(category, locale)}</h2><div className="products">{category.products.map(product => <button className="product" key={product.key} onClick={() => openProduct(product)}>{product.imageUrl && <img src={product.imageUrl} alt="" loading="lazy" />}<div className="product-copy"><h3>{label(product, locale)}</h3><p>{locale === "ar" ? product.descriptionAr || product.description : product.description}</p><strong>{western(product.price, locale, menu.store.currency)}</strong></div><span className="add-icon"><Plus /></span></button>)}</div></section>)}
    </main>
    {cart.length > 0 && <button className="cart-bar" onClick={() => setCartOpen(true)}><ShoppingBag /><span>{copy.cart} ({western(cart.reduce((n,l) => n + l.quantity,0), locale)})</span><strong>{western(total, locale, menu.store.currency)}</strong></button>}
    {selected && <div className="overlay" role="dialog" aria-modal="true"><div className="sheet"><button className="close" onClick={() => setSelected(null)}><X /></button><h2>{label(selected, locale)}</h2><p>{locale === "ar" ? selected.descriptionAr || selected.description : selected.description}</p>{selected.modifierGroups.map(group => <fieldset key={group.key}><legend>{label(group, locale)} {(group.required || (group.minSelect ?? 0) > 0) && <small>{copy.required}</small>}</legend>{group.options.map(option => { const checked = chosen[group.key]?.some(o => o.key === option.key) ?? false; return <label className="option" key={option.key}><input type={group.selectionType === "single" ? "radio" : "checkbox"} name={group.key} checked={checked} onChange={() => setChosen(current => { const existing = current[group.key] ?? []; const next = group.selectionType === "single" ? [option] : checked ? existing.filter(o => o.key !== option.key) : [...existing, option].slice(0, group.maxSelect ?? 99); return { ...current, [group.key]: next }; })}/><span>{checked && <Check />}</span>{label(option, locale)}<b>{option.priceDelta ? `+ ${western(option.priceDelta, locale, menu.store.currency)}` : ""}</b></label>})}</fieldset>)}<button className="primary" disabled={!selectionValid} onClick={add}>{copy.add} · {western(selected.price + Object.values(chosen).flat().reduce((n,o)=>n+o.priceDelta,0), locale, menu.store.currency)}</button></div></div>}
    {cartOpen && <div className="overlay" role="dialog" aria-modal="true"><div className="sheet cart-sheet"><button className="close" onClick={() => setCartOpen(false)}><X /></button><h2>{copy.cart}</h2>{cart.length === 0 ? <p>{copy.empty}</p> : cart.map(line => <div className="line" key={line.id}><div><strong>{label(line.product, locale)}</strong><small>{line.options.map(o => label(o, locale)).join(", ")}</small></div><div className="quantity"><button onClick={() => setCart(c => c.map(x => x.id === line.id ? {...x, quantity: Math.max(1,x.quantity-1)}:x))}><Minus /></button><span>{western(line.quantity,locale)}</span><button onClick={() => setCart(c => c.map(x => x.id === line.id ? {...x, quantity: Math.min(99,x.quantity+1)}:x))}><Plus /></button><button onClick={() => setCart(c => c.filter(x => x.id !== line.id))}><Trash2 /></button></div></div>)}<div className="total"><span>{copy.total}</span><strong>{western(total,locale,menu.store.currency)}</strong></div><button className="primary send" disabled={!menu.availability.isOpen || !cart.length} onClick={send}><Send />{copy.send}</button><p className="notice">{copy.pending}</p></div></div>}
  </div>;
}

function State({ title }: { title: string }) { return <div className="state"><ShoppingBag/><h1>{title}</h1></div>; }

function readableText(hex: string) {
  const rgb = /^#([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!rgb) return "#ffffff";
  const channels = [0, 2, 4].map((index) => parseInt(rgb.slice(index, index + 2), 16));
  const luminance = channels.reduce((sum, channel, index) => sum + channel * [0.299, 0.587, 0.114][index], 0);
  return luminance > 150 ? "#172019" : "#ffffff";
}
