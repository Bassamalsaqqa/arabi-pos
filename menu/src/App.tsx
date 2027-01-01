import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Bike, CheckCircle2, Clock, Globe, LayoutGrid, List, ListFilter, MapPin, Moon, Package, PanelTop,
  RefreshCw, Search, ShoppingBag, Store, Sun, UtensilsCrossed, WifiOff, X,
} from "lucide-react";
import { cents, lineLimit, serviceLabel, total, unitLabel, validLine, words, type Line, type Menu, type Product, type Service } from "./basket";
import { slug, subscribeMenu, type MenuProblem } from "./menuRequest";
import { localizedName, safeHttpsUrl, safeTableCode, setMenuDocumentMetadata, type MenuLocale } from "./menuUtils";
import { Picker, Sheet } from "./Picker";
import { RequestSheet, type CheckFailure } from "./RequestSheet";
import { ProductThumbnail } from "../../src/components/ProductThumbnail";
import { searchKey } from "../../src/utils/searchKey";
import { menuTheme } from "../../src/utils/menuTheme";

const table = safeTableCode(new URLSearchParams(location.search).get("table"));
const merchantServiceKey = "service." + slug + "." + (table ?? "");
// Keep the original key for visits without a table. Never copy it into a table request.
const basketKey = "request." + slug + (table ? "." + table : "");
const preference = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const remember = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* Keep the choice in this page. */ }
};

type ViewMode = "grid" | "list";

type IndexedProduct = {
  item: Product;
  imageUrl?: string;
  thumbnailUrl?: string;
};

type IndexedCategory = {
  group: Menu["categories"][number];
  products: IndexedProduct[];
  hasAnyImage: boolean;
};

const EMPTY_QTY = new Map<string, number>();
// Keyed on immutable catalog object references so refresh() automatically invalidates entries.
const categorySearchCache = new WeakMap<Menu["categories"][number], string>();
const productSearchCache = new WeakMap<Product, string>();

function joinSearchFields(values: Array<string | undefined>): string {
  let out = "";
  for (const value of values) {
    if (!value) continue;
    const key = searchKey(value);
    if (!key) continue;
    out = out ? `${out}\0${key}` : key;
  }
  return out;
}

function categorySearchText(group: Menu["categories"][number]): string {
  let text = categorySearchCache.get(group);
  if (text === undefined) {
    text = joinSearchFields([group.name, group.nameAr]);
    categorySearchCache.set(group, text);
  }
  return text;
}

function productSearchText(item: Product): string {
  let text = productSearchCache.get(item);
  if (text === undefined) {
    text = joinSearchFields([item.name, item.nameAr, item.description, item.descriptionAr]);
    productSearchCache.set(item, text);
  }
  return text;
}

function indexCatalog(categories: Menu["categories"]): {
  indexed: IndexedCategory[];
  productToCategory: Map<string, string>;
} {
  const productToCategory = new Map<string, string>();
  const indexed = categories.map(group => {
    let hasAnyImage = false;
    const products = group.products.map(item => {
      productToCategory.set(item.key, group.key);
      const imageUrl = safeHttpsUrl(item.imageUrl);
      if (imageUrl) hasAnyImage = true;
      return {
        item,
        imageUrl,
        thumbnailUrl: imageUrl ? safeHttpsUrl(item.thumbnailUrl) : undefined,
      };
    });
    return { group, products, hasAnyImage };
  });
  return { indexed, productToCategory };
}

function initialService(menu: Menu, serviceKey: string) {
  try {
    const saved = sessionStorage.getItem(serviceKey);
    const choice = menu.serviceModes.find(mode => mode === saved);
    if (choice) return choice;
  } catch { /* Use the table or shop default. */ }
  return table && menu.serviceModes.includes("dine_in") ? "dine_in" : menu.serviceModes[0];
}

function savedRequest(requestKey: string): Line[] {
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
  const safe = safeHttpsUrl(url);
  if (!safe || failed === safe) return <span className="monogram" dir="auto">{initials}</span>;
  return <img src={safe} width={58} height={58} decoding="async" loading="eager"
    referrerPolicy="no-referrer" alt="" onError={() => setFailed(safe)} />;
}

function ServiceIcon({ mode }: { mode: Service }) {
  if (mode === "delivery") return <Bike aria-hidden />;
  if (mode === "dine_in") return <UtensilsCrossed aria-hidden />;
  return <ShoppingBag aria-hidden />;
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
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    if (menu) setMenuDocumentMetadata({
      title: localizedName(menu.store, locale),
      description: (ar ? menu.menuNoteAr || menu.menuNote : menu.menuNote || menu.menuNoteAr) || (ar ? "قائمة المتجر" : "Store menu"),
      slug, themeColor: dark ? "#100f1b" : menu.store.theme.primary,
    });
  }, [ar, dark, locale, menu]);

  const actions = <div className="preferences">
    <button type="button" className="pref-btn lang-btn" onClick={() => {
      const next = ar ? "en" : "ar";
      choose(next);
      remember("menu-locale", next);
    }} lang={ar ? "en" : "ar"}>
      <Globe aria-hidden />
      <span>{ar ? "English" : "العربية"}</span>
    </button>
    <button type="button" className="pref-btn icon-btn" aria-label={ar ? "الوضع الداكن" : "Dark mode"} aria-pressed={dark} onClick={() => {
      setDark(!dark);
      remember("menu-theme", dark ? "light" : "dark");
    }}>{dark ? <Sun aria-hidden /> : <Moon aria-hidden />}</button>
  </div>;

  if (!menu) return <main className="notice-shell">
    <div className="notice-bar">{actions}</div>
    {!slug || problem ? <section className="notice-card">
      <span className={problem === "offline" ? "notice-icon warn" : "notice-icon muted"}>
        {problem === "offline" ? <WifiOff aria-hidden /> : <Store aria-hidden />}
      </span>
      <h1>{problem === "offline" ? ar ? "تعذّر تحميل القائمة" : "Couldn’t load menu" : ar ? "القائمة غير متاحة" : "Menu unavailable"}</h1>
      {slug ? <>
        <p>{problem === "offline"
          ? ar ? "تحقّق من الاتصال بالإنترنت ثم أعد المحاولة." : "Check your internet connection and try again."
          : ar ? "تحقّق من الرابط أو تواصل مع المتجر مباشرة." : "Check the link or contact the store directly."}</p>
        <button type="button" className="brand-btn" onClick={() => { setProblem(undefined); retry(value => value + 1); }}>
          <RefreshCw aria-hidden />
          <span>{ar ? "إعادة المحاولة" : "Try again"}</span>
        </button>
      </> : <p>{ar ? "افتح رابط قائمة المتجر أو امسح رمزها بالكاميرا." : "Open the shop’s menu link or scan its QR code."}</p>}
    </section> : <section className="loading-shell" role="status" aria-live="polite">
      <p className="loading-label">{ar ? "تحميل القائمة…" : "Loading menu…"}</p>
      <div className="skeleton-mast" aria-hidden="true" />
      <div className="skeleton-grid" aria-hidden="true">
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
        <div className="skeleton-card" />
      </div>
    </section>}
  </main>;
  return <Storefront menu={menu} setMenu={setMenu} locale={locale} dark={dark} actions={actions} />;
}

function CategoryPickerSheet({ ar, locale, categories, activeKey, onSelect, close }: {
  ar: boolean; locale: MenuLocale; categories: IndexedCategory[]; activeKey?: string;
  onSelect: (key: string) => void; close: () => void;
}) {
  const [filter, setFilter] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const visible = useMemo(() => {
    const q = filter ? searchKey(filter) : "";
    if (!q) return categories;
    return categories.filter(entry => categorySearchText(entry.group).includes(q));
  }, [categories, filter]);

  return <Sheet ar={ar} wide title={ar ? "كل الأقسام" : "All categories"} close={close}>
    <div className="picker-search">
      <label className="search-field">
        <Search aria-hidden />
        <input ref={inputRef} type="search" dir={filter ? "auto" : undefined} value={filter}
          onChange={event => setFilter(event.target.value)}
          aria-label={ar ? "البحث في الأقسام" : "Filter categories"}
          placeholder={ar ? "ابحث عن قسم" : "Find a category"} />
      </label>
      {filter && <button type="button" className="icon-btn quiet" aria-label={ar ? "مسح البحث" : "Clear search"}
        onClick={() => { setFilter(""); inputRef.current?.focus(); }}>
        <X aria-hidden />
      </button>}
    </div>
    <p className="picker-count" role="status">
      {ar ? `${visible.length} قسم` : `${visible.length} ${visible.length === 1 ? "category" : "categories"}`}
    </p>
    {visible.length === 0 ? <div className="empty-card">
      <Search aria-hidden />
      <p>{ar ? "لا يوجد قسم مطابق" : "No matching categories"}</p>
    </div> : <div className="category-grid">
      {visible.map(({ group, products }) => <button key={group.key} type="button"
        className={activeKey === group.key ? "category-option active" : "category-option"}
        aria-current={activeKey === group.key ? "true" : undefined}
        onClick={() => onSelect(group.key)}>
        <span className="category-option-name" dir="auto">{localizedName(group, locale)}</span>
        <bdi dir="ltr" className="count-pill">{products.length}</bdi>
      </button>)}
    </div>}
  </Sheet>;
}

const ProductTile = memo(function ProductTile({ entry, locale, ar, money, isOpen, qty, showPlaceholder, onSelect }: {
  entry: IndexedProduct; locale: MenuLocale; ar: boolean; money: (cents: number) => string;
  isOpen: boolean; qty: number; showPlaceholder: boolean; onSelect: (item: Product) => void;
}) {
  const { item, imageUrl, thumbnailUrl } = entry;
  const qtyId = useId();
  const description = ar ? item.descriptionAr || item.description : item.description || item.descriptionAr;
  const unit = unitLabel(item, locale);
  const hasOptions = item.modifierGroups.length > 0;
  return <button className="item" type="button" disabled={!isOpen}
    aria-describedby={qty > 0 ? qtyId : undefined}
    onClick={() => onSelect(item)}>
    {imageUrl
      ? <span className="item-media">
        <ProductThumbnail key={imageUrl} src={imageUrl} thumbnailUrl={thumbnailUrl} size={96} />
      </span>
      : showPlaceholder && <span className="item-media missing" aria-hidden="true"><Package aria-hidden /></span>}
    <span className="item-text">
      <strong className="item-name"><bdi>{localizedName(item, locale)}</bdi></strong>
      {description && <span className="description" dir="auto">{description}</span>}
      <span className="item-footer">
        <bdi dir="ltr" className="money price">{money(cents(item.price))}{unit && <span className="price-unit"> / {unit}</span>}</bdi>
        {isOpen && <svg className={hasOptions ? "cue opts" : "cue"} aria-hidden="true"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          {/* Keep the Lucide sliders and plus strokes in one path per tile. */}
          <path d={hasOptions
            ? "M21 4H14 M10 4H3 M21 12H12 M8 12H3 M21 20H16 M12 20H3 M14 2V6 M8 10V14 M16 18V22"
            : "M5 12H19 M12 5V19"} />
        </svg>}
      </span>
    </span>
    {qty > 0 && <>
      <span className="added-badge" aria-hidden="true">{qty}</span>
      <span className="sr-only" id={qtyId}>{ar ? `في الطلب: ${qty}` : `In request: ${qty}`}</span>
    </>}
  </button>;
});

const CategorySection = memo(function CategorySection({ entry, locale, ar, money, isOpen, viewMode, qtyByProduct, onSelect }: {
  entry: IndexedCategory; locale: MenuLocale; ar: boolean; money: (cents: number) => string;
  isOpen: boolean; viewMode: ViewMode; qtyByProduct: Map<string, number>; onSelect: (item: Product) => void;
}) {
  const { group, products, hasAnyImage } = entry;
  return <section className="category" id={"group-" + group.key}>
    <div className="category-head">
      <h2 id={"group-heading-" + group.key} tabIndex={-1} dir="auto">{localizedName(group, locale)}</h2>
      <bdi dir="ltr" className="count-pill">{products.length}</bdi>
    </div>
    <div className={viewMode === "list" ? "items list" : "items grid"}>
      {products.map(productEntry => <ProductTile
        key={productEntry.item.key}
        entry={productEntry}
        locale={locale}
        ar={ar}
        money={money}
        isOpen={isOpen}
        qty={qtyByProduct.get(productEntry.item.key) ?? 0}
        showPlaceholder={hasAnyImage}
        onSelect={onSelect}
      />)}
    </div>
  </section>;
});

function Storefront({ menu, setMenu, locale, dark, actions }: {
  menu: Menu; setMenu: (value: Menu) => void; locale: MenuLocale; dark: boolean; actions: React.ReactNode;
}) {
  const language = useMemo(() => words(locale, menu.store.currency), [locale, menu.store.currency]);
  const { ar, money } = language;
  const serviceKey = menu.simulation ? "preview." + merchantServiceKey : merchantServiceKey;
  const [mode, chooseMode] = useState<Service>(() => initialService(menu, serviceKey));
  const requestKey = menu.simulation ? "preview." + basketKey : basketKey;
  const [lines, update] = useState(() => savedRequest(requestKey));
  const [picker, select] = useState<Product>();
  const [review, show] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | undefined>(() => menu.categories[0]?.key);
  const [checkFailure, setCheckFailure] = useState<CheckFailure>();
  const [term, search] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>(() => preference("menu-view") === "list" ? "list" : "grid");
  const top = useRef<HTMLDivElement>(null);
  const categoryBar = useRef<HTMLDivElement>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const selectedMode = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const showTable = mode === "dine_in" && !!table;
  const title = localizedName(menu.store, locale);
  const note = ar ? menu.menuNoteAr || menu.menuNote : menu.menuNote || menu.menuNoteAr;
  const orderNote = ar ? menu.orderingNoteAr || menu.orderingNote : menu.orderingNote || menu.orderingNoteAr;
  const isOpen = menu.simulation || menu.availability.isOpen;
  const amount = total(lines);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);

  const { indexed: indexedCategories, productToCategory } = useMemo(
    () => indexCatalog(menu.categories),
    [menu.categories],
  );

  const qtyByCategory = useMemo(() => {
    const byCategory = new Map<string, Map<string, number>>();
    for (const line of lines) {
      const categoryKey = productToCategory.get(line.product.key);
      if (!categoryKey) continue;
      let categoryMap = byCategory.get(categoryKey);
      if (!categoryMap) {
        categoryMap = new Map<string, number>();
        byCategory.set(categoryKey, categoryMap);
      }
      categoryMap.set(line.product.key, (categoryMap.get(line.product.key) ?? 0) + line.quantity);
    }
    return byCategory;
  }, [lines, productToCategory]);

  const filtered = useMemo(() => {
    const text = term ? searchKey(term) : "";
    if (!text) return indexedCategories;
    const matches: IndexedCategory[] = [];
    for (const entry of indexedCategories) {
      if (categorySearchText(entry.group).includes(text)) {
        matches.push(entry);
        continue;
      }
      const products = entry.products.filter(product => productSearchText(product.item).includes(text));
      if (products.length) {
        matches.push({
          ...entry,
          products,
          hasAnyImage: products.some(product => !!product.imageUrl),
        });
      }
    }
    return matches;
  }, [indexedCategories, term]);

  useEffect(() => {
    const root = top.current!;
    const bar = categoryBar.current;
    const strip = bar?.querySelector("nav");
    const sections = Array.from(root.querySelectorAll<HTMLElement>(".category"));
    const last = sections[sections.length - 1];
    if (!last) return;

    let index = 0;
    let edge = 0;
    const syncCategory = () => {
      if (!bar) return;
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
        index = sections.length - 1;
      } else {
        while (index > 0 && sections[index].getBoundingClientRect().top > edge + 1) index--;
        while (index + 1 < sections.length && sections[index + 1].getBoundingClientRect().top <= edge + 1) index++;
      }
      if (filtered[index]) setActiveCategory(filtered[index].group.key);
    };
    const measure = () => {
      // Anchor navigation and scroll tracking share the sticky bar's actual height.
      edge = (bar?.offsetHeight ?? 0) + 8;
      document.documentElement.style.setProperty("--category-offset", edge + "px");
      // Compare against the whole bar so the picker never causes its own overflow.
      setHasOverflow(!!strip && !!bar && strip.scrollWidth > bar.clientWidth);
      setShowTop(last.getBoundingClientRect().bottom - root.getBoundingClientRect().top > window.innerHeight);
      syncCategory();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (bar) observer.observe(bar);
    if (strip) observer.observe(strip.firstElementChild!);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", syncCategory, { passive: true });
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--category-offset");
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", syncCategory);
    };
  }, [filtered, locale, viewMode]);

  useEffect(() => {
    const strip = categoryBar.current?.querySelector("nav");
    const current = strip?.querySelector('[aria-current]');
    if (!strip || !current || !hasOverflow) return;
    const bounds = strip.getBoundingClientRect();
    const pill = current.getBoundingClientRect();
    if (pill.left < bounds.left || pill.right > bounds.right) {
      strip.scrollLeft += (pill.left + pill.right - bounds.left - bounds.right) / 2;
    }
  }, [activeCategory, hasOverflow, locale]);

  useEffect(() => {
    try {
      if (menu.simulation) {
        // Retire the previous orderable basket for this table, including on a stale-tab recheck.
        sessionStorage.removeItem(basketKey);
        sessionStorage.removeItem(merchantServiceKey);
      }
      if (lines.length) {
        sessionStorage.setItem(requestKey, JSON.stringify(lines));
        sessionStorage.setItem(serviceKey, mode);
      } else {
        sessionStorage.removeItem(requestKey);
        sessionStorage.removeItem(serviceKey);
      }
    } catch { /* Retain the live in-memory request. */ }
  }, [lines, mode, requestKey, serviceKey, menu.simulation]);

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

  const jumpToCategory = (key: string) => {
    setActiveCategory(key);
    setCategoriesOpen(false);
    requestAnimationFrame(() => {
      const heading = document.getElementById("group-heading-" + key);
      const section = document.getElementById("group-" + key);
      section?.scrollIntoView({ behavior: "auto", block: "start" });
      heading?.focus({ preventScroll: true });
    });
  };

  const basketFull = lines.length >= lineLimit;
  const handleSelectProduct = useCallback((item: Product) => {
    if (basketFull) { show(true); return; }
    select(item);
  }, [basketFull]);

  const statusTone = menu.simulation ? "is-closed" : checkFailure ? "is-unconfirmed" : isOpen ? "is-open" : "is-closed";

  return <div className="storefront" style={menuTheme(menu.store.theme, dark)} ref={top}>
    <header className="mast">
      <div className="wrap">
        <div className="tools">
          <span className={`open status-badge ${statusTone}`}>
            {menu.simulation ? <Store aria-hidden /> : checkFailure ? <WifiOff aria-hidden /> : isOpen ? <CheckCircle2 aria-hidden /> : <Clock aria-hidden />}
            <span>{menu.simulation ? ar ? "للتجربة فقط" : "Preview only" : checkFailure ? ar ? "التوفر غير مؤكّد" : "Availability unconfirmed"
              : isOpen ? ar ? "نستقبل الطلبات" : "Open for requests" : ar ? "مغلق الآن" : "Closed now"}</span>
          </span>
          {actions}
        </div>
        <div className="identity">
          <Logo url={menu.store.logoUrl} initials={title.trim().slice(0, 2)} />
          <div className="identity-text">
            <h1 dir="auto">{title}</h1>
            {note && <p className="store-note" dir="auto">{note}</p>}
            {menu.store.address && <p className="address" dir="auto"><MapPin aria-hidden /><span>{menu.store.address}</span></p>}
          </div>
        </div>
      </div>
    </header>
    <main className="wrap main-content">
      <div className="setup">
        <div className="mode-block">
          {menu.serviceModes.length === 1 ? <p className="single-mode">
            <ServiceIcon mode={mode} /> {serviceLabel(mode, locale)}
          </p> : <div role="group" aria-label={ar ? "طريقة الاستلام" : "Service method"} className="modes">
            {menu.serviceModes.map(option => <button key={option} type="button" aria-pressed={mode === option}
              ref={mode === option ? selectedMode : undefined}
              aria-describedby={option === "dine_in" && showTable ? "menu-table" : undefined}
              onClick={() => chooseMode(option)}>
              <ServiceIcon mode={option} />
              <span>{serviceLabel(option, locale)}</span>
            </button>)}
          </div>}
          {showTable && <p className="mode-line table-pill" id="menu-table">
            {ar ? "طاولة " : "Table "}<bdi dir="ltr" className="num">{table}</bdi>
          </p>}
        </div>
        <div className="toolbar">
          <div className="search">
            <label>
              <Search aria-hidden />
              <input ref={searchInput} type="search" dir={term ? "auto" : undefined} value={term}
                onChange={event => search(event.target.value)}
                aria-label={ar ? "البحث في القائمة" : "Search the menu"}
                placeholder={ar ? "ابحث عن صنف" : "Find an item"} />
            </label>
            {term && <button type="button" className="icon-btn quiet" aria-label={ar ? "مسح البحث" : "Clear search"}
              onClick={() => {
                search("");
                searchInput.current?.focus();
              }}><X aria-hidden /></button>}
          </div>
          <div className="view-toggle" role="group" aria-label={ar ? "طريقة العرض" : "View layout"}>
            <button type="button" className="icon-btn" aria-pressed={viewMode === "grid"}
              aria-label={ar ? "عرض شبكي" : "Grid view"}
              onClick={() => { setViewMode("grid"); remember("menu-view", "grid"); }}>
              <LayoutGrid aria-hidden />
            </button>
            <button type="button" className="icon-btn" aria-pressed={viewMode === "list"}
              aria-label={ar ? "عرض قائمة" : "List view"}
              onClick={() => { setViewMode("list"); remember("menu-view", "list"); }}>
              <List aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {orderNote && <p className="callout info instruction" dir="auto">{orderNote}</p>}

      {filtered.length > 1 && <div className="category-bar" ref={categoryBar}>
        {hasOverflow && <button type="button" className="all-cats-btn icon-btn" aria-label={ar ? "كل الأقسام" : "All categories"}
          onClick={() => setCategoriesOpen(true)}>
          <ListFilter aria-hidden />
        </button>}
        <nav aria-label={ar ? "أقسام القائمة" : "Categories"}>
          <div className="category-links">{filtered.map(({ group }) => {
            const isCurrent = activeCategory === group.key;
            return <a key={group.key} href={"#group-" + group.key}
              className={isCurrent ? "cat-pill active" : "cat-pill"}
              aria-current={isCurrent ? "location" : undefined}
              onClick={() => setActiveCategory(group.key)}>
              <bdi>{localizedName(group, locale)}</bdi>
            </a>;
          })}</div>
        </nav>
      </div>}

      {!filtered.length && <div className="empty-card">
        <Search aria-hidden />
        <p role="status">{term ? ar ? "لم نجد صنفًا مطابقًا" : "No matching items"
          : ar ? "لا توجد أصناف متاحة حاليًا" : "There are no available items right now"}</p>
        {term && <button type="button" className="soft-btn" onClick={() => {
          search("");
          searchInput.current?.focus();
        }}>{ar ? "عرض كل الأصناف" : "Show all items"}</button>}
      </div>}

      {filtered.map(entry => <CategorySection
        key={entry.group.key}
        entry={entry}
        locale={locale}
        ar={ar}
        money={money}
        isOpen={isOpen}
        viewMode={viewMode}
        qtyByProduct={qtyByCategory.get(entry.group.key) ?? EMPTY_QTY}
        onSelect={handleSelectProduct}
      />)}

      {filtered.length > 0 && showTop && <div className="back-top-wrap">
        <button type="button" className="soft-btn back-top" onClick={() => {
          top.current?.scrollIntoView();
          (selectedMode.current ?? searchInput.current)?.focus({ preventScroll: true });
        }}>
          <PanelTop aria-hidden />
          <span>{ar ? "بداية القائمة" : "Back to top"}</span>
        </button>
      </div>}
    </main>

    {lines.length > 0 && <button type="button" className="basket-bar pay-btn" onClick={() => show(true)}>
      <span className="basket-label">
        <ShoppingBag aria-hidden />
        <span>{menu.simulation ? ar ? "معاينة السلة" : "Preview basket" : ar ? "مراجعة الطلب" : "Review request"} ({count})</span>
      </span>
      <bdi dir="ltr" className="money basket-total">{money(amount)}</bdi>
    </button>}

    {categoriesOpen && <CategoryPickerSheet ar={ar} locale={locale} categories={filtered}
      activeKey={activeCategory} onSelect={jumpToCategory} close={() => setCategoriesOpen(false)} />}
    {picker && <Picker practiceNotice={menu.simulation ? note : undefined} product={picker} subtotal={amount} language={language} close={() => select(undefined)}
      add={line => { update(previous => [...previous, line]); select(undefined); }} />}
    {review && <RequestSheet language={language} menu={menu} mode={mode} table={table} lines={lines} update={update}
      checkFailure={checkFailure} onCheckFailure={setCheckFailure} refresh={refresh} close={() => show(false)} />}
  </div>;
}
