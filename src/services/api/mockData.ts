// Centralized mock data for the demo store. NEVER imported by UI directly â€”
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
    storeName: "Ã™Æ’Ã˜Â§Ã™ÂÃ™Å Ã™â€¡ Ã˜Â±Ã˜Â§Ã™â€¦ Ã˜Â§Ã™â€žÃ™â€žÃ™â€¡",
    businessType: "Ã™â€¦Ã™â€šÃ™â€¡Ã™â€°",
    phone: "0599000000",
    taxNumber: "",
    address: "Ã˜Â±Ã˜Â§Ã™â€¦ Ã˜Â§Ã™â€žÃ™â€žÃ™â€¡Ã˜Å’ Ã™ÂÃ™â€žÃ˜Â³Ã˜Â·Ã™Å Ã™â€ ",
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
    footerNote: "Ã˜Â´Ã™Æ’Ã˜Â±Ã˜Â§Ã™â€¹ Ã™â€žÃ˜Â²Ã™Å Ã˜Â§Ã˜Â±Ã˜ÂªÃ™Æ’Ã™â€¦",
    placeholder: "Ã˜Â®Ã˜Â§Ã™â€ Ã˜Â© Ã˜Â¥Ã˜Â¹Ã˜Â¯Ã˜Â§Ã˜Â¯ Ã˜Â§Ã™â€žÃ™â€¦Ã˜Â³Ã˜ÂªÃ™â€ Ã˜Â¯Ã˜Â§Ã˜Âª Ã˜Â§Ã™â€žÃ™â€¦Ã˜Â·Ã˜Â¨Ã™Ë†Ã˜Â¹Ã˜Â© Ã˜Â³Ã˜ÂªÃ™â€ Ã˜Â³Ã˜ÂªÃ™Æ’Ã™â€¦ Ã™â€šÃ˜Â±Ã™Å Ã˜Â¨Ã˜Â§Ã™â€¹.",
  },
  roles: {
    enabled: false,
    placeholder: "Ã˜Â³Ã™Å Ã˜ÂªÃ™â€¦ Ã˜ÂªÃ™Ë†Ã˜Â³Ã™Å Ã˜Â¹ Ã˜Â¥Ã˜Â¯Ã˜Â§Ã˜Â±Ã˜Â© Ã˜Â§Ã™â€žÃ˜ÂµÃ™â€žÃ˜Â§Ã˜Â­Ã™Å Ã˜Â§Ã˜Âª Ã˜Â¨Ã˜Â¹Ã˜Â¯ Ã˜Â§Ã˜ÂªÃ˜ÂµÃ˜Â§Ã™â€ž Ã™â€¦Ã˜ÂµÃ˜Â¯Ã˜Â± Ã˜Â¥Ã˜Â¯Ã˜Â§Ã˜Â±Ã˜Â© Ã˜Â§Ã™â€žÃ™â€¦Ã˜Â³Ã˜ÂªÃ˜Â®Ã˜Â¯Ã™â€¦Ã™Å Ã™â€ .",
  },
  presets: {
    enabled: true,
    businessTypes: ["Ã™â€¦Ã™â€šÃ™â€¡Ã™â€°", "Ã™â€¦Ã˜Â·Ã˜Â¹Ã™â€¦", "Ã˜Â³Ã™â€ Ã˜Â¯Ã™Ë†Ã™Å Ã˜ÂªÃ˜Â´Ã˜Â§Ã˜Âª", "Ã˜Â¨Ã™â€šÃ˜Â§Ã™â€žÃ˜Â©", "Ã™â€¦Ã˜Â­Ã™â€ž Ã˜Â¨Ã™Å Ã˜Â¹ Ã˜Â§Ã˜Â³Ã˜ÂªÃ™â€¡Ã™â€žÃ˜Â§Ã™Æ’Ã™Å Ã˜Â§Ã˜Âª"],
    categories: ["Ã™â€¦Ã˜Â´Ã˜Â±Ã™Ë†Ã˜Â¨Ã˜Â§Ã˜Âª Ã˜Â³Ã˜Â§Ã˜Â®Ã™â€ Ã˜Â©", "Ã™â€¦Ã˜Â´Ã˜Â±Ã™Ë†Ã˜Â¨Ã˜Â§Ã˜Âª Ã˜Â¨Ã˜Â§Ã˜Â±Ã˜Â¯Ã˜Â©", "Ã˜Â³Ã™â€ Ã˜Â¯Ã™Ë†Ã™Å Ã˜ÂªÃ˜Â´Ã˜Â§Ã˜Âª", "Ã˜Â­Ã™â€žÃ™Ë†Ã™Å Ã˜Â§Ã˜Âª"],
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
  { id: "u_1", storeId: STORE_ID, name: "ØµØ§Ø­Ø¨ Ø§Ù„Ù…Ø­Ù„", username: "owner", role: "owner", active: true, createdAt: new Date().toISOString() },
  { id: "u_2", storeId: STORE_ID, name: "ÙƒØ§Ø´ÙŠØ± 1", username: "cashier1", role: "cashier", active: true, createdAt: new Date().toISOString() },
];

export const categories: Category[] = [
  { id: "c_1", storeId: STORE_ID, name: "Ù…Ø´Ø±ÙˆØ¨Ø§Øª Ø³Ø§Ø®Ù†Ø©", color: "20 80% 45%", sortOrder: 1, active: true },
  { id: "c_2", storeId: STORE_ID, name: "Ù…Ø´Ø±ÙˆØ¨Ø§Øª Ø¨Ø§Ø±Ø¯Ø©", color: "212 90% 50%", sortOrder: 2, active: true },
  { id: "c_3", storeId: STORE_ID, name: "Ø³Ø§Ù†Ø¯ÙˆÙŠØªØ´Ø§Øª", color: "38 92% 50%", sortOrder: 3, active: true },
  { id: "c_4", storeId: STORE_ID, name: "Ø­Ù„ÙˆÙŠØ§Øª", color: "286 70% 50%", sortOrder: 4, active: true },
];

export const modifierGroups: ModifierGroup[] = [
  {
    id: "mg_1", storeId: STORE_ID, name: "Ø§Ù„Ø­Ø¬Ù…",
    selectionType: "single", required: true, minSelect: 1, maxSelect: 1,
    options: [
      { id: "mo_1", groupId: "mg_1", name: "ØµØºÙŠØ±", priceDelta: 0 },
      { id: "mo_2", groupId: "mg_1", name: "ÙˆØ³Ø·", priceDelta: 3 },
      { id: "mo_3", groupId: "mg_1", name: "ÙƒØ¨ÙŠØ±", priceDelta: 6 },
    ],
  },
  {
    id: "mg_2", storeId: STORE_ID, name: "Ø¥Ø¶Ø§ÙØ§Øª",
    selectionType: "multiple", required: false, minSelect: 0, maxSelect: 5,
    options: [
      { id: "mo_4", groupId: "mg_2", name: "Ø­Ù„ÙŠØ¨ Ø¥Ø¶Ø§ÙÙŠ", priceDelta: 2 },
      { id: "mo_5", groupId: "mg_2", name: "Ø´ÙˆØª Ø¥Ø³Ø¨Ø±ÙŠØ³Ùˆ", priceDelta: 4 },
      { id: "mo_6", groupId: "mg_2", name: "Ø³ÙŠØ±Ø¨ ÙØ§Ù†ÙŠÙ„Ø§", priceDelta: 3 },
    ],
  },
];

interface SeedProduct { name: string; price: number; cost: number; cat: string; img: string; mods: string[]; }
const seed: SeedProduct[] = [
  { name: "Ù‚Ù‡ÙˆØ© Ø³Ø§Ø¯Ø©", price: 8, cost: 3, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"] },
  { name: "ÙƒØ§Ø¨ØªØ´ÙŠÙ†Ùˆ", price: 12, cost: 4, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"] },
  { name: "Ù„Ø§ØªÙŠÙ‡", price: 14, cost: 5, cat: "c_1", img: coffee, mods: ["mg_1", "mg_2"] },
  { name: "Ù†Ø³ÙƒØ§ÙÙŠÙ‡", price: 10, cost: 3, cat: "c_1", img: coffee, mods: ["mg_1"] },
  { name: "Ø¹ØµÙŠØ± Ø¨Ø±ØªÙ‚Ø§Ù„ Ø·Ø§Ø²Ø¬", price: 12, cost: 4, cat: "c_2", img: juice, mods: ["mg_1"] },
  { name: "Ø¹ØµÙŠØ± Ù„ÙŠÙ…ÙˆÙ† Ù†Ø¹Ù†Ø¹", price: 10, cost: 3, cat: "c_2", img: juice, mods: ["mg_1"] },
  { name: "Ù…ÙŠØ§Ù‡ Ù…Ø¹Ø¯Ù†ÙŠØ©", price: 4, cost: 1, cat: "c_2", img: soda, mods: [] },
  { name: "Ù…Ø´Ø±ÙˆØ¨ ØºØ§Ø²ÙŠ", price: 6, cost: 2, cat: "c_2", img: soda, mods: [] },
  { name: "Ø³Ø§Ù†Ø¯ÙˆÙŠØªØ´ Ø¬Ø¨Ù†Ø©", price: 18, cost: 7, cat: "c_3", img: sandwich, mods: [] },
  { name: "Ø³Ø§Ù†Ø¯ÙˆÙŠØªØ´ Ø¯Ø¬Ø§Ø¬", price: 28, cost: 12, cat: "c_3", img: sandwich, mods: [] },
  { name: "Ø³Ø§Ù†Ø¯ÙˆÙŠØªØ´ ØªÙˆÙ†Ø©", price: 22, cost: 9, cat: "c_3", img: sandwich, mods: [] },
  { name: "Ø¨ÙŠØªØ²Ø§ Ù…Ø§Ø±ØºØ±ÙŠØªØ§", price: 35, cost: 14, cat: "c_3", img: pizza, mods: [] },
  { name: "Ø³Ù„Ø·Ø© Ø®Ø¶Ø±Ø§Ø¡", price: 20, cost: 6, cat: "c_3", img: salad, mods: [] },
  { name: "ÙƒØ±ÙˆØ§Ø³ÙˆÙ† Ø³Ø§Ø¯Ø©", price: 8, cost: 3, cat: "c_4", img: croissant, mods: [] },
  { name: "ÙƒØ±ÙˆØ§Ø³ÙˆÙ† Ø´ÙˆÙƒÙˆÙ„Ø§ØªØ©", price: 10, cost: 4, cat: "c_4", img: croissant, mods: [] },
  { name: "ÙƒÙŠÙƒØ© Ø´ÙˆÙƒÙˆÙ„Ø§ØªØ©", price: 15, cost: 5, cat: "c_4", img: cake, mods: [] },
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
}));

export const customers: Customer[] = [
  { id: "cu_1", storeId: STORE_ID, name: "Ø£Ø­Ù…Ø¯ Ø³Ø¹ÙŠØ¯", phone: "0599111222", totalDebt: 120 },
  { id: "cu_2", storeId: STORE_ID, name: "Ø³Ø§Ù…ÙŠ Ø¹ÙŠØ³Ù‰", phone: "0598222333", totalDebt: 45 },
  { id: "cu_3", storeId: STORE_ID, name: "Ù„ÙŠÙ„Ù‰ Ø¹Ø¨Ø¯", phone: "0597333444", totalDebt: 0 },
];

export const customerDebts: CustomerDebt[] = [
  { id: "d_1", storeId: STORE_ID, customerId: "cu_1", customerName: "Ø£Ø­Ù…Ø¯ Ø³Ø¹ÙŠØ¯", type: "charge", amount: 80, createdAt: new Date(Date.now() - 86400000 * 3).toISOString(), note: "Ø·Ù„Ø¨ Ø¢Ø¬Ù„" },
  { id: "d_2", storeId: STORE_ID, customerId: "cu_1", customerName: "Ø£Ø­Ù…Ø¯ Ø³Ø¹ÙŠØ¯", type: "charge", amount: 40, createdAt: new Date(Date.now() - 86400000).toISOString() },
  { id: "d_3", storeId: STORE_ID, customerId: "cu_2", customerName: "Ø³Ø§Ù…ÙŠ Ø¹ÙŠØ³Ù‰", type: "charge", amount: 70, createdAt: new Date(Date.now() - 86400000 * 5).toISOString() },
  { id: "d_4", storeId: STORE_ID, customerId: "cu_2", customerName: "Ø³Ø§Ù…ÙŠ Ø¹ÙŠØ³Ù‰", type: "payment", amount: 25, createdAt: new Date(Date.now() - 86400000 * 2).toISOString() },
];

export const suppliers: Supplier[] = [
  { id: "sp_1", storeId: STORE_ID, name: "Ù…ÙˆØ±Ø¯ Ø±Ø§Ù… Ø§Ù„Ù„Ù‡ Ù„Ù„Ù…ÙˆØ§Ø¯ Ø§Ù„ØºØ°Ø§Ø¦ÙŠØ©", phone: "022950000" },
  { id: "sp_2", storeId: STORE_ID, name: "Ù…Ø­Ù…ØµØ© Ø§Ù„Ù‚Ø¯Ø³", phone: "022980000" },
];

export const supplierBills: SupplierBill[] = [
  {
    id: "sb_1", storeId: STORE_ID, supplierId: "sp_1", supplierName: "Ù…ÙˆØ±Ø¯ Ø±Ø§Ù… Ø§Ù„Ù„Ù‡ Ù„Ù„Ù…ÙˆØ§Ø¯ Ø§Ù„ØºØ°Ø§Ø¦ÙŠØ©",
    invoiceNumber: "INV-1001", totalAmount: 1200, paidAmount: 400, remainingAmount: 800,
    dueDate: new Date(Date.now() + 86400000 * 6).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    status: "partial",
    payments: [{ id: "sbp_1", billId: "sb_1", amount: 400, paidAt: new Date(Date.now() - 86400000 * 2).toISOString(), method: "cash" }],
  },
  {
    id: "sb_2", storeId: STORE_ID, supplierId: "sp_2", supplierName: "Ù…Ø­Ù…ØµØ© Ø§Ù„Ù‚Ø¯Ø³",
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
  { id: "e_1", storeId: STORE_ID, category: "Ù…ÙˆØ§ØµÙ„Ø§Øª", amount: 50, createdAt: new Date().toISOString(), createdByUserId: "u_2" },
  { id: "e_2", storeId: STORE_ID, category: "ØµÙŠØ§Ù†Ø©", amount: 120, createdAt: new Date(Date.now() - 86400000).toISOString(), createdByUserId: "u_1" },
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
    id: `o_${i}`, storeId: STORE_ID, cashierId: "u_2",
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
  { id: "t_1", name: "ÙƒØ§ÙÙŠÙ‡ Ø±Ø§Ù… Ø§Ù„Ù„Ù‡", ownerName: "Ù…Ø­Ù…Ø¯ Ø£Ø¨Ùˆ Ø³Ø¹Ø¯Ø©", ownerEmail: "owner@ramallah-cafe.ps", city: "Ø±Ø§Ù… Ø§Ù„Ù„Ù‡", plan: "pro", status: "active", createdAt: new Date(Date.now() - 86400000 * 90).toISOString(), monthlyRevenue: 99, storesCount: 1, usersCount: 4 },
  { id: "t_2", name: "Ù…Ø·Ø¹Ù… Ø§Ù„Ø¨ÙŠØ±Ø©", ownerName: "ÙŠØ§Ø³Ø± Ø®Ù„ÙŠÙ„", ownerEmail: "info@bireh-resto.ps", city: "Ø§Ù„Ø¨ÙŠØ±Ø©", plan: "basic", status: "active", createdAt: new Date(Date.now() - 86400000 * 60).toISOString(), monthlyRevenue: 49, storesCount: 1, usersCount: 3 },
  { id: "t_3", name: "Ø¨ÙŠØªØ²Ø§ Ù†Ø§Ø¨Ù„Ø³", ownerName: "Ø£Ø³Ø§Ù…Ø© Ø·Ø§ÙØ´", ownerEmail: "owner@nablus-pizza.ps", city: "Ù†Ø§Ø¨Ù„Ø³", plan: "trial", status: "trial", createdAt: new Date(Date.now() - 86400000 * 10).toISOString(), monthlyRevenue: 0, storesCount: 1, usersCount: 2 },
  { id: "t_4", name: "Ø­Ù„ÙˆÙŠØ§Øª Ø§Ù„Ø®Ù„ÙŠÙ„", ownerName: "Ø¥Ø¨Ø±Ø§Ù‡ÙŠÙ… Ù†Ù…Ø±", ownerEmail: "sales@hebron-sweets.ps", city: "Ø§Ù„Ø®Ù„ÙŠÙ„", plan: "pro", status: "active", createdAt: new Date(Date.now() - 86400000 * 200).toISOString(), monthlyRevenue: 99, storesCount: 2, usersCount: 7 },
  { id: "t_5", name: "Ø³Ù†Ø¯ÙˆÙŠØªØ´Ø§Øª Ø¨ÙŠØª Ù„Ø­Ù…", ownerName: "Ø¬ÙˆØ±Ø¬ Ø¹ÙŠØ³Ù‰", ownerEmail: "owner@bethlehem-sand.ps", city: "Ø¨ÙŠØª Ù„Ø­Ù…", plan: "basic", status: "suspended", createdAt: new Date(Date.now() - 86400000 * 150).toISOString(), monthlyRevenue: 0, storesCount: 1, usersCount: 2 },
  { id: "t_6", name: "ÙƒØ§ÙÙŠÙ‡ Ø¬Ù†ÙŠÙ†", ownerName: "Ø£Ø­Ù„Ø§Ù… Ø´Ø§Ù‡ÙŠÙ†", ownerEmail: "owner@jenin-cafe.ps", city: "Ø¬Ù†ÙŠÙ†", plan: "basic", status: "active", createdAt: new Date(Date.now() - 86400000 * 45).toISOString(), monthlyRevenue: 49, storesCount: 1, usersCount: 2 },
];

