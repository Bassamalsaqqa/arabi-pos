import type { InvoiceDetails, InvoiceEvent } from "@/types/platform";
import { storeDay } from "@/utils/storeTime";
// Centralized mock data for the demo store. NEVER imported by UI directly —
// always go through src/services/api/*.
// When wiring the Laravel REST API, delete this file and replace
// the api modules' bodies with `fetch` calls.

import type {
  CashSession,
  Category,
  Customer,
  CustomerStoreCreditMovement,
  CustomerDebt,
  Expense,
  HeldOrder,
  InventoryTransfer,
  ModifierGroup,
  Order,
  PlanDefinition,
  PlatformAuditLog,
  Product,
  Store,
  Subscription,
  Supplier,
  SupplierBill,
  Tenant,
  User,
  StoreSettings,
} from "@/types";
import {
  coffee, juice, sandwich, pizza, cake, soda, croissant, salad,
} from "@/assets/products";

// ============================================================================
// Tenants (companies). Multi-tenant SaaS frontend — same login URL for all.
// ============================================================================

export const tenants: Tenant[] = [
  {
    id: "t_abu_khalaf",
    companyCode: "abu-khalaf",
    name: "Abu Khalaf",
    nameAr: "أبو خلف",
    ownerName: "محمد أبو خلف",
    ownerEmail: "owner@abu-khalaf.ps",
    city: "رام الله",
    plan: "pro",
    status: "active",
    billingMode: "manual",
    billingStatus: "ok",
    createdAt: new Date(Date.now() - 86400000 * 200).toISOString(),

    storesCount: 2,
    usersCount: 3,
  },
  {
    id: "t_demo_cafe",
    companyCode: "demo-cafe",
    name: "Demo Cafe",
    nameAr: "ديمو كافيه",
    ownerName: "ليلى عبد",
    ownerEmail: "owner@demo-cafe.ps",
    city: "البيرة",
    plan: "trial",
    status: "trial",
    billingMode: "manual",
    billingStatus: "due",
    createdAt: new Date(Date.now() - 86400000 * 14).toISOString(),

    storesCount: 1,
    usersCount: 2,
  },
  {
    id: "t_suspended",
    companyCode: "suspended-shop",
    name: "Suspended Shop",
    nameAr: "محل موقوف",
    ownerName: "سامي عيسى",
    ownerEmail: "owner@suspended-shop.ps",
    city: "نابلس",
    plan: "basic",
    status: "suspended",
    billingMode: "manual",
    billingStatus: "paused",
    createdAt: new Date(Date.now() - 86400000 * 120).toISOString(),

    storesCount: 1,
    usersCount: 1,
  },
];

// ============================================================================
// Currencies / shared constants
// ============================================================================

export const currencies = ["ILS", "JOD", "USD", "EUR", "EGP", "SAR", "AED", "KWD", "QAR"];
export const categoryColors = ["168 76% 36%", "38 92% 50%", "212 90% 50%", "286 70% 50%", "358 75% 52%", "152 64% 38%"];

// ============================================================================
// Stores (branches). One per tenant in early seeds; AK has two branches.
// ============================================================================

/** Back-compat alias — equals the Abu Khalaf Main branch id. */
export const STORE_ID = "store_1";

export function makeSettings(name: string, businessType: string, locale: "ar" | "en" = "ar"): StoreSettings {
  return {
    profile: { storeName: name, businessType, phone: "", taxNumber: "", address: "" },
    appearance: {
      primary: "234 70% 56%",
      primaryGlow: "234 80% 66%",
      primarySoft: "234 90% 95%",
      accent: "262 70% 60%",
      accentForeground: "0 0% 100%",
      accentSoft: "262 80% 96%",
      sidebarBackground: "222 30% 10%",
      sidebarForeground: "220 16% 90%",
      sidebarMutedForeground: "220 12% 68%",
      sidebarActiveBackground: "234 40% 22%",
      sidebarActiveForeground: "0 0% 100%",
    },
    sidebar: {
      displayName: name,
      tagline: businessType,
      logoInitials: name.slice(0, 2).toUpperCase(),
      logoPlaceholder: name.slice(0, 2).toUpperCase(),
      logoUrl: "",
    },
    currency: { code: "ILS", available: [...currencies] },
    localization: { defaultLocale: locale, availableLocales: ["ar", "en"], timezone: "Asia/Hebron" },
    payments: { cashEnabled: true, cardEnabled: true, debtEnabled: true, storeCreditEnabled: true },
    receipt: {
      enabled: true,
      autoPrint: false,
      paperWidth: "80mm",
      includeLogo: true,
      includeTaxNumber: true,
      includeAddress: true,
      includePhone: true,
      includeCashier: true,
      footerNote: "شكراً لزيارتكم",
      placeholder: "إعدادات المستندات المطبوعة قريباً.",
    },
    roles: { enabled: false, placeholder: "إدارة الصلاحيات قريباً." },
    presets: {
      enabled: true,
      businessTypes: ["مقهى", "مطعم", "سندويشات", "بقالة", "محل بيع استهلاكية"],
      categories: ["مشروبات ساخنة", "مشروبات باردة", "سندويشات", "حلويات"],
    },
    operations: {
      operatingMode: "hybrid",
      inventoryMode: "both",
      inputMode: "hybrid",
      permissionMode: "cashier_self_service",
    },
    discounts: { cashierMaxPercent: 10 },
    cashControl: {
      blindClose: true,
      denominationCountEnabled: true,
      varianceApprovalThreshold: 5,
      blockCloseWithHeldOrders: true,
    },
  };
}

export function makeStore(id: string, tenantId: string, name: string, opts: {
  nameAr?: string;
  branchType?: Store["branchType"];
  businessType: string;
  address?: string;
  phone?: string;
}): Store {
  const settings = makeSettings(name, opts.businessType);
  return {
    id,
    tenantId,
    name,
    nameAr: opts.nameAr,
    branchType: opts.branchType,
    currency: "ILS",
    phone: opts.phone ?? "",
    address: opts.address ?? "",
    taxNumber: "",
    businessType: opts.businessType,
    logoUrl: "",
    settings,
    theme: { ...settings.appearance },
    sidebar: settings.sidebar,
  };
}

export const stores: Store[] = [
  // Abu Khalaf — two branches
  makeStore("store_1", "t_abu_khalaf", "Abu Khalaf — Main Branch", {
    nameAr: "أبو خلف — الفرع الرئيسي",
    branchType: "main", businessType: "مقهى ومخبز", address: "رام الله",
  }),
  makeStore("s_ak_market", "t_abu_khalaf", "Abu Khalaf — Market Branch", {
    nameAr: "أبو خلف — فرع السوق",
    branchType: "market", businessType: "بقالة", address: "البيرة",
  }),
  // Demo Cafe — one branch
  makeStore("s_dc_cafe", "t_demo_cafe", "Demo Cafe — Cafe Branch", {
    nameAr: "ديمو كافيه — الفرع",
    branchType: "cafe", businessType: "مقهى", address: "البيرة",
  }),
  // Suspended — one branch
  makeStore("s_sus_main", "t_suspended", "Suspended Shop", {
    nameAr: "محل موقوف",
    branchType: "main", businessType: "بقالة", address: "نابلس",
  }),
];

/** Back-compat: legacy single-store export points to AK Main. */
export const store: Store = stores[0];

// ============================================================================
// Users — every user belongs to a tenant and has a list of accessible stores.
// ============================================================================

const now = () => new Date().toISOString();

export const users: User[] = [
  // Abu Khalaf
  { id: "u_ak_owner", tenantId: "t_abu_khalaf", storeId: "store_1", storeIds: ["store_1", "s_ak_market"], name: "صاحب أبو خلف", username: "owner", role: "owner", active: true, createdAt: now() },
  { id: "u_ak_mgr",   tenantId: "t_abu_khalaf", storeId: "store_1", storeIds: ["store_1", "s_ak_market"], name: "مدير الفروع", username: "manager", role: "manager", active: true, createdAt: now() },
  { id: "u_ak_csh",   tenantId: "t_abu_khalaf", storeId: "store_1", storeIds: ["store_1"], name: "كاشير الفرع الرئيسي", username: "cashier", role: "cashier", active: true, createdAt: now() },
  // Demo Cafe
  { id: "u_dc_owner", tenantId: "t_demo_cafe", storeId: "s_dc_cafe", storeIds: ["s_dc_cafe"], name: "مالك ديمو كافيه", username: "owner", role: "owner", active: true, createdAt: now() },
  { id: "u_dc_csh",   tenantId: "t_demo_cafe", storeId: "s_dc_cafe", storeIds: ["s_dc_cafe"], name: "كاشير ديمو كافيه", username: "cashier", role: "cashier", active: true, createdAt: now() },
  // Suspended
  { id: "u_sus_owner", tenantId: "t_suspended", storeId: "s_sus_main", storeIds: ["s_sus_main"], name: "مالك محل موقوف", username: "owner", role: "owner", active: true, createdAt: now() },
];

// ============================================================================
// Per-store catalog data. Different mixes per branch so isolation is visible.
// ============================================================================

interface Seed {
  name: string; price: number; cost: number; cat: string; img?: string;
  mods: string[]; sku: string; barcode: string; trackStock: boolean;
  stockQty: number; lowStockThreshold: number;
  unit: "piece" | "box" | "kg" | "liter";
  productType: "retail_item" | "prepared_item" | "service";
}

export const categories: Category[] = [
  // AK Main — coffee/bakery
  { id: "c_ak_hot",  storeId: "store_1", name: "مشروبات ساخنة", color: "20 80% 45%", sortOrder: 1, active: true },
  { id: "c_ak_cold", storeId: "store_1", name: "مشروبات باردة", color: "212 90% 50%", sortOrder: 2, active: true },
  { id: "c_ak_food", storeId: "store_1", name: "ساندويشات", color: "38 92% 50%", sortOrder: 3, active: true },
  { id: "c_ak_swt",  storeId: "store_1", name: "حلويات", color: "286 70% 50%", sortOrder: 4, active: true },
  // AK Market — retail
  { id: "c_akm_bev",  storeId: "s_ak_market", name: "مشروبات", color: "212 90% 50%", sortOrder: 1, active: true },
  { id: "c_akm_snck", storeId: "s_ak_market", name: "سناكات", color: "38 92% 50%", sortOrder: 2, active: true },
  { id: "c_akm_dry",  storeId: "s_ak_market", name: "مواد جافة", color: "168 76% 36%", sortOrder: 3, active: true },
  // Demo Cafe
  { id: "c_dc_hot",  storeId: "s_dc_cafe", name: "Hot Drinks", color: "20 80% 45%", sortOrder: 1, active: true },
  { id: "c_dc_cold", storeId: "s_dc_cafe", name: "Cold Drinks", color: "212 90% 50%", sortOrder: 2, active: true },
  // Suspended
  { id: "c_sus_x", storeId: "s_sus_main", name: "عام", color: "358 75% 52%", sortOrder: 1, active: true },
];

export const modifierGroups: ModifierGroup[] = [
  // AK Main
  {
    id: "mg_ak_size", storeId: "store_1", name: "الحجم",
    selectionType: "single", required: true, minSelect: 1, maxSelect: 1,
    options: [
      { id: "mo_ak_s1", groupId: "mg_ak_size", name: "صغير", priceDelta: 0 },
      { id: "mo_ak_s2", groupId: "mg_ak_size", name: "وسط", priceDelta: 3 },
      { id: "mo_ak_s3", groupId: "mg_ak_size", name: "كبير", priceDelta: 6 },
    ],
  },
  {
    id: "mg_ak_extras", storeId: "store_1", name: "إضافات",
    selectionType: "multiple", required: false, minSelect: 0, maxSelect: 5,
    options: [
      { id: "mo_ak_e1", groupId: "mg_ak_extras", name: "حليب إضافي", priceDelta: 2 },
      { id: "mo_ak_e2", groupId: "mg_ak_extras", name: "شوت إسبريسو", priceDelta: 4 },
    ],
  },
  // Demo Cafe
  {
    id: "mg_dc_size", storeId: "s_dc_cafe", name: "Size",
    selectionType: "single", required: true, minSelect: 1, maxSelect: 1,
    options: [
      { id: "mo_dc_s1", groupId: "mg_dc_size", name: "Small", priceDelta: 0 },
      { id: "mo_dc_s2", groupId: "mg_dc_size", name: "Large", priceDelta: 4 },
    ],
  },
];

const akMainSeed: Seed[] = [
  { name: "قهوة سادة",   price: 8, cost: 3, cat: "c_ak_hot", img: coffee, mods: ["mg_ak_size", "mg_ak_extras"], sku: "BEV-001", barcode: "6291041500011", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "كابتشينو",    price: 12, cost: 4, cat: "c_ak_hot", img: coffee, mods: ["mg_ak_size", "mg_ak_extras"], sku: "BEV-002", barcode: "6291041500028", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "عصير برتقال", price: 12, cost: 4, cat: "c_ak_cold", img: juice, mods: ["mg_ak_size"], sku: "BEV-010", barcode: "6291041500059", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "ساندويش جبنة", price: 18, cost: 7, cat: "c_ak_food", img: sandwich, mods: [], sku: "FOOD-001", barcode: "6291041500110", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "بيتزا مارغريتا", price: 35, cost: 14, cat: "c_ak_food", img: pizza, mods: [], sku: "FOOD-010", barcode: "6291041500141", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "سلطة خضراء", price: 20, cost: 6, cat: "c_ak_food", img: salad, mods: [], sku: "FOOD-020", barcode: "6291041500158", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "كرواسون شوكولاتة", price: 10, cost: 4, cat: "c_ak_swt", img: croissant, mods: [], sku: "BAK-002", barcode: "6291041500172", trackStock: true, stockQty: 18, lowStockThreshold: 6, unit: "piece", productType: "retail_item" },
  { name: "كيكة شوكولاتة", price: 15, cost: 5, cat: "c_ak_swt", img: cake, mods: [], sku: "BAK-010", barcode: "6291041500189", trackStock: true, stockQty: 4, lowStockThreshold: 4, unit: "piece", productType: "retail_item" },
];

const akMarketSeed: Seed[] = [
  { name: "مياه معدنية 1.5لتر", price: 4, cost: 1, cat: "c_akm_bev", mods: [], sku: "RTL-100", barcode: "6281007021015", trackStock: true, stockQty: 96, lowStockThreshold: 24, unit: "piece", productType: "retail_item" },
  { name: "مشروب غازي", price: 6, cost: 2, cat: "c_akm_bev", img: soda, mods: [], sku: "RTL-101", barcode: "5449000000996", trackStock: true, stockQty: 12, lowStockThreshold: 8, unit: "piece", productType: "retail_item" },
  { name: "عصير معلب", price: 5, cost: 2, cat: "c_akm_bev", mods: [], sku: "RTL-102", barcode: "5449000000997", trackStock: true, stockQty: 30, lowStockThreshold: 10, unit: "piece", productType: "retail_item" },
  { name: "شيبس", price: 5, cost: 2, cat: "c_akm_snck", mods: [], sku: "SNK-001", barcode: "6281007021022", trackStock: true, stockQty: 50, lowStockThreshold: 15, unit: "piece", productType: "retail_item" },
  { name: "بسكويت شوكولاتة", price: 7, cost: 3, cat: "c_akm_snck", mods: [], sku: "SNK-002", barcode: "6281007021039", trackStock: true, stockQty: 24, lowStockThreshold: 10, unit: "piece", productType: "retail_item" },
  { name: "أرز كيلو", price: 9, cost: 5, cat: "c_akm_dry", mods: [], sku: "DRY-001", barcode: "6281007021046", trackStock: true, stockQty: 40, lowStockThreshold: 12, unit: "kg", productType: "retail_item" },
];

const dcCafeSeed: Seed[] = [
  { name: "Espresso", price: 10, cost: 3, cat: "c_dc_hot", img: coffee, mods: ["mg_dc_size"], sku: "DC-001", barcode: "7290000000011", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "Latte",    price: 14, cost: 4, cat: "c_dc_hot", img: coffee, mods: ["mg_dc_size"], sku: "DC-002", barcode: "7290000000028", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
  { name: "Iced Tea", price: 11, cost: 3, cat: "c_dc_cold", mods: ["mg_dc_size"], sku: "DC-010", barcode: "7290000000035", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "prepared_item" },
];

const susSeed: Seed[] = [
  { name: "منتج تجريبي", price: 1, cost: 0, cat: "c_sus_x", mods: [], sku: "SUS-001", barcode: "0000000000001", trackStock: false, stockQty: 0, lowStockThreshold: 0, unit: "piece", productType: "retail_item" },
];

function expand(seed: Seed[], storeId: string, prefix: string): Product[] {
  return seed.map((s, i) => ({
    id: `${prefix}_${i + 1}`,
    storeId,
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
}

export const products: Product[] = [
  ...expand(akMainSeed, "store_1", "p_ak"),
  ...expand(akMarketSeed, "s_ak_market", "p_akm"),
  ...expand(dcCafeSeed, "s_dc_cafe", "p_dc"),
  ...expand(susSeed, "s_sus_main", "p_sus"),
];

export function openingMovements(seed: Product[]): import("@/types").StockMovement[] {
  const createdAt = new Date().toISOString();
  return seed.filter(p => p.trackStock && p.stockQty).map(p => ({
    id: "opening_" + p.id, storeId: p.storeId, productId: p.id, productName: p.name, productNameAr: p.nameAr,
    unit: p.unit, delta: p.stockQty!, balanceAfter: p.stockQty, reason: "correction", createdAt,
    referenceType: "opening", referenceId: p.id,
  }));
}
export const stockMovements = openingMovements(products);
export const stockCounts: import("@/types").StockCount[] = [];
export const purchaseOrders: import("@/types").PurchaseOrder[] = [];

// ============================================================================
// Customers / debts / suppliers / bills / cash sessions / expenses / orders
// ============================================================================

export const customers: Customer[] = [
  { id: "cu_ak_1", storeId: "store_1", name: "أحمد سعيد", phone: "0599111222", totalDebt: 120, storeCreditBalance: 0, paymentTermsDays: 14, creditLimit: 500, active: true },
  { id: "cu_ak_2", storeId: "store_1", name: "ليلى عبد", phone: "0598222333", totalDebt: 0, storeCreditBalance: 25, paymentTermsDays: 0, active: true },
  { id: "cu_akm_1", storeId: "s_ak_market", name: "زبون السوق", phone: "0598000111", totalDebt: 60, storeCreditBalance: 0, paymentTermsDays: 7, active: true },
  { id: "cu_dc_1", storeId: "s_dc_cafe", name: "Cafe regular", phone: "0599888777", totalDebt: 30, storeCreditBalance: 0, paymentTermsDays: 7, active: true },
];

export const customerDebts: CustomerDebt[] = [
  { id: "d_ak_1", storeId: "store_1", customerId: "cu_ak_1", customerName: "أحمد سعيد", type: "charge", amount: 80, createdAt: new Date(Date.now() - 86400000 * 3).toISOString(), note: "طلب آجل" },
  { id: "d_ak_2", storeId: "store_1", customerId: "cu_ak_1", customerName: "أحمد سعيد", type: "charge", amount: 40, createdAt: new Date(Date.now() - 86400000).toISOString() },
  { id: "d_akm_1", storeId: "s_ak_market", customerId: "cu_akm_1", customerName: "زبون السوق", type: "charge", amount: 60, createdAt: new Date(Date.now() - 86400000 * 2).toISOString() },
  { id: "d_dc_1", storeId: "s_dc_cafe", customerId: "cu_dc_1", customerName: "Cafe regular", type: "charge", amount: 30, createdAt: new Date(Date.now() - 86400000).toISOString() },
];

export const suppliers: Supplier[] = [
  { id: "sp_ak_1", storeId: "store_1", name: "مورد رام الله للمواد الغذائية", phone: "022950000" },
  { id: "sp_ak_2", storeId: "store_1", name: "محمصة القدس", phone: "022980000" },
  { id: "sp_akm_1", storeId: "s_ak_market", name: "موزع البيرة للسناكات", phone: "022100000" },
  { id: "sp_dc_1", storeId: "s_dc_cafe", name: "Bean Importer", phone: "022770000" },
];

export const supplierCredits: Array<import("@/types").SupplierCredit & { storeId: string }> = [];
export const supplierBills: SupplierBill[] = [
  {
    id: "sb_ak_1", storeId: "store_1", supplierId: "sp_ak_1", supplierName: "مورد رام الله للمواد الغذائية",
    invoiceNumber: "INV-1001", totalAmount: 1200, paidAmount: 400, remainingAmount: 800,
    dueDate: new Date(Date.now() + 86400000 * 6).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    status: "partial",
    payments: [{ id: "sbp_ak_1", billId: "sb_ak_1", amount: 400, paidAt: new Date(Date.now() - 86400000 * 2).toISOString(), method: "cash" }],
  },
  {
    id: "sb_akm_1", storeId: "s_ak_market", supplierId: "sp_akm_1", supplierName: "موزع البيرة للسناكات",
    invoiceNumber: "INV-2001", totalAmount: 600, paidAmount: 0, remainingAmount: 600,
    dueDate: new Date(Date.now() + 86400000 * 2).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 1).toISOString(),
    status: "unpaid",
    payments: [],
  },
  {
    id: "sb_dc_1", storeId: "s_dc_cafe", supplierId: "sp_dc_1", supplierName: "Bean Importer",
    invoiceNumber: "INV-3001", totalAmount: 300, paidAmount: 100, remainingAmount: 200,
    dueDate: new Date(Date.now() + 86400000 * 10).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    status: "partial",
    payments: [{ id: "sbp_dc_1", billId: "sb_dc_1", amount: 100, paidAt: new Date(Date.now() - 86400000 * 3).toISOString(), method: "cash" }],
  },
];

export const cashSessions: CashSession[] = [
  {
    id: "cs_ak_old_1", storeId: "store_1", openedByUserId: "u_ak_csh",
    openedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    closedAt: new Date(Date.now() - 86400000 * 2 + 8 * 3600 * 1000).toISOString(),
    openingFloat: 200, closingAmount: 1450, expectedCash: 1480, difference: -30, status: "closed",
  },
];

export const expenses: Expense[] = [
  { id: "e_ak_1", storeId: "store_1", category: "مواصلات", amount: 50, paymentMethod: "other", createdAt: new Date().toISOString(), createdByUserId: "u_ak_csh" },
  { id: "e_ak_2", storeId: "store_1", category: "صيانة", amount: 120, paymentMethod: "other", createdAt: new Date(Date.now() - 86400000).toISOString(), createdByUserId: "u_ak_owner" },
  { id: "e_akm_1", storeId: "s_ak_market", category: "تنظيف", amount: 40, paymentMethod: "other", createdAt: new Date().toISOString(), createdByUserId: "u_ak_mgr" },
  { id: "e_dc_1", storeId: "s_dc_cafe", category: "Internet", amount: 80, paymentMethod: "other", createdAt: new Date().toISOString(), createdByUserId: "u_dc_owner" },
];

function mkOrder(id: string, storeId: string, cashierId: string, i: number, totals: { method: "cash" | "card" | "debt"; items: Array<{ pid: string; qty: number }> }): Order {
  const lineItems = totals.items.map((it, idx) => {
    const p = products.find((x) => x.id === it.pid)!;
    return {
      id: `oi_${id}_${idx}`,
      productId: p.id, name: p.name, nameAr: p.nameAr, unit: p.unit, unitPrice: p.price, unitCostSnapshot: p.cost ?? null, quantity: it.qty,
      categoryIdSnapshot: p.categoryId, categoryNameSnapshot: categories.find(c => c.id === p.categoryId)?.name,
      modifiers: [], lineTotal: p.price * it.qty,
    };
  });
  const subtotal = lineItems.reduce((s, x) => s + x.lineTotal, 0);
  return {
    id, storeId, receiptNumber: `R-${String(i).padStart(6, "0")}`, cashierId,
    items: lineItems, subtotal, discount: 0, total: subtotal,
    payments: [{ id: `pay_${id}`, method: totals.method, amount: subtotal }],
    status: "completed",
    createdAt: new Date(Date.now() - i * 1000 * 60 * 17).toISOString(),
  };
}

export const orders: Order[] = [
  mkOrder("o_ak_1", "store_1", "u_ak_csh", 1, { method: "cash", items: [{ pid: "p_ak_1", qty: 2 }, { pid: "p_ak_2", qty: 1 }] }),
  mkOrder("o_ak_2", "store_1", "u_ak_csh", 2, { method: "card", items: [{ pid: "p_ak_4", qty: 1 }, { pid: "p_ak_5", qty: 1 }] }),
  mkOrder("o_ak_3", "store_1", "u_ak_csh", 3, { method: "cash", items: [{ pid: "p_ak_3", qty: 3 }] }),
  mkOrder("o_akm_1", "s_ak_market", "u_ak_mgr", 4, { method: "cash", items: [{ pid: "p_akm_1", qty: 4 }, { pid: "p_akm_4", qty: 2 }] }),
  mkOrder("o_akm_2", "s_ak_market", "u_ak_mgr", 5, { method: "card", items: [{ pid: "p_akm_6", qty: 1 }] }),
  mkOrder("o_dc_1", "s_dc_cafe", "u_dc_csh", 6, { method: "cash", items: [{ pid: "p_dc_1", qty: 2 }] }),
];

export const customerStoreCreditMovements: CustomerStoreCreditMovement[] = [];

export const heldOrders: HeldOrder[] = [];

// ============================================================================
// Platform billing (mock): plans, subscriptions, invoices, audit log.
// ============================================================================

const days = (n: number) => 86400000 * n;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

export const planDefinitions: PlanDefinition[] = [
  {
    revision: 1, limitsPolicy: "advisory",
    id: "plan_trial",
    code: "trial",
    name: "Trial",
    nameAr: "تجريبي",
    description: "Explore the core POS workflow before subscribing.",
    descriptionAr: "جرّب سير عمل نقطة البيع الأساسي قبل الاشتراك.",
    monthlyPrice: 0,
    yearlyPrice: 0,
    currency: "ILS",
    maxBranches: 1,
    maxUsers: 3,
    maxProducts: 50,
    features: ["POS", "Reports", "Basic inventory"],
    featuresAr: ["نقطة البيع", "التقارير", "المخزون الأساسي"],
    capabilities: { onlineMenu: true },
    active: true,
    sortOrder: 1,
  },
  {
    revision: 1, limitsPolicy: "advisory",
    id: "plan_basic",
    code: "basic",
    name: "Basic",
    nameAr: "أساسية",
    description: "Core daily operations for a single-location business.",
    descriptionAr: "العمليات اليومية الأساسية لنشاط تجاري بفرع واحد.",
    monthlyPrice: 49,
    yearlyPrice: 490,
    currency: "ILS",
    maxBranches: 1,
    maxUsers: 5,
    maxProducts: 500,
    features: ["POS", "Reports", "Inventory", "Suppliers"],
    featuresAr: ["نقطة البيع", "التقارير", "المخزون", "الموردون"],
    capabilities: { onlineMenu: false },
    active: true,
    sortOrder: 2,
  },
  {
    revision: 1, limitsPolicy: "advisory",
    id: "plan_pro",
    code: "pro",
    name: "Pro",
    nameAr: "احترافية",
    description: "Expanded controls for growing and multi-branch businesses.",
    descriptionAr: "أدوات موسعة للأنشطة المتنامية ومتعددة الفروع.",
    monthlyPrice: 99,
    yearlyPrice: 990,
    currency: "ILS",
    maxBranches: 3,
    maxUsers: 20,
    maxProducts: 5000,
    features: ["Multi-branch POS", "Advanced reports", "Inventory", "Suppliers", "Customer debt"],
    featuresAr: ["نقطة بيع متعددة الفروع", "تقارير متقدمة", "المخزون", "الموردون", "ديون العملاء"],
    capabilities: { onlineMenu: true },
    active: true,
    sortOrder: 3,
  },
];

export type DemoSubscription = Omit<Subscription, "access"> & {
  pausedFrom?: Pick<Subscription, "status" | "billingStatus">;
  legacyManualAccess?: boolean;
  originalTrialEnd?: string;
};

function seedSubscription(tenant: Tenant): DemoSubscription {
  const planId =
    tenant.plan === "trial" ? "plan_trial" : tenant.plan === "basic" ? "plan_basic" : "plan_pro";
  const startsAt = tenant.createdAt;
  const periodStart = iso(-days(5));
  const periodEnd = tenant.status === "trial" ? iso(days(7)) : iso(days(25));
  let status: Subscription["status"] = "active";
  let trialEndsAt: string | undefined;
  if (tenant.status === "trial") {
    status = "trialing";
    trialEndsAt = iso(days(7));
  } else if (tenant.status === "suspended") {
    status = "suspended";
  } else if (tenant.billingStatus === "overdue") {
    status = "past_due";
  }
  return {
    id: `sub_${tenant.id}`,
    tenantId: tenant.id,
    planId, revision: 1, billingInterval: "monthly", currency: "ILS",
    rate: planDefinitions.find(p => p.id === planId)?.monthlyPrice ?? null,
    periodStart: storeDay(undefined, periodStart), periodEnd: storeDay(undefined, periodEnd),
    anchorDate: storeDay(undefined, periodStart), graceDate: null,
    billableFrom: tenant.status !== "trial" && planId !== "plan_trial" ? storeDay(undefined, periodStart) : null,
    status,
    startsAt,
    trialEndsAt,
    currentPeriodStartsAt: periodStart,
    currentPeriodEndsAt: periodEnd,
    renewsAt: periodEnd,
    billingStatus: tenant.billingStatus ?? "ok",
  };
}

export const subscriptions: DemoSubscription[] = tenants.map(seedSubscription);

function exampleBill(index: number, start: number, end: number, paid?: number): InvoiceDetails {
  const day = (offset: number) => storeDay(undefined, iso(days(offset)));
  const id = "pinv_ak_" + index;
  const issueDate = day(start);
  const amount = 99;
  const common = { currency: "ILS", amount, actorAdminId: "admin_1" };
  const events: InvoiceEvent[] = [
    { ...common, id: id + "_1", kind: "issued", date: issueDate, recordedAt: iso(days(start)) },
  ];
  if (paid !== undefined) events.push({
    ...common, id: id + "_2", kind: "payment", date: day(paid), recordedAt: iso(days(paid)), method: "bank", reference: "demo-101",
  });
  return {
    id, tenantId: "t_abu_khalaf", subscriptionId: "sub_t_abu_khalaf", issuedAt: iso(days(start)), issueDate,
    invoiceNumber: "INV-" + issueDate.slice(0, 4) + "-000" + index, revision: events.length, amount, currency: "ILS",
    rate: amount, planId: "plan_pro", planName: "Pro", planNameAr: "احترافية", termsVersion: 1, billingInterval: "monthly",
    periodStart: issueDate, periodEnd: day(end), dueDate: day(start + 15), asOf: day(0), conflict: false, collectionReview: false, events,
    ...(paid !== undefined ? { status: "paid", paidAt: day(paid), paymentMethod: "bank", paymentReference: "demo-101" } : { status: "issued" }),
  };
}

export const platformInvoices: InvoiceDetails[] = [exampleBill(2, -5, 25), exampleBill(1, -35, -5, -18)];

export const auditLogs: PlatformAuditLog[] = [
  {
    id: "log_seed_1",
    actorAdminId: "admin_1", actorName: "Platform Admin", tenantId: "t_abu_khalaf",
    action: "tenant.created",
    targetType: "tenant",
    targetId: "t_abu_khalaf",
    message: "Seeded tenant Abu Khalaf",
    createdAt: iso(-days(200)),
  },
  {
    id: "log_seed_2",
    actorAdminId: "admin_1", actorName: "Platform Admin", tenantId: "t_abu_khalaf",
    action: "invoice.paid",
    targetType: "invoice",
    targetId: "pinv_ak_1",
    message: "Invoice INV-2026-0001 paid",
    createdAt: iso(-days(18)),
  },
];

export const inventoryTransfers: InventoryTransfer[] = [];
