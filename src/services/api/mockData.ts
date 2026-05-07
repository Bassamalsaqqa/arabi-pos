// Centralized mock data for the demo store. NEVER imported by UI directly —
// always go through src/services/api/*.
// When wiring the Laravel REST API, delete this file and replace
// the api modules' bodies with `fetch` calls.

import type {
  CashSession,
  Category,
  Customer,
  CustomerDebt,
  Expense,
  ModifierGroup,
  Order,
  Product,
  Store,
  Supplier,
  SupplierBill,
  Tenant,
  User,
  StoreSettings,
} from "@/types";
import {
  coffee, juice, sandwich, pizza, cake, soda, croissant, salad,
} from "@/assets/products";

export const STORE_ID = "store_1";
export const currencies = ["ILS", "JOD", "USD", "EUR", "EGP", "SAR", "AED", "KWD", "QAR"];
export const categoryColors = ["168 76% 36%", "38 92% 50%", "212 90% 50%", "286 70% 50%", "358 75% 52%", "152 64% 38%"];

const storeSettings: StoreSettings = {
  profile: {
    storeName: "كافيه رام الله",
    businessType: "مقهى",
    phone: "0599000000",
    taxNumber: "",
    address: "رام الله، فلسطين",
  },
  appearance: {
    primary: "168 76% 36%",
    primaryGlow: "168 76% 46%",
    primarySoft: "168 70% 94%",
    accent: "38 92% 50%",
    accentForeground: "30 50% 14%",
    accentSoft: "38 95% 94%",
    sidebarBackground: "222 36% 12%",
    sidebarForeground: "220 16% 88%",
    sidebarMutedForeground: "220 12% 68%",
    sidebarActiveBackground: "222 30% 18%",
    sidebarActiveForeground: "0 0% 100%",
  },
  sidebar: {
    displayName: "POS",
    tagline: "POS",
    logoInitials: "POS",
    logoPlaceholder: "POS",
    logoUrl: "",
  },
  currency: {
    code: "ILS",
    available: [...currencies],
  },
  localization: {
    defaultLocale: "ar",
    availableLocales: ["ar", "en"],
  },
  payments: {
    cashEnabled: true,
    cardEnabled: true,
    debtEnabled: true,
  },
  receipt: {
    enabled: true,
    includeLogo: true,
    includeTaxNumber: true,
    footerNote: "شكراً لزيارتكم",
    placeholder: "خانة إعداد المستندات المطبوعة ستنسنكم قريباً.",
  },
  roles: {
    enabled: false,
    placeholder: "سيتم توسيع إدارة الصلاحيات بعد اتصال مصدر إدارة المستخدمين.",
  },
  presets: {
    enabled: true,
    businessTypes: ["مقهى", "مطعم", "سندويتشات", "بقالة", "محل بيع استهلاكيات"],
    categories: ["مشروبات ساخنة", "مشروبات باردة", "سندويتشات", "حلويات"],
  },
  operations: {
    operatingMode: "hybrid",
    inventoryMode: "both",
    inputMode: "hybrid",
    permissionMode: "cashier_self_service",
  },
};

export const store: Store = {
  id: STORE_ID,
  name: storeSettings.profile.storeName,
  currency: storeSettings.currency.code,
  logoUrl: "",
  sidebar: storeSettings.sidebar,
  theme: {
    primary: storeSettings.appearance.primary,
    primaryGlow: storeSettings.appearance.primaryGlow,
    primarySoft: storeSettings.appearance.primarySoft,
    accent: storeSettings.appearance.accent,
    accentForeground: storeSettings.appearance.accentForeground,
    accentSoft: storeSettings.appearance.accentSoft,
    sidebarBackground: storeSettings.appearance.sidebarBackground,
    sidebarForeground: storeSettings.appearance.sidebarForeground,
    sidebarMutedForeground: storeSettings.appearance.sidebarMutedForeground,
    sidebarActiveBackground: storeSettings.appearance.sidebarActiveBackground,
    sidebarActiveForeground: storeSettings.appearance.sidebarActiveForeground,
  },
  phone: storeSettings.profile.phone,
  address: storeSettings.profile.address,
  taxNumber: storeSettings.profile.taxNumber,
  businessType: storeSettings.profile.businessType,
  settings: storeSettings,
};

export const users: User[] = [
  { id: "u_1", storeId: STORE_ID, name: "صاحب المحل", username: "owner", role: "owner", active: true, createdAt: new Date().toISOString() },
  { id: "u_2", storeId: STORE_ID, name: "كاشير 1", username: "cashier1", role: "cashier", active: true, createdAt: new Date().toISOString() },
];

export const categories: Category[] = [
  { id: "c_1", storeId: STORE_ID, name: "مشروبات ساخنة", color: "20 80% 45%", sortOrder: 1, active: true },
  { id: "c_2", storeId: STORE_ID, name: "مشروبات باردة", color: "212 90% 50%", sortOrder: 2, active: true },
  { id: "c_3", storeId: STORE_ID, name: "ساندويتشات", color: "38 92% 50%", sortOrder: 3, active: true },
  { id: "c_4", storeId: STORE_ID, name: "حلويات", color: "286 70% 50%", sortOrder: 4, active: true },
];

export const modifierGroups: ModifierGroup[] = [
  {
    id: "mg_1", storeId: STORE_ID, name: "الحجم",
    selectionType: "single", required: true, minSelect: 1, maxSelect: 1,
    options: [
      { id: "mo_1", groupId: "mg_1", name: "صغير", priceDelta: 0 },
      { id: "mo_2", groupId: "mg_1", name: "وسط", priceDelta: 3 },
      { id: "mo_3", groupId: "mg_1", name: "كبير", priceDelta: 6 },
    ],
  },
  {
    id: "mg_2", storeId: STORE_ID, name: "إضافات",
    selectionType: "multiple", required: false, minSelect: 0, maxSelect: 5,
    options: [
      { id: "mo_4", groupId: "mg_2", name: "حليب إضافي", priceDelta: 2 },
      { id: "mo_5", groupId: "mg_2", name: "شوت إسبريسو", priceDelta: 4 },
      { id: "mo_6", groupId: "mg_2", name: "سيرب فانيلا", priceDelta: 3 },
    ],
  },
];

interface SeedProduct {
  name: string;
  price: number;
  cost: number;
  cat: string;
  img: string;
  mods: string[];
  sku: string;
  barcode: string;
  trackStock: boolean;
  stockQty: number;
  lowStockThreshold: number;
  unit: "piece" | "box" | "kg" | "liter";
  productType: "retail_item" | "prepared_item" | "service";
}
const seed: SeedProduct[] = [
  { name: "قهوة سادة", price: 8, cost: 3, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"], sku: "BEV-001", barcode: "6291041500011", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "كابتشينو", price: 12, cost: 4, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"], sku: "BEV-002", barcode: "6291041500028", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "لاتيه", price: 14, cost: 5, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"], sku: "BEV-003", barcode: "6291041500035", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "نسكافيه", price: 10, cost: 3, cat: "c_1", img: coffee, mods: ["mg_1"], sku: "BEV-004", barcode: "6291041500042", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "عصير برتقال طازج", price: 12, cost: 4, cat: "c_2", img: juice, mods: ["mg_1"], sku: "BEV-010", barcode: "6291041500059", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "عصير ليمون نعنع", price: 10, cost: 3, cat: "c_2", img: juice, mods: ["mg_1"], sku: "BEV-011", barcode: "6291041500066", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "مياه معدنية", price: 4, cost: 1, cat: "c_2", img: soda, mods: [], sku: "RTL-100", barcode: "6281007021015", trackStock: true, stockQty: 48, lowStockThreshold: 12, unit: "piece", productType: "retail_item" },
  { name: "مشروب غازي", price: 6, cost: 2, cat: "c_2", img: soda, mods: [], sku: "RTL-101", barcode: "5449000000996", trackStock: true, stockQty: 6, lowStockThreshold: 8, unit: "piece", productType: "retail_item" },
  { name: "ساندويتش جبنة", price: 18, cost: 7, cat: "c_3", img: sandwich, mods: [], sku: "FOOD-001", barcode: "6291041500110", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "ساندويتش دجاج", price: 28, cost: 12, cat: "c_3", img: sandwich, mods: [], sku: "FOOD-002", barcode: "6291041500127", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "ساندويتش تونة", price: 22, cost: 9, cat: "c_3", img: sandwich, mods: [], sku: "FOOD-003", barcode: "6291041500134", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "بيتزا مارغريتا", price: 35, cost: 14, cat: "c_3", img: pizza, mods: [], sku: "FOOD-010", barcode: "6291041500141", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "سلطة خضراء", price: 20, cost: 6, cat: "c_3", img: salad, mods: [], sku: "FOOD-020", barcode: "6291041500158", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "كرواسون سادة", price: 8, cost: 3, cat: "c_4", img: croissant, mods: [], sku: "BAK-001", barcode: "6291041500165", trackStock: true, stockQty: 14, lowStockThreshold: 6, unit: "piece", productType: "retail_item" },
  { name: "كرواسون شوكولاتة", price: 10, cost: 4, cat: "c_4", img: croissant, mods: [], sku: "BAK-002", barcode: "6291041500172", trackStock: true, stockQty: 0, lowStockThreshold: 6, unit: "piece", productType: "retail_item" },
  { name: "كيكة شوكولاتة", price: 15, cost: 5, cat: "c_4", img: cake, mods: [], sku: "BAK-010", barcode: "6291041500189", trackStock: true, stockQty: 3, lowStockThreshold: 4, unit: "piece", productType: "retail_item" },
];

export const products: Product[] = seed.map((s, i) => ({
  id: `p_${i + 1}`,
  storeId: STORE_ID,
  categoryId: s.cat,
  name: s.name,
  price: s.price,
  cost: s.cost,
  active: true,
  modifierGroupIds: s.mods,
  imageUrl: s.img,
  sku: s.sku,
  barcode: s.barcode,
  trackStock: s.trackStock,
  stockQty: s.stockQty,
  lowStockThreshold: s.lowStockThreshold,
  unit: s.unit,
  productType: s.productType,
}));

export const stockMovements: import("@/types").StockMovement[] = [];

export const customers: Customer[] = [
  { id: "cu_1", storeId: STORE_ID, name: "أحمد سعيد", phone: "0599111222", totalDebt: 120 },
  { id: "cu_2", storeId: STORE_ID, name: "سامي عيسى", phone: "0598222333", totalDebt: 45 },
  { id: "cu_3", storeId: STORE_ID, name: "ليلى عبد", phone: "0597333444", totalDebt: 0 },
];

export const customerDebts: CustomerDebt[] = [
  { id: "d_1", storeId: STORE_ID, customerId: "cu_1", customerName: "أحمد سعيد", type: "charge", amount: 80, createdAt: new Date(Date.now() - 86400000 * 3).toISOString(), note: "طلب آجل" },
  { id: "d_2", storeId: STORE_ID, customerId: "cu_1", customerName: "أحمد سعيد", type: "charge", amount: 40, createdAt: new Date(Date.now() - 86400000).toISOString() },
  { id: "d_3", storeId: STORE_ID, customerId: "cu_2", customerName: "سامي عيسى", type: "charge", amount: 70, createdAt: new Date(Date.now() - 86400000 * 5).toISOString() },
  { id: "d_4", storeId: STORE_ID, customerId: "cu_2", customerName: "سامي عيسى", type: "payment", amount: 25, createdAt: new Date(Date.now() - 86400000 * 2).toISOString() },
];

export const suppliers: Supplier[] = [
  { id: "sp_1", storeId: STORE_ID, name: "مورد رام الله للمواد الغذائية", phone: "022950000" },
  { id: "sp_2", storeId: STORE_ID, name: "محمصة القدس", phone: "022980000" },
];

export const supplierBills: SupplierBill[] = [
  {
    id: "sb_1", storeId: STORE_ID, supplierId: "sp_1", supplierName: "مورد رام الله للمواد الغذائية",
    invoiceNumber: "INV-1001", totalAmount: 1200, paidAmount: 400, remainingAmount: 800,
    dueDate: new Date(Date.now() + 86400000 * 6).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    status: "partial",
    payments: [{ id: "sbp_1", billId: "sb_1", amount: 400, paidAt: new Date(Date.now() - 86400000 * 2).toISOString(), method: "cash" }],
  },
  {
    id: "sb_2", storeId: STORE_ID, supplierId: "sp_2", supplierName: "محمصة القدس",
    invoiceNumber: "INV-1002", totalAmount: 600, paidAmount: 0, remainingAmount: 600,
    dueDate: new Date(Date.now() + 86400000 * 2).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
    status: "unpaid",
    payments: [],
  },
];

export const cashSessions: CashSession[] = [
  {
    id: "cs_old_1", storeId: STORE_ID, openedByUserId: "u_2",
    openedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    closedAt: new Date(Date.now() - 86400000 * 2 + 8 * 3600 * 1000).toISOString(),
    openingFloat: 200, closingAmount: 1450, expectedCash: 1480, difference: -30, status: "closed",
  },
];

export const expenses: Expense[] = [
  { id: "e_1", storeId: STORE_ID, category: "مواصلات", amount: 50, paymentMethod: "other", createdAt: new Date().toISOString(), createdByUserId: "u_2" },
  { id: "e_2", storeId: STORE_ID, category: "صيانة", amount: 120, paymentMethod: "other", createdAt: new Date(Date.now() - 86400000).toISOString(), createdByUserId: "u_1" },
];

function mkOrder(i: number, totals: { method: "cash" | "card" | "debt"; items: Array<{ pid: string; qty: number }> }): Order {
  const lineItems = totals.items.map((it, idx) => {
    const p = products.find((x) => x.id === it.pid)!;
    return {
      id: `oi_${i}_${idx}`,
      productId: p.id, name: p.name, unitPrice: p.price, quantity: it.qty,
      modifiers: [], lineTotal: p.price * it.qty,
    };
  });
  const subtotal = lineItems.reduce((s, x) => s + x.lineTotal, 0);
  return {
    id: `o_${i}`, storeId: STORE_ID, receiptNumber: `R-${String(i).padStart(6, "0")}`, cashierId: "u_2",
    items: lineItems, subtotal, discount: 0, total: subtotal,
    payments: [{ id: `pay_${i}`, method: totals.method, amount: subtotal }],
    status: "completed",
    createdAt: new Date(Date.now() - i * 1000 * 60 * 17).toISOString(),
  };
}

export const orders: Order[] = [
  mkOrder(1, { method: "cash", items: [{ pid: "p_1", qty: 2 }, { pid: "p_3", qty: 1 }] }),
  mkOrder(2, { method: "card", items: [{ pid: "p_2", qty: 1 }, { pid: "p_5", qty: 2 }] }),
  mkOrder(3, { method: "cash", items: [{ pid: "p_4", qty: 3 }] }),
  mkOrder(4, { method: "debt", items: [{ pid: "p_9", qty: 1 }, { pid: "p_1", qty: 1 }] }),
  mkOrder(5, { method: "cash", items: [{ pid: "p_12", qty: 2 }] }),
];

// ===== SaaS Admin (super-admin) mock data =====

export const tenants: Tenant[] = [
  { id: "t_1", name: "كافيه رام الله", ownerName: "محمد أبو سعدة", ownerEmail: "owner@ramallah-cafe.ps", city: "رام الله", plan: "pro", status: "active", createdAt: new Date(Date.now() - 86400000 * 90).toISOString(), monthlyRevenue: 99, storesCount: 1, usersCount: 4 },
  { id: "t_2", name: "مطعم البيرة", ownerName: "ياسر خليل", ownerEmail: "info@bireh-resto.ps", city: "البيرة", plan: "basic", status: "active", createdAt: new Date(Date.now() - 86400000 * 60).toISOString(), monthlyRevenue: 49, storesCount: 1, usersCount: 3 },
  { id: "t_3", name: "بيتزا نابلس", ownerName: "أسامة طافش", ownerEmail: "owner@nablus-pizza.ps", city: "نابلس", plan: "trial", status: "trial", createdAt: new Date(Date.now() - 86400000 * 10).toISOString(), monthlyRevenue: 0, storesCount: 1, usersCount: 2 },
  { id: "t_4", name: "حلويات الخليل", ownerName: "إبراهيم نمر", ownerEmail: "sales@hebron-sweets.ps", city: "الخليل", plan: "pro", status: "active", createdAt: new Date(Date.now() - 86400000 * 200).toISOString(), monthlyRevenue: 99, storesCount: 2, usersCount: 7 },
  { id: "t_5", name: "سندويتشات بيت لحم", ownerName: "جورج عيسى", ownerEmail: "owner@bethlehem-sand.ps", city: "بيت لحم", plan: "basic", status: "suspended", createdAt: new Date(Date.now() - 86400000 * 150).toISOString(), monthlyRevenue: 0, storesCount: 1, usersCount: 2 },
  { id: "t_6", name: "كافيه جنين", ownerName: "أحلام شاهين", ownerEmail: "owner@jenin-cafe.ps", city: "جنين", plan: "basic", status: "active", createdAt: new Date(Date.now() - 86400000 * 45).toISOString(), monthlyRevenue: 49, storesCount: 1, usersCount: 2 },
];
