import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronUp, MapPin, Moon, Plus, Search, ShoppingBag, Sun, X } from "lucide-react";
import { cents, lineLimit, serviceLabel, total, unitLabel, validLine, words, type Line, type Menu, type Product, type Service } from "./basket";
import { slug, subscribeMenu, type MenuProblem } from "./menuRequest";
import { localizedName, safeTableCode, setMenuDocumentMetadata, type MenuLocale } from "./menuUtils";
import { Picker } from "./Picker";
import { RequestSheet, type CheckFailure } from "./RequestSheet";
import { ProductThumbnail } from "../../src/components/ProductThumbnail";
import { searchKey } from "../../src/utils/searchKey";
import { menuTheme } from "../../src/utils/menuTheme";

const table = safeTableCode(new URLSearchParams(location.search).get("table"));
const serviceKey = "service." + slug + "." + (table ?? "");
// Keep the original key for visits without a table. Never copy it into a table request.
const requestKey = "request." + slug + (table ? "." + table : "");
const preference = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const remember = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* Keep the choice in this page. */ }
};

function initialService(menu: Menu) {
  try {
    const saved = sessionStorage.getItem(serviceKey);
    const choice = menu.serviceModes.find(mode => mode === saved);
    if (choice) return choice;
  } catch { /* Use the table or shop default. */ }
  return table && menu.serviceModes.includes("dine_in") ? "dine_in" : menu.serviceModes[0];
}

function savedRequest(): Line[] {
  try {
    const rows: Line[] = JSON.parse(sessionStorage.getItem(requestKey) || "[]");
    if (Array.isArray(rows) && rows.length <= lineLimit && rows.every(row => row?.product?.key && row.product.name
      && row.id && Array.isArray(row.choices) && row.choices.every(choice => typeof choice.name === "string")
      && typeof row.product.name === "string" && validLine(row))) return rows;
  } catch { /* An unavailable session store does not block browsing. */ }
  return [];
}

function Logo({ url, initials }: { url?: string; initials: string }) {
  const [failed, setFailed] = useState("");
  if (!url || failed === url || !/^https:\/\//i.test(url)) return <span className="monogram">{initials}</span>;
  return <img src={url} width={58} height={58} decoding="async" loading="eager"
    referrerPolicy="no-referrer" alt="" onError={() => setFailed(url)} />;
}

export default function App() {
  const [menu, setMenu] = useState<Menu>();
  const [problem, setProblem] = useState<MenuProblem>();
  const [attempt, retry] = useState(0);
  const [choice, choose] = useState(() => preference("menu-locale"));
  const [dark, setDark] = useState(() => {
    const saved = preference("menu-theme");
    return saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  });
  const locale: MenuLocale = choice === "ar" || choice === "en" ? choice : menu?.defaultLocale ?? "ar";
  const ar = locale === "ar";
  useEffect(() => subscribeMenu(result => {
    if (typeof result === "string") setProblem(result);
    else setMenu(result);
  }), [attempt]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = ar ? "rtl" : "ltr";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    if (menu) setMenuDocumentMetadata({
      title: localizedName(menu.store, locale),
      description: (ar ? menu.menuNoteAr : menu.menuNote) || (ar ? "قائمة المتجر" : "Store menu"),
      slug, themeColor: dark ? "#121814" : menu.store.theme.primary,
    });
  }, [ar, dark, locale, menu]);

  const actions = <div className="preferences">
    <button type="button" onClick={() => {
      const next = ar ? "en" : "ar";
      choose(next);
      remember("menu-locale", next);
    }} lang={ar ? "en" : "ar"}>{ar ? "English" : "العربية"}</button>
    <button type="button" aria-label={ar ? "الوضع الداكن" : "Dark mode"} aria-pressed={dark} onClick={() => {
      setDark(!dark);
      remember("menu-theme", dark ? "light" : "dark");
    }}>{dark ? <Sun /> : <Moon />}</button>
  </div>;

  if (!menu) return <main className="notice">
    {actions}
    {!slug || problem ? <>
      <h1>{problem === "offline" ? ar ? "تعذّر تحميل القائمة" : "Couldn’t load menu" : ar ? "القائمة غير متاحة" : "Menu unavailable"}</h1>
      {slug
        ? <button onClick={() => { setProblem(undefined); retry(value => value + 1); }}>{ar ? "إعادة المحاولة" : "Try again"}</button>
        : <p>{ar ? "افتح رابط قائمة المتجر أو امسح رمزها بالكاميرا." : "Open the shop’s menu link or scan its QR code."}</p>}
    </> : <p role="status">{ar ? "تحميل القائمة…" : "Loading menu…"}</p>}
  </main>;
  return <Storefront menu={menu} setMenu={setMenu} locale={locale} dark={dark} actions={actions} />;
}

function Storefront({ menu, setMenu, locale, dark, actions }: {
  menu: Menu; setMenu: (value: Menu) => void; locale: MenuLocale; dark: boolean; actions: React.ReactNode;
}) {
  const language = words(locale, menu.store.currency);
  const { ar, money } = language;
  const [mode, chooseMode] = useState<Service>(() => initialService(menu));
  const [lines, update] = useState(savedRequest);
  const [picker, select] = useState<Product>();
  const [review, show] = useState(false);
  const [checkFailure, setCheckFailure] = useState<CheckFailure>();
  const [term, search] = useState("");
  const top = useRef<HTMLDivElement>(null);
  const selectedMode = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const showTable = mode === "dine_in" && !!table;
  const title = localizedName(menu.store, locale);
  const note = ar ? menu.menuNoteAr || menu.menuNote : menu.menuNote || menu.menuNoteAr;
  const orderNote = ar ? menu.orderingNoteAr || menu.orderingNote : menu.orderingNote || menu.orderingNoteAr;
  const isOpen = menu.availability.isOpen;
  const amount = total(lines);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const filtered = useMemo(() => {
    const text = searchKey(term);
    if (!text) return menu.categories;
    return menu.categories.map(group => ({
      ...group, products: group.products.filter(item => [group.name, group.nameAr, item.name, item.nameAr, item.description, item.descriptionAr]
        .some(value => value && searchKey(value).includes(text))),
    })).filter(group => group.products.length);
  }, [menu.categories, term]);

  useEffect(() => {
    try {
      if (lines.length) {
        sessionStorage.setItem(requestKey, JSON.stringify(lines));
        sessionStorage.setItem(serviceKey, mode);
      } else {
        sessionStorage.removeItem(requestKey);
        sessionStorage.removeItem(serviceKey);
      }
    } catch { /* Retain the live in-memory request. */ }
  }, [lines, mode]);

  const refresh = (fresh: Menu, selected: Service) => {
    setCheckFailure(undefined);
    const current = new Map(fresh.categories.flatMap(group => group.products.map(product => [product.key, product] as const)));
    const requested = new Set(lines.map(line => line.product.key));
    chooseMode(selected);
    setMenu({ ...fresh, categories: menu.categories.map(group => ({
      ...group, products: group.products.filter(item => !requested.has(item.key) || current.has(item.key))
        .map(item => current.get(item.key) ?? item),
    })).filter(group => group.products.length) });
  };

  return <div className="storefront" style={menuTheme(menu.store.theme, dark)} ref={top}>
    <header className="mast">
      <div className="wrap">
        <div className="tools">
          <span className="open">
            <span aria-hidden>{isOpen && !checkFailure ? "●" : "○"}</span>
            {checkFailure ? ar ? "التوفر غير مؤكّد" : "Availability unconfirmed"
              : isOpen ? ar ? "نستقبل الطلبات" : "Open for requests" : ar ? "مغلق الآن" : "Closed now"}
          </span>
          {actions}
        </div>
        <div className="identity">
          <Logo url={menu.store.logoUrl} initials={title.slice(0, 2)} />
          <div>
            <h1 dir="auto">{title}</h1>
            {note && <p>{note}</p>}
            {menu.store.address && <p className="address"><MapPin />{menu.store.address}</p>}
          </div>
        </div>
      </div>
    </header>
    <main className="wrap">
      <div className="setup">
        <div>
          <div role="group" aria-label={ar ? "طريقة الاستلام" : "Service method"} className="modes">
            {menu.serviceModes.map(option => <button key={option} type="button" aria-pressed={mode === option}
              ref={mode === option ? selectedMode : undefined}
              aria-describedby={option === "dine_in" && showTable ? "menu-table" : undefined}
              onClick={() => chooseMode(option)}>{serviceLabel(option, locale)}</button>)}
          </div>
          {showTable && <p className="mode-line" id="menu-table">{ar ? "طاولة " : "Table "}<bdi dir="ltr">{table}</bdi></p>}
        </div>
        <div className="search">
          <label>
            <Search aria-hidden />
            <input ref={searchInput} type="search" dir={term ? "auto" : undefined} value={term} onChange={event => search(event.target.value)}
              aria-label={ar ? "البحث في القائمة" : "Search the menu"} placeholder={ar ? "ابحث عن صنف" : "Find an item"} />
          </label>
          {term && <button type="button" aria-label={ar ? "مسح البحث" : "Clear search"} onClick={() => {
            search("");
            searchInput.current?.focus();
          }}><X aria-hidden /></button>}
        </div>
      </div>
      {orderNote && <p className="instruction">{orderNote}</p>}
      {filtered.length > 1 && <nav aria-label={ar ? "أقسام القائمة" : "Categories"}>
        {filtered.map(group => <a key={group.key} href={"#group-" + group.key}>{localizedName(group, locale)}</a>)}
      </nav>}
      {!filtered.length && <div className="empty">
        <p role="status">{term ? ar ? "لم نجد صنفًا مطابقًا" : "No matching items"
          : ar ? "لا توجد أصناف متاحة حاليًا" : "There are no available items right now"}</p>
      </div>}
      {filtered.map(group => <section className="category" key={group.key} id={"group-" + group.key}>
        <h2>{localizedName(group, locale)} <small>{group.products.length}</small></h2>
        <div className="items">
          {group.products.map(item => {
            const description = ar ? item.descriptionAr || item.description : item.description || item.descriptionAr;
            const unit = unitLabel(item, locale);
            return <button className="item" type="button" key={item.key} disabled={!isOpen} onClick={() => {
              if (lines.length >= lineLimit) { show(true); return; }
              select(item);
            }}>
              {item.imageUrl && /^https:\/\//i.test(item.imageUrl) &&
                <ProductThumbnail key={item.imageUrl} src={item.imageUrl} thumbnailUrl={item.thumbnailUrl} size={80} />}
              <span className="item-text">
                <strong><bdi>{localizedName(item, locale)}</bdi></strong>
                {description && <span className="description" dir="auto">{description}</span>}
                <bdi className="price">{money(cents(item.price))}{unit && " / " + unit}</bdi>
              </span>
              {isOpen && <span className="plus" aria-hidden><Plus /></span>}
            </button>;
          })}
        </div>
      </section>)}
      {filtered.length > 2 && <button type="button" className="quiet" onClick={() => {
        top.current?.scrollIntoView();
        selectedMode.current?.focus();
      }}>
        <ChevronUp />{ar ? "بداية القائمة" : "Back to top"}
      </button>}
    </main>
    {lines.length > 0 && <button type="button" className="basket-bar" onClick={() => show(true)}>
      <ShoppingBag /><span>{ar ? "مراجعة الطلب" : "Review request"} ({count})</span><bdi>{money(amount)}</bdi>
    </button>}
    {picker && <Picker product={picker} subtotal={amount} language={language} close={() => select(undefined)}
      add={line => { update(previous => [...previous, line]); select(undefined); }} />}
    {review && <RequestSheet language={language} menu={menu} mode={mode} table={table} lines={lines} update={update}
      checkFailure={checkFailure} onCheckFailure={setCheckFailure} refresh={refresh} close={() => show(false)} />}
  </div>;
}
