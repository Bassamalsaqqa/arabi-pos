import type {
  Currency,
  MemberChange,
  NewMember,
  PaymentMethod,
  RoleCapabilities,
  Store,
  StoreLocale,
  StoreOnlineMenu,
  StoreSettings,
  StoreSettingsDocument,
  User,
} from "@/types";
import { ApiError } from "@/services/http";
import { roleReason } from "@/utils/roleReason";
import { validHours, validMenuSlug } from "@/utils/menuSettings";
import { phoneDigits, validMenuPhone } from "@/utils/menuContact";
import {
  currencies, stores, users, tenants, planDefinitions, cashSessions, orders, expenses, supplierBills, heldOrders,
  customerDebts, customerStoreCreditMovements, inventoryTransfers, purchaseOrders,
} from "./mockData";
import { pendingReservations } from "./cardRecovery.mock";
import { branchRole, getCurrentStoreId, getCurrentUser, ok, uid } from "./_utils";

const AVAILABLE_LOCALES: StoreLocale[] = ["ar", "en"];
const AVAILABLE_PAYMENT_METHODS: PaymentMethod[] = ["cash", "card", "debt", "store_credit"];
const ROLE_CAPABILITIES: RoleCapabilities = {
  owner: ["pos.sell", "pos.discount", "pos.refund", "pos.void", "inventory.read", "inventory.adjust", "catalog.write", "expenses.write", "bills.pay", "reports.read", "users.manage", "settings.manage"],
  manager: ["pos.sell", "pos.discount", "pos.refund", "pos.void", "inventory.read", "inventory.adjust", "catalog.write", "expenses.write", "bills.pay", "reports.read"],
  cashier: ["pos.sell", "inventory.read"],
};
const onlineMenus = new Map<string, StoreOnlineMenu>();

function cloneStore(value: Store): Store {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as Store;
}

function initialsFromName(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "POS";
}

function getActiveStore(): Store {
  const id = getCurrentStoreId();
  return stores.find((s) => s.id === id) ?? stores[0];
}

function createDefaultSettings(source: Partial<Store>): StoreSettings {
  const displayName = source.sidebar?.displayName || source.name || "POS";
  const businessType = source.businessType || "";
  const logoUrl = source.sidebar?.logoUrl || source.logoUrl || "";
  return {
    profile: {
      storeName: source.name || displayName,
      storeNameAr: source.nameAr ?? "",
      businessType,
      phone: source.phone || "",
      taxNumber: source.taxNumber || "",
      address: source.address || "",
    },
    appearance: {
      primary: source.theme?.primary || "234 70% 56%",
      primaryGlow: source.theme?.primaryGlow || "234 80% 66%",
      primarySoft: source.theme?.primarySoft || "234 90% 95%",
      accent: source.theme?.accent || "262 70% 60%",
      accentForeground: source.theme?.accentForeground || "0 0% 100%",
      accentSoft: source.theme?.accentSoft || "262 80% 96%",
      sidebarBackground: source.theme?.sidebarBackground || "222 30% 10%",
      sidebarForeground: source.theme?.sidebarForeground || "220 16% 90%",
      sidebarMutedForeground: source.theme?.sidebarMutedForeground || "220 12% 68%",
      sidebarActiveBackground: source.theme?.sidebarActiveBackground || "234 40% 22%",
      sidebarActiveForeground: source.theme?.sidebarActiveForeground || "0 0% 100%",
    },
    sidebar: {
      displayName,
      tagline: source.sidebar?.tagline || businessType,
      logoInitials: source.sidebar?.logoInitials || initialsFromName(displayName),
      logoPlaceholder: source.sidebar?.logoPlaceholder || initialsFromName(displayName),
      logoUrl,
    },
    currency: {
      code: (source.currency || "ILS") as Currency,
      available: [...currencies],
    },
    localization: {
      defaultLocale: "ar",
      availableLocales: [...AVAILABLE_LOCALES],
      timezone: "Asia/Hebron",
    },
    payments: {
      cashEnabled: true,
      cardEnabled: true,
      debtEnabled: true,
      storeCreditEnabled: true,
    },
    receipt: {
      enabled: true,
      autoPrint: false,
      paperWidth: "80mm",
      includeLogo: true,
      includeTaxNumber: true,
      includeAddress: true,
      includePhone: true,
      includeCashier: true,
      footerNote: "شكرا لزيارتكم",
      placeholder: "خانة إعداد المستندات المطبوعة ستستكمل قريبا.",
    },
    roles: {
      enabled: false,
      placeholder: "سيتم توسيع إدارة الصلاحيات بعد اتصال مصدر إدارة المستخدمين.",
    },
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
      blindClose: false,
      denominationCountEnabled: true,
      varianceApprovalThreshold: 5,
      blockCloseWithHeldOrders: true,
    },
  };
}

function mergeSettings(base: StoreSettings, patch?: Partial<StoreSettings>): StoreSettings {
  if (!patch) return JSON.parse(JSON.stringify(base)) as StoreSettings;
  return {
    profile: { ...base.profile, ...patch.profile },
    appearance: { ...base.appearance, ...patch.appearance },
    sidebar: { ...base.sidebar, ...patch.sidebar },
    currency: {
      ...base.currency,
      ...patch.currency,
      available: patch.currency?.available ?? base.currency.available,
    },
    localization: {
      ...base.localization,
      ...patch.localization,
      availableLocales: patch.localization?.availableLocales ?? base.localization.availableLocales,
    },
    payments: { ...base.payments, ...patch.payments },
    receipt: { ...base.receipt, ...patch.receipt },
    roles: { ...base.roles, ...patch.roles },
    presets: {
      ...base.presets,
      ...patch.presets,
      businessTypes: patch.presets?.businessTypes ?? base.presets.businessTypes,
      categories: patch.presets?.categories ?? base.presets.categories,
    },
    operations: { ...base.operations, ...patch.operations },
    discounts: { ...base.discounts, ...patch.discounts },
    cashControl: { ...base.cashControl, ...patch.cashControl },
  };
}

function syncStoreShape(target: Store): Store {
  const currentSettings = target.settings ?? createDefaultSettings(target);
  const mergedSettings = mergeSettings(currentSettings, target.settings);
  const name = mergedSettings.profile.storeName.trim() || target.name;
  const logoUrl = mergedSettings.sidebar.logoUrl?.trim() ?? target.logoUrl ?? "";

  target.settings = mergedSettings;
  target.name = name;
  target.nameAr = mergedSettings.profile.storeNameAr?.trim() ?? target.nameAr;
  target.currency = mergedSettings.currency.code;
  target.phone = mergedSettings.profile.phone;
  target.address = mergedSettings.profile.address;
  target.taxNumber = mergedSettings.profile.taxNumber;
  target.businessType = mergedSettings.profile.businessType;
  target.logoUrl = logoUrl;
  target.theme = { ...mergedSettings.appearance };
  target.sidebar = {
    ...mergedSettings.sidebar,
    displayName: mergedSettings.sidebar.displayName?.trim() || name,
    tagline: mergedSettings.sidebar.tagline?.trim() || mergedSettings.profile.businessType,
    logoInitials: mergedSettings.sidebar.logoInitials?.trim() || initialsFromName(name),
    logoPlaceholder: mergedSettings.sidebar.logoPlaceholder?.trim() || initialsFromName(name),
    logoUrl,
  };
  return target;
}

function applyStorePatch(patch: Partial<Store>) {
  const target = getActiveStore();
  const settingsBase = target.settings ?? createDefaultSettings(target);
  const nextSettings = mergeSettings(settingsBase, patch.settings);
  if (!Object.values(nextSettings.payments).some(Boolean)) throw new Error("settings.payments");

  if (patch.theme) nextSettings.appearance = { ...nextSettings.appearance, ...patch.theme };
  if (patch.sidebar) nextSettings.sidebar = { ...nextSettings.sidebar, ...patch.sidebar };
  if (patch.nameAr !== undefined) nextSettings.profile.storeNameAr = patch.nameAr;
  if (patch.name !== undefined) nextSettings.profile.storeName = patch.name;
  if (patch.currency !== undefined) nextSettings.currency.code = patch.currency;
  if (patch.phone !== undefined) nextSettings.profile.phone = patch.phone;
  if (patch.address !== undefined) nextSettings.profile.address = patch.address;
  if (patch.taxNumber !== undefined) nextSettings.profile.taxNumber = patch.taxNumber;
  if (patch.businessType !== undefined) nextSettings.profile.businessType = patch.businessType;
  if (patch.logoUrl !== undefined) nextSettings.sidebar.logoUrl = patch.logoUrl;

  const { currencyLocked, timezoneLocked, paymentLocks } = settingsLocks(target.id);
  if (currencyLocked && nextSettings.currency.code !== target.currency) throw new Error("settings.currency.code");
  if (timezoneLocked && nextSettings.localization.timezone !== settingsBase.localization.timezone) throw new Error("settings.localization.timezone");
  for (const key of ["storeCreditEnabled", "cashEnabled"] as const) {
    if (paymentLocks[key] && settingsBase.payments[key] && !nextSettings.payments[key]) throw new Error("settings.payments." + key);
  }
  target.settings = nextSettings;
  syncStoreShape(target);
}

function visibleUsers() {
  const branch = getActiveStore();
  return users.filter(user => user.tenantId === branch.tenantId && (user.storeIds ?? [user.storeId]).includes(branch.id));
}

function branchMember(user: User): User {
  return { ...user, storeId: getCurrentStoreId(), role: branchRole(user), branchCount: user.storeIds?.length ?? 1 };
}

function staffInput(username: string, pin: string | null | undefined, except?: string) {
  if (pin != null && !/^[0-9]{4,6}$/.test(pin)) throw new Error("Invalid PIN");
  if (users.some(u => u.tenantId === getActiveStore().tenantId && u.id !== except &&
      u.username.toLowerCase() === username.trim().toLowerCase())) throw new Error("Duplicate username");
}

function menuIncluded() {
  const tenant = tenants.find(row => row.id === getActiveStore().tenantId);
  return !!tenant && !tenant.isPractice && planDefinitions.find(plan => plan.code === tenant.plan && plan.active)?.capabilities?.onlineMenu === true;
}

function settingsLocks(id: string) {
  const paymentLocks = { storeCreditEnabled: false, cashEnabled: false };
  for (const { claim, command } of pendingReservations()) {
    if (claim.kind !== "refund" || !("refundMethod" in command)) continue;
    if (claim.payments.some(p => p.method === "store_credit")) paymentLocks.storeCreditEnabled = true;
    if (command.refundMethod !== "original" && claim.cashCents > 0) paymentLocks.cashEnabled = true;
  }
  const timezoneLocked = [cashSessions, orders, expenses, supplierBills, customerDebts, customerStoreCreditMovements]
    .some(list => list.some(row => row.storeId === id)) || purchaseOrders.some(row => row.storeId === id && row.receipts.length > 0);
  const currencyLocked = timezoneLocked || [purchaseOrders, heldOrders].some(list => list.some(row => row.storeId === id))
    || inventoryTransfers.some(row => row.sentAt && (row.sourceStoreId === id || row.destinationStoreId === id));
  return { timezoneLocked, currencyLocked, paymentLocks };
}

function settingsDocument(): StoreSettingsDocument {
  const branch = cloneStore(syncStoreShape(getActiveStore()));
  const settings = branch.settings!;
  return { settings, ...settingsLocks(branch.id), revision: JSON.stringify(settings) };
}

export const storeApi = {
  getCurrentStore: () => ok<Store>(syncStoreShape(cloneStore(getActiveStore()))),
  getStoreSettings: () => ok(settingsDocument()),
  updateStore: (patch: Partial<Store>) => {
    applyStorePatch(patch);
    return ok<Store>(cloneStore(syncStoreShape(getActiveStore())));
  },
  updateStoreSettings: (settings: StoreSettings, revision: string) => {
    const current = settingsDocument();
    if (current.revision !== revision && JSON.stringify(settings) !== current.revision) throw new Error("revision");
    applyStorePatch({ settings });
    return ok(settingsDocument());
  },
  getOnlineMenu: () => {
    const existing = onlineMenus.get(getActiveStore().id);
    if (existing) return ok({ ...existing, available: menuIncluded() });
    const schedule = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, [{ open: "09:00", close: "22:00" }]]));
    return ok<StoreOnlineMenu>({
      available: menuIncluded(), revision: "", slug: "", enabled: false, defaultLocale: "ar", timezone: "Asia/Hebron",
      serviceModes: ["pickup"], schedule, availabilityOverride: "schedule", publicUrl: "",
      appearance: { primary: "#166534", accent: "#f59e0b", background: "#f4f6f2", surface: "#ffffff", text: "#172019" },
    });
  },
  updateOnlineMenu: (menu: Omit<StoreOnlineMenu, "available" | "publicUrl" | "publishedAt">) => {
    const previous = onlineMenus.get(getActiveStore().id);
    if (!menuIncluded()) throw new Error("unavailable");
    if ((!validMenuSlug(menu.slug) || previous?.publishedAt && previous.slug !== menu.slug) ||
      [...onlineMenus.values()].some(item => item !== previous && item.slug === menu.slug)) throw new Error("slug");
    if (!validHours(menu.schedule)) throw new Error("schedule");
    if (!menu.serviceModes.length && menu.enabled) throw new Error("serviceModes");
    const whatsappNumber = phoneDigits(menu.whatsappNumber ?? "");
    if ((menu.enabled || whatsappNumber) && !validMenuPhone(whatsappNumber)) throw new Error("whatsappNumber");
    const value: StoreOnlineMenu = {
      ...menu, whatsappNumber, revision: "",
      available: true,
      publicUrl: `https://menu.palsync.net/${menu.slug}`,
      publishedAt: previous?.publishedAt ?? (menu.enabled ? new Date().toISOString() : undefined),
    };
    value.revision = JSON.stringify(value);
    if (menu.revision !== (previous?.revision ?? "") && value.revision !== previous?.revision) throw new Error("revision");
    onlineMenus.set(getActiveStore().id, value);
    return ok(value);
  },
  listCurrencies: () => ok<string[]>([...currencies]),
  listLocales: () => ok<StoreLocale[]>([...AVAILABLE_LOCALES]),
  listPaymentMethods: () => ok<PaymentMethod[]>([...AVAILABLE_PAYMENT_METHODS]),
  listBusinessTypePresets: () =>
    ok<string[]>(cloneStore(syncStoreShape(getActiveStore())).settings!.presets.businessTypes),
  listCategoryPresets: () =>
    ok<string[]>(cloneStore(syncStoreShape(getActiveStore())).settings!.presets.categories),
  listUsers: () => ok<User[]>(visibleUsers().map(branchMember)),
  getRoleCapabilities: () => ok<RoleCapabilities>(JSON.parse(JSON.stringify(ROLE_CAPABILITIES)) as RoleCapabilities),
  createUser: (data: NewMember) => {
    const branch = getActiveStore();
    staffInput(data.username, data.pin);
    const user: User = {
      name: data.name, active: data.active, username: data.username.trim().toLowerCase(), role: data.role,
      id: uid("u"), storeId: branch.id, storeIds: [branch.id], tenantId: branch.tenantId,
      createdAt: new Date().toISOString(), pinConfigured: Boolean(data.pin),
    };
    users.push(user);
    return ok({ ...user });
  },
  updateUser: (id: string, patch: MemberChange) => {
    const user = visibleUsers().find(u => u.id === id);
    if (!user) throw new Error("Check branch");
    const branch = getCurrentStoreId();
    const actor = getCurrentUser();
    const { reason, role, pin, ...fields } = patch;
    const changingRole = role !== undefined && role !== branchRole(user);
    if (changingRole) {
      if (!actor?.active || actor.role !== "owner" || !visibleUsers().some(u => u.id === actor.id)) {
        throw new ApiError(403, "forbidden", "Owner required");
      }
      if (!roleReason(reason)) throw new ApiError(422, "validation_failed", "Reason required", { reason: ["Invalid reason"] });
    }
    staffInput(patch.username ?? user.username, pin, id);
    if (user.id === actor?.id && patch.active === false) throw new Error("Check status");
    const branches = user.storeIds ?? [user.storeId];
    for (const store of branches) {
      const demoting = changingRole && store === branch && role !== "owner";
      if (branchRole(user, store) !== "owner" || (!demoting && patch.active !== false)) continue;
      if (!users.some(u => u.id !== id && u.tenantId === user.tenantId && u.active && branchRole(u, store) === "owner" &&
          (u.storeIds ?? [u.storeId]).includes(store))) throw new Error("Last owner");
    }
    if (changingRole) {
      user.rolesByStore = Object.fromEntries(branches.map(store => [store, store === branch ? role : branchRole(user, store)]));
      if (branch === user.storeId) user.role = role;
    }
    Object.assign(user, fields);
    if (pin !== undefined) user.pinConfigured = Boolean(pin);
    return ok(branchMember(user));
  },
};
