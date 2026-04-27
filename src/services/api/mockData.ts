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
  User,
} from "@/types";

export const STORE_ID = "store_1";

export const store: Store = {
  id: STORE_ID,
  name: "متجري",
  currency: "EGP",
  phone: "01000000000",
  address: "—",
  taxNumber: "",
  businessType: "",
};

export const users: User[] = [
  { id: "u_1", storeId: STORE_ID, name: "صاحب المحل", username: "owner", role: "owner", active: true, createdAt: new Date().toISOString() },
  { id: "u_2", storeId: STORE_ID, name: "كاشير 1", username: "cashier1", role: "cashier", active: true, createdAt: new Date().toISOString() },
];

export const categories: Category[] = [
  { id: "c_1", storeId: STORE_ID, name: "القسم الأول", color: "168 76% 36%", sortOrder: 1, active: true },
  { id: "c_2", storeId: STORE_ID, name: "القسم الثاني", color: "38 92% 50%", sortOrder: 2, active: true },
  { id: "c_3", storeId: STORE_ID, name: "القسم الثالث", color: "212 90% 50%", sortOrder: 3, active: true },
  { id: "c_4", storeId: STORE_ID, name: "القسم الرابع", color: "286 70% 50%", sortOrder: 4, active: true },
];

export const modifierGroups: ModifierGroup[] = [
  {
    id: "mg_1",
    storeId: STORE_ID,
    name: "الحجم",
    selectionType: "single",
    required: true,
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: "mo_1", groupId: "mg_1", name: "صغير", priceDelta: 0 },
      { id: "mo_2", groupId: "mg_1", name: "وسط", priceDelta: 5 },
      { id: "mo_3", groupId: "mg_1", name: "كبير", priceDelta: 10 },
    ],
  },
  {
    id: "mg_2",
    storeId: STORE_ID,
    name: "إضافات",
    selectionType: "multiple",
    required: false,
    minSelect: 0,
    maxSelect: 5,
    options: [
      { id: "mo_4", groupId: "mg_2", name: "إضافة 1", priceDelta: 3 },
      { id: "mo_5", groupId: "mg_2", name: "إضافة 2", priceDelta: 4 },
      { id: "mo_6", groupId: "mg_2", name: "إضافة 3", priceDelta: 2 },
    ],
  },
];

const productNames = [
  "منتج أ", "منتج ب", "منتج ج", "منتج د", "منتج هـ",
  "منتج و", "منتج ز", "منتج ح", "منتج ط", "منتج ي",
  "منتج ك", "منتج ل", "منتج م", "منتج ن", "منتج س", "منتج ع",
];

export const products: Product[] = productNames.map((name, i) => ({
  id: `p_${i + 1}`,
  storeId: STORE_ID,
  categoryId: categories[i % categories.length].id,
  name,
  price: 15 + (i % 6) * 5,
  cost: 7 + (i % 4) * 2,
  active: true,
  modifierGroupIds: i % 3 === 0 ? ["mg_1", "mg_2"] : i % 2 === 0 ? ["mg_1"] : [],
}));

export const customers: Customer[] = [
  { id: "cu_1", storeId: STORE_ID, name: "عميل 1", phone: "0100", totalDebt: 120 },
  { id: "cu_2", storeId: STORE_ID, name: "عميل 2", phone: "0101", totalDebt: 45 },
  { id: "cu_3", storeId: STORE_ID, name: "عميل 3", phone: "0102", totalDebt: 0 },
];

export const customerDebts: CustomerDebt[] = [
  { id: "d_1", storeId: STORE_ID, customerId: "cu_1", customerName: "عميل 1", type: "charge", amount: 80, createdAt: new Date(Date.now() - 86400000 * 3).toISOString(), note: "طلب آجل" },
  { id: "d_2", storeId: STORE_ID, customerId: "cu_1", customerName: "عميل 1", type: "charge", amount: 40, createdAt: new Date(Date.now() - 86400000).toISOString() },
  { id: "d_3", storeId: STORE_ID, customerId: "cu_2", customerName: "عميل 2", type: "charge", amount: 70, createdAt: new Date(Date.now() - 86400000 * 5).toISOString() },
  { id: "d_4", storeId: STORE_ID, customerId: "cu_2", customerName: "عميل 2", type: "payment", amount: 25, createdAt: new Date(Date.now() - 86400000 * 2).toISOString() },
];

export const suppliers: Supplier[] = [
  { id: "sp_1", storeId: STORE_ID, name: "مورد 1", phone: "0111" },
  { id: "sp_2", storeId: STORE_ID, name: "مورد 2", phone: "0112" },
];

export const supplierBills: SupplierBill[] = [
  {
    id: "sb_1", storeId: STORE_ID, supplierId: "sp_1", supplierName: "مورد 1",
    invoiceNumber: "INV-1001", totalAmount: 1200, paidAmount: 400, remainingAmount: 800,
    dueDate: new Date(Date.now() + 86400000 * 6).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString(),
    status: "partial",
    payments: [{ id: "sbp_1", billId: "sb_1", amount: 400, paidAt: new Date(Date.now() - 86400000 * 2).toISOString(), method: "cash" }],
  },
  {
    id: "sb_2", storeId: STORE_ID, supplierId: "sp_2", supplierName: "مورد 2",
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
  { id: "e_1", storeId: STORE_ID, category: "مواصلات", amount: 50, createdAt: new Date().toISOString(), createdByUserId: "u_2" },
  { id: "e_2", storeId: STORE_ID, category: "صيانة", amount: 120, createdAt: new Date(Date.now() - 86400000).toISOString(), createdByUserId: "u_1" },
];

// Build a few mock orders for "today" so the dashboard/report look alive.
function mkOrder(i: number, totals: { method: "cash" | "card" | "debt"; total: number; items: Array<{ pid: string; qty: number }> }): Order {
  const lineItems = totals.items.map((it, idx) => {
    const p = products.find((x) => x.id === it.pid)!;
    return {
      id: `oi_${i}_${idx}`,
      productId: p.id,
      name: p.name,
      unitPrice: p.price,
      quantity: it.qty,
      modifiers: [],
      lineTotal: p.price * it.qty,
    };
  });
  const subtotal = lineItems.reduce((s, x) => s + x.lineTotal, 0);
  return {
    id: `o_${i}`,
    storeId: STORE_ID,
    cashierId: "u_2",
    items: lineItems,
    subtotal,
    discount: 0,
    total: subtotal,
    payments: [{ id: `pay_${i}`, method: totals.method, amount: subtotal }],
    status: "completed",
    createdAt: new Date(Date.now() - i * 1000 * 60 * 17).toISOString(),
  };
}

export const orders: Order[] = [
  mkOrder(1, { method: "cash", total: 0, items: [{ pid: "p_1", qty: 2 }, { pid: "p_3", qty: 1 }] }),
  mkOrder(2, { method: "card", total: 0, items: [{ pid: "p_2", qty: 1 }, { pid: "p_5", qty: 2 }] }),
  mkOrder(3, { method: "cash", total: 0, items: [{ pid: "p_4", qty: 3 }] }),
  mkOrder(4, { method: "debt", total: 0, items: [{ pid: "p_6", qty: 1 }, { pid: "p_1", qty: 1 }] }),
  mkOrder(5, { method: "cash", total: 0, items: [{ pid: "p_7", qty: 2 }] }),
];
