// Multi-tenant POS — all entities scoped to a Store via storeId.
// These mirror what the Laravel REST API will return.

export type ID = string;
export type ISODate = string;

export type Currency = string; // e.g. "EGP", "SAR", "AED"
export type PaymentMethod = "cash" | "card" | "debt" | "store_credit";
export const RETURN_REASON_CODES = ["changed_mind", "wrong_item", "damaged", "defective", "quality", "other"] as const;
export type ReturnReasonCode = (typeof RETURN_REASON_CODES)[number];
export const RETURN_DISPOSITIONS = ["restock", "damaged", "waste", "no_restock"] as const;
export type ReturnDisposition = (typeof RETURN_DISPOSITIONS)[number];
export type ReturnMode = "refund" | "exchange";
export type StoreLocale = "ar" | "en";

export interface StoreAppearanceSettings {
  primary: string;
  primaryGlow: string;
  primarySoft: string;
  accent: string;
  accentForeground: string;
  accentSoft: string;
  sidebarBackground: string;
  sidebarForeground: string;
  sidebarMutedForeground: string;
  sidebarActiveBackground: string;
  sidebarActiveForeground: string;
}

export type StoreBranchType = "main" | "market" | "cafe" | "warehouse" | "other";

export interface Store {
  questionsAvailable?: boolean;
  id: ID;
  /** Tenant (company) this branch belongs to. Optional only for legacy mock seeds. */
  tenantId?: ID;
  name: string;
  /** Optional Arabic display name for branch. */
  nameAr?: string;
  /** Branch classification — used purely for UI badges. */
  branchType?: StoreBranchType;
  currency: Currency;
  phone?: string;
  address?: string;
  taxNumber?: string;
  /** Free-text business type chosen by the owner (no hardcoded categories). */
  businessType?: string;
  logoUrl?: string;
  settings?: StoreSettings;
  theme?: StoreThemeSettings;
  sidebar?: StoreSidebarSettings;
}

export interface StoreThemeSettings {
  primary: string;
  primaryGlow: string;
  primarySoft: string;
  accent: string;
  accentForeground: string;
  accentSoft: string;
  sidebarBackground: string;
  sidebarForeground: string;
  sidebarMutedForeground: string;
  sidebarActiveBackground: string;
  sidebarActiveForeground: string;
}

export interface StoreSidebarSettings {
  logoUrl?: string;
  logoInitials?: string;
  displayName?: string;
  tagline?: string;
  logoPlaceholder?: string;
}

export interface StoreProfileSettings {
  storeName: string;
  storeNameAr?: string;
  businessType: string;
  phone: string;
  taxNumber: string;
  address: string;
}

export interface StoreCurrencySettings {
  code: Currency;
  available: Currency[];
}

export interface StoreLocalizationSettings {
  defaultLocale: StoreLocale;
  availableLocales: StoreLocale[];
  /** IANA timezone used for business-day reporting boundaries. */
  timezone: string;
}

export interface StorePaymentSettings {
  cashEnabled: boolean;
  cardEnabled: boolean;
  debtEnabled: boolean;
  storeCreditEnabled: boolean;
}

export interface StoreReceiptSettings {
  enabled: boolean;
  autoPrint: boolean;
  paperWidth: "58mm" | "80mm";
  includeLogo: boolean;
  includeTaxNumber: boolean;
  includeAddress: boolean;
  includePhone: boolean;
  includeCashier: boolean;
  footerNote: string;
  placeholder: string;
}

export type ReceiptReprintReason = "customer_request" | "printer_failure" | "accounting_copy" | "duplicate" | "other";

export interface RecordReceiptReprintInput {
  reasonCode: ReceiptReprintReason;
  reasonNote?: string;
  copies: number;
}

export interface StoreRoleSettings {
  enabled: boolean;
  placeholder: string;
}

export interface StorePresetSettings {
  enabled: boolean;
  businessTypes: string[];
  categories: string[];
}

export type OperatingMode = "retail" | "food_service" | "hybrid";
export type InventoryMode = "simple_stock" | "recipe_ingredients" | "both";
export type InputMode = "touch_first" | "barcode_first" | "keyboard_mouse" | "hybrid";
export type PermissionMode = "cashier_self_service" | "manager_pin_optional";

export interface StoreOperationsSettings {
  ownerQuestions?: boolean;
  operatingMode: OperatingMode;
  inventoryMode: InventoryMode;
  inputMode: InputMode;
  permissionMode: PermissionMode;
}

export interface StoreDiscountSettings {
  cashierMaxPercent: number;
}

export interface StoreCashControlSettings {
  blindClose: boolean;
  denominationCountEnabled: boolean;
  varianceApprovalThreshold: number;
  blockCloseWithHeldOrders: boolean;
}

export interface StoreSettingsDocument {
  questionsAvailable?: boolean;
  settings: StoreSettings;
  currencyLocked: boolean;
  timezoneLocked: boolean;
  paymentLocks: Partial<StorePaymentSettings>;
  revision: string;
}

export interface StoreSettings {
  profile: StoreProfileSettings;
  appearance: StoreAppearanceSettings;
  sidebar: StoreSidebarSettings;
  currency: StoreCurrencySettings;
  localization: StoreLocalizationSettings;
  payments: StorePaymentSettings;
  receipt: StoreReceiptSettings;
  roles: StoreRoleSettings;
  presets: StorePresetSettings;
  operations: StoreOperationsSettings;
  discounts: StoreDiscountSettings;
  cashControl: StoreCashControlSettings;
}

export type UserRole = "owner" | "manager" | "cashier";
export type RoleCapabilities = Record<UserRole, string[]>;

export interface User {
  id: ID;
  /** Default branch for the user (kept for back-compat). */
  storeId: ID;
  /** Tenant (company) this user belongs to. */
  tenantId?: ID;
  /** Branches this user is allowed to access. */
  storeIds?: ID[];
  rolesByStore?: Record<ID, UserRole>;
  name: string;
  username: string;
  role: UserRole;
  active: boolean;
  pinConfigured?: boolean;
  canManageAccount?: boolean;
  branchCount?: number;
  createdAt: ISODate;
}

export type NewMember = Pick<User, "name" | "username" | "role" | "active"> & { password: string; pin?: string };
export type MemberChange = Partial<Omit<NewMember, "pin" | "password">> & { pin?: string | null; reason?: string };

export interface Register {
  id: ID;
  storeId: ID;
  name: string;
  code: string;
  active: boolean;
  lastSeenAt?: ISODate;
}

export interface PinUser {
  id: ID;
  name: string;
  username: string;
  role: UserRole;
}

export type ApprovalAction =
  | "pos.discount"
  | "pos.refund"
  | "pos.void"
  | "inventory.adjust"
  | "cash.adjust";

export interface SettlementOperation {
  path: string;
  idempotencyKey: string;
  body: object;
}

export interface SettlementInput {
  operation: SettlementOperation;
  returnedCashCents?: number;
  approverUserId: string;
  verified: true;
  reason: string;
  password?: string;
  pin?: string;
}

export interface ApprovalOperation {
  path: string;
  body: object;
  total?: number;
  discount?: number;
}

export interface ApprovalGrant {
  token: string;
  action: ApprovalAction;
  approvedByUserId: ID;
  expiresAt: ISODate;
}

export interface Category {
  id: ID;
  storeId: ID;
  name: string;
  nameAr?: string;
  color?: string; // hsl token or hex; UI only
  sortOrder: number;
  active: boolean;
  menuVisible?: boolean;
  menuSortOrder?: number;
}

export type ProductUnit = "piece" | "box" | "kg" | "liter";
export type ProductType = "retail_item" | "prepared_item" | "service";

export interface RecipeIngredient {
  id: ID;
  name: string;
  quantity: number;
  unit: ProductUnit;
}

export interface Product {
  id: ID;
  storeId: ID;
  categoryId: ID;
  name: string;
  nameAr?: string;
  description?: string;
  descriptionAr?: string;
  price: number;
  cost?: number; // Editable unit price, rounded to cents
  costBasis?: { amount: number; quantity: number }; // Exact net purchase when the unit price is rounded
  sku?: string;
  /** Barcode (EAN/UPC/etc.) — used for keyboard-wedge scanner matching. */
  barcode?: string;
  imageUrl?: string;
  active: boolean;
  menuVisible?: boolean;
  menuSortOrder?: number;
  /** Manual availability override; independent from tracked stock quantity. */
  soldOut?: boolean;
  modifierGroupIds: ID[];
  /** Inventory tracking flag — when false, stock fields are ignored. */
  trackStock?: boolean;
  stockQty?: number;
  stockVersion?: number;
  lowStockThreshold?: number;
  unit?: ProductUnit;
  productType?: ProductType;
  /** Mock-only placeholder for prepared-item recipes. */
  recipe?: RecipeIngredient[];
}

export type CostPreview = number | null | { amountCents: number; quantityUnits: number };
export type ProductPatch = Partial<Product> & { expectedCost?: CostPreview; expectedSaleUnit?: ProductUnit };

export type StockMovementReason = "restock" | "correction" | "damage" | "waste" | "return" | "sale" | "purchase_receipt" | "supplier_return" | "transfer_out" | "transfer_in" | "transfer_return";

export interface CheckoutStock {
  productId: ID;
  trackStock: boolean;
  stockQty: number;
  stockVersion: number;
}

export interface StockBalance {
  stockQty: number;
  net: number;
  unexplained: number;
  missingSources: number;
  changes: Partial<Record<StockMovementReason | "opening" | "count", number>>;
  incoming: number;
  outgoing: number;
  broken: number;
  lost: number;
  returnedDamaged: number;
}

export type StockAdjustment = Pick<StockMovement, "delta" | "reason" | "note"> & { expectedSaleUnit?: ProductUnit; expectedScanCode?: string };

export interface StockMovement {
  costBasis?: Product["costBasis"];
  costRounded?: boolean;
  unitCostSnapshot?: number | null;
  productNameAr?: string;
  unit?: ProductUnit;
  balanceAfter?: number;
  createdByName?: string;
  referenceType?: string;
  referenceId?: string;
  id: ID;
  storeId: ID;
  productId: ID;
  productName: string;
  delta: number;
  reason: StockMovementReason;
  note?: string;
  createdAt: ISODate;
  createdByUserId?: ID;
}

export type ModifierSelectionType = "single" | "multiple";

export interface ModifierGroup {
  version?: string;
  id: ID;
  storeId: ID;
  name: string;
  nameAr?: string;
  selectionType: ModifierSelectionType;
  required: boolean;
  minSelect?: number;
  maxSelect?: number;
  options: ModifierOption[];
}

export type ModifierGroupInput = Omit<ModifierGroup, "id" | "storeId" | "options"> & {
  options?: Array<Omit<ModifierOption, "id" | "groupId"> & { id?: string }>;
};

export interface ModifierOption {
  id: ID;
  groupId: ID;
  name: string;
  nameAr?: string;
  priceDelta: number;
}

export interface CloseCashSessionInput {
  review: string;
  closingAmount?: number;
  denominations?: Array<{ value: number; count: number }>;
  varianceReason?: string;
  notes?: string;
}

export interface CreateCashDrawerEventInput {
  expectedRegisterId?: ID | null;
  idempotencyKey?: string;
  type: "pay_in" | "pay_out" | "safe_drop" | "correction";
  amount: number;
  direction?: "in" | "out";
  reasonCode: string;
  reasonNote?: string;
  approvalToken?: string;
}

export interface TicketIdentity {
  key: string;
  kind: "sale" | "hold" | "refund" | "void" | "collection" | "reversal" | "movement";
  movementType?: CreateCashDrawerEventInput["type"];
  movementAmount?: number;
  subjectId?: ID;
  cashierId: ID;
  registerId: ID | null;
  cashSessionId: ID | null;
}

export type TicketMatch = { status: "active" } | {
  status: "posted" | "unposted" | "held" | "voided_elsewhere";
  documentId?: ID | null;
  cashier: string;
  register?: string | null;
  resolutionId?: ID | null;
  returnClaimId?: ID | null;
  cardReturnId?: ID | null;
  cashConflict?: boolean;
  review?: string;
  number?: string | null;
  total?: number | null;
};

export interface TicketReview extends TicketIdentity {
  review?: string;
  status: "posted" | "unposted" | "held" | "voided_elsewhere";
  verified: true;
  cashVerified?: boolean;
  observed: { method: PaymentMethod | "transfer"; amount: number }[];
  reason: string;
}

export interface CashSession {
  id: ID;
  storeId: ID;
  openedByUserId: ID;
  openedAt: ISODate;
  closedAt?: ISODate;
  openingFloat: number | null;
  openedByName?: string;
  closedByUserId?: ID;
  closedByName?: string;
  approvedByName?: string;
  closingAmount?: number;
  expectedCash?: number;
  difference?: number;
  status: "open" | "closed";
  notes?: string;
  denominationCounts?: Array<{ value: number; count: number }>;
  closingMethod?: "amount" | "denominations";
  varianceReason?: string;
  closeApprovedByUserId?: ID;
}

export type StockCountStatus = "counting" | "review" | "approved" | "cancelled";
export interface StockCountItem {
  id: ID;
  productId: ID;
  productName: string;
  productNameAr?: string | null;
  sku?: string;
  barcode?: string;
  unit: ProductUnit;
  expectedQuantity: number;
  currentQuantity: number;
  countedQuantity: number | null;
  variance: number | null;
  atCount: number | null;
  countedAt: ISODate | null;
  countedVersion: number | null;
  approvedQuantity?: number | null;
  stockVersion: number;
  revision: number;
  available: boolean;
}

export interface StockCountSummary {
  id: ID;
  storeId: ID;
  name: string;
  type: "full" | "cycle";
  status: StockCountStatus;
  notes?: string;
  createdAt: ISODate;
  startedAt?: ISODate;
  submittedAt?: ISODate;
  approvedAt?: ISODate;
  cancelledAt?: ISODate;
  totalLines: number;
  countedLines: number;
  reviewVersion: number;
}

export interface StockCount extends StockCountSummary {
  items: StockCountItem[];
}

export interface CountInput {
  name: string;
  type: "full" | "cycle";
  notes?: string;
  productIds?: string[];
}

/** Local recovery metadata. The API receives only CountInput. */
export interface CountStartDraft extends CountInput {
  automaticTitle?: boolean;
}

export interface CountObservation {
  /** Undefined only when replaying a pre-version reservation. */
  reviewVersion: number | undefined;
  scannedCodes?: string[];
  countedQuantity: number;
  revision: number;
  stockVersion: number;
}

export interface CountObservationLine {
  itemId: ID;
  input: CountObservation;
}

export interface CountObservationResult {
  items: StockCountItem[];
  stopped: { itemId: ID; status: 409 | 422; fields: Record<string, string[]> } | null;
}

export type CashDrawerEventType =
  | "opening_float"
  | "sale"
  | "refund"
  | "void"
  | "expense"
  | "supplier_payment"
  | "supplier_payment_reversal"
  | "collection"
  | "collection_reversal"
  | "collection_correction"
  | "pay_in"
  | "pay_out"
  | "safe_drop"
  | "correction";

export interface CashDrawerEvent {
  id: ID;
  cashSessionId: ID;
  registerId?: ID;
  createdByUserId?: ID;
  approvedByUserId?: ID;
  createdByName?: string | null;
  approvedByName?: string | null;
  type: CashDrawerEventType;
  amount: number;
  reasonCode?: string;
  reasonNote?: string;
  sourceType: string;
  sourceId: ID;
  createdAt: ISODate;
}

export interface DrawerAmounts {
  orders: number;
  refunds: number;
  grossSales: number;
  returns: number;
  totalSales: number;
  cashSales: number;
  cardSales: number;
  debtSales: number;
  storeCreditSales: number;
  openingFloat: number;
  collections: number;
  expenses: number;
  supplierPayments: number;
  safeDrops: number;
  payIns: number;
  payOuts: number;
  corrections: number;
  expectedCash: number;
  movementCount: number;
}

export type CashSessionStats = { review?: string; ownerReviewPending?: boolean } & ((DrawerAmounts & { blindClose: false }) |
  ({ [Field in keyof DrawerAmounts]: null } & { blindClose: true }));

export interface CashSessionReport {
  session: CashSession;
  stats: CashSessionStats;
  events: CashDrawerEvent[];
}

export interface OrderItemModifier {
  groupId: ID;
  optionId: ID;
  name: string;
  nameAr?: string;
  priceDelta: number;
}

export type DiscountType = "fixed" | "percentage";
export type DiscountReasonCode = "promotion" | "loyalty" | "complaint" | "damaged" | "staff" | "other";

export interface DiscountInput {
  type: DiscountType;
  value: number;
  reasonCode: DiscountReasonCode;
  reasonNote?: string;
}

export interface OrderItem {
  sku?: string;
  barcode?: string;
  scannedCodes?: string[];
  chosenCodes?: string[];
  stockTracked?: boolean | null;
  unitCostSnapshot?: number | null;
  categoryIdSnapshot?: ID;
  categoryNameSnapshot?: string;
  id: ID;
  productId: ID;
  name: string;
  nameAr?: string;
  unit?: ProductUnit;
  unitPrice: number;
  quantity: number;
  modifiers: OrderItemModifier[];
  /** unitPrice + sum(modifiers) ) * quantity */
  lineTotal: number;
  lineDiscount?: number;
  orderDiscountShare?: number;
  discountShare?: number;
  discount?: DiscountInput;
  /** When this item is on a refund order, the original order item being refunded. */
  refundOfOrderItemId?: ID;
  /** Inventory decision captured at return time. Only restock increases sellable stock. */
  returnDisposition?: ReturnDisposition;
}

export const ORDER_STATUSES = ["held", "completed", "voided", "refunded", "partially_refunded"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Payment {
  id: ID;
  terminalConfirmed?: boolean;
  terminalReference?: string;
  method: PaymentMethod;
  /** Amount applied to the order total. */
  amount: number;
  /** Amount the customer handed over; normally only present for cash payments. */
  tenderedAmount?: number;
  /** Amount returned to the customer; normally only present for cash payments. */
  changeAmount?: number;
  customerId?: ID; // when method = "debt"
}

export interface ReceiptFilters {
  id?: string;
  today?: boolean;
  from?: string;
  to?: string;
  kind?: "posted" | "sale" | "return" | "discount";
  status?: Exclude<OrderStatus, "held">;
  search?: string;
  exchangeFor?: ID;
  method?: PaymentMethod;
  productId?: ID;
  categoryId?: ID;
  cashierId?: ID;
  customerId?: ID;
  sessionId?: ID;
  limit?: number;
}

export type ReceiptRow = Pick<Order, "id" | "receiptNumber" | "createdAt" | "cashierName" | "status" | "cashSessionId" |
  "refundOfOrderId" | "total" | "refundedAmount"> & {
  methods: PaymentMethod[];
  postedAt: ISODate;
  matchedAmount: number;
  customerName?: string | null;
};

export interface ReceiptPage extends PageResult<ReceiptRow> {
  control: { receipts: number; netSales: number; matchedAmount: number } | null;
}

export interface CustomerLabel {
  name: string;
  phoneEnding?: string | null;
  code: string;
}

export interface RefundQuote {
  cardDestinations?: import("./cardReturns").CardDestination[];
  customerLabel?: CustomerLabel;
  replacementReceiptNumber?: string;
  quoteId: string;
  amountCents: number;
  lines: Array<{
    orderItemId: ID;
    quantity: number;
    disposition: ReturnDisposition;
    amountCents: number;
    creditedCents: number;
    remainingCents: number;
    remainingQuantity: number;
  }>;
  sources: Partial<Record<PaymentMethod, number>>;
  payments: Array<{ method: PaymentMethod; amountCents: number }>;
  customerId?: ID;
  fullyReturned: boolean;
  alternate: boolean;
  exchangeOrderId?: ID;
  exchangeDifferenceCents?: number | null;
}

export interface Order {
  cardDestinations?: import("./cardReturns").CardDestination[];
  id: ID;
  customerLabel?: CustomerLabel | null;
  seller?: {
    name: string;
    nameAr?: string;
    address?: string;
    taxNumber?: string;
    phone?: string;
    logoUrl?: string;
    currency: string;
    timezone?: string;
    footer?: string;
  };
  registerId?: ID;
  heldOrderId?: ID;
  originalReceiptNumber?: string;
  replacementReceiptNumber?: string;
  refundSources?: RefundQuote["sources"];
  storeId: ID;
  receiptNumber: string;
  cashSessionId?: ID;
  cashierId: ID;
  /** Cashier display-name snapshot retained for historical receipts. */
  cashierName?: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  orderDiscount?: DiscountInput;
  discountApprovedByUserId?: ID;
  total: number;
  payments: Payment[];
  status: OrderStatus;
  customerId?: ID;
  createdAt: ISODate;
  note?: string;
  /** When set, this order is a refund of another order. Totals will be negative. */
  refundOfOrderId?: ID;
  /** Tracks total refunded amount on the original order (set on the original). */
  refundedAmount?: number;
  /** Reason captured when the order is voided after completion. */
  voidReason?: string;
  voidedAt?: ISODate;
  /** Free-text reason captured when a refund is recorded. */
  refundReason?: string;
  returnReasonCode?: ReturnReasonCode;
  returnMode?: ReturnMode;
  /** Completed replacement sale linked to an exchange return. */
  exchangeOrderId?: ID;
}

export type HeldOrderStatus = "active" | "consumed" | "cancelled";

export interface HeldOrder {
  claim?: { id: ID; operator: string; register?: string | null; claimedAt: ISODate } | null;
  id: ID;
  storeId: ID;
  ticketLabel: string;
  heldByUserId: ID;
  customerId?: ID;
  paymentMethod: PaymentMethod;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  orderDiscount?: DiscountInput;
  discountApprovedByUserId?: ID;
  total: number;
  status: HeldOrderStatus;
  note?: string;
  heldAt: ISODate;
  consumedAt?: ISODate;
  cancelledAt?: ISODate;
}

export type ExpensePaymentMethod = "cash" | "card" | "transfer" | "other";

export interface Expense {
  canReverse?: boolean;
  id: ID;
  storeId: ID;
  cashSessionId?: ID;
  category: string;
  reference?: string;
  reversalReason?: string;
  reversedAt?: ISODate;
  reversedByUserId?: ID;
  amount: number;
  paymentMethod: ExpensePaymentMethod;
  note?: string;
  createdAt: ISODate;
  createdByUserId: ID;
}

export interface Supplier {
  id: ID;
  storeId: ID;
  name: string;
  phone?: string;
  note?: string;
}

export type SupplierBillBalance = Pick<SupplierBill, "id" | "supplierId" | "creditedAmount" | "remainingAmount" | "status" | "needsReview"> & {
  canReverse?: boolean;
};
export type SupplierBillPaymentInput = Pick<SupplierBillPayment, "amount" | "method" | "note" | "cashSessionId"> & {
  expectedRemainingAmount?: number;
};
export type SupplierPaymentCorrection = { reason: string; confirmedUnpaid: true; expectedRemainingAmount: number };

export interface SupplierBillPayment {
  reversalOfId?: ID | null;
  canReverse?: boolean;
  createdByUserId?: ID;
  id: ID;
  billId: ID;
  amount: number;
  paidAt: ISODate;
  method: "cash" | "card" | "transfer";
  note?: string;
  cashSessionId?: ID;
}

export interface SupplierCredit {
  id: ID; supplierId: ID; sourceBillId: ID; returnId: ID; invoiceNumber?: string;
  amount: number; available: number; createdAt: ISODate;
}
export interface SupplierCreditApplication {
  id: ID; creditId: ID; returnId: ID; invoiceNumber?: string; purchaseOrderId?: ID;
  amount: number; createdAt: ISODate;
}
export interface SupplierBill {
  needsReview?: boolean;
  id: ID;
  storeId: ID;
  supplierId: ID;
  supplierName: string;
  invoiceNumber?: string;
  totalAmount: number;
  paidAmount: number;
  creditedAmount?: number;
  remainingAmount: number;
  dueDate?: ISODate;
  createdAt: ISODate;
  status: "unpaid" | "partial" | "paid";
  payments: SupplierBillPayment[];
  credits?: SupplierCreditApplication[];
  note?: string;
  purchaseOrderId?: ID;
  purchaseReceiptId?: ID;
}

export type PurchaseOrderStatus = "draft" | "sent" | "partial" | "received" | "closed" | "cancelled";
export interface PurchaseOrderItem {
  id: ID; productId: ID; productName: string; productNameAr?: string; sku?: string; barcode?: string; unit: ProductUnit;
  orderedQuantity: number; acceptedQuantity: number; damagedQuantity: number;
  rejectedQuantity: number; returnedQuantity: number; estimatedUnitCost: number;
}
export interface PurchaseReceiptRow {
  itemId: ID; acceptedQuantity: number; damagedQuantity: number; rejectedQuantity: number;
  backorderedQuantity: number; unitCost: number;
}
export interface PurchaseReceiptItem extends PurchaseReceiptRow {
  id: ID; netAmount: number; discountAmount: number; returnableQuantity: number | null;
}
export interface PurchaseReceipt {
  id: ID; receivedAt: ISODate; supplierInvoiceNumber?: string; note?: string; items: PurchaseReceiptItem[];
  currency?: string; discountAmount: number; netAmount: number;
  bill?: Pick<SupplierBill, "id" | "totalAmount" | "paidAmount" | "remainingAmount" | "creditedAmount"> | null;
}
export interface SupplierReturnItem {
  itemId: ID; receiptItemId?: ID; quantity: number; unitCost: number; amount: number | null;
}
export interface SupplierReturn {
  id: ID; status: "completed"; reason: string; returnedAt: ISODate; creditAmount?: number | null; items: SupplierReturnItem[];
}
export interface PurchaseOrderSummary {
  id: ID; storeId: ID; orderNumber: string; supplierId: ID; supplierName: string; revision: number;
  status: PurchaseOrderStatus; expectedDate?: ISODate; estimatedTotal: number; note?: string;
  createdAt: ISODate; sentAt?: ISODate; receivedAt?: ISODate; closeReason?: string;
}
export interface PurchaseOrder extends PurchaseOrderSummary {
  items: PurchaseOrderItem[]; receipts: PurchaseReceipt[]; returns: SupplierReturn[];
}
export interface PurchaseOrderDraftInput {
  supplierId: ID; expectedDate?: string; note?: string; expectedRevision?: number;
  items: { productId: ID; quantity: number; unitCost: number; supplierCostEntered?: true; expectedSaleUnit?: ProductUnit; scannedCodes?: string[] }[];
}
export interface PurchaseReceiptInput {
  directDelivery?: true;
  supplierInvoiceNumber?: string; createBill?: boolean; billDueDate?: string; note?: string;
  expectedRevision: number; billTotal?: number; discountAmount?: number;
  items: (PurchaseReceiptRow & { supplierCostEntered?: true; scannedCodes?: string[] })[];
}
export interface PurchaseBillInput {
  expectedRevision: number; invoiceNumber: string; amount: number; billId?: ID; billDueDate?: string;
}
export interface SupplierReturnInput {
  expectedRevision: number; expectedAmount: number; reason: string;
  /** Required for a linked bill, including a paid bill. Omit for stock-only returns. */
  expectedRemainingAmount?: number;
  items: { itemId: ID; receiptItemId: ID; quantity: number }[];
}

export type InventoryTransferStatus = "draft" | "sent" | "partially_received" | "received" | "resolved" | "cancelled";
export interface InventoryTransferItem {
  id: ID;
  sourceProductId: ID;
  destinationProductId?: ID;
  productName: string;
  sku?: string;
  barcode?: string;
  unit: ProductUnit;
  costRounded?: boolean;
  unitCostSnapshot: number | null;
  requestedQuantity: number;
  sentQuantity: number;
  receivedQuantity: number;
  destinationMatched: boolean;
  productNameAr?: string;
  inTransitQuantity: number;
  receivableQuantity: number;
  rejectedQuantity: number;
  returnedQuantity: number;
  damagedQuantity: number;
  missingQuantity: number;
}
export interface InventoryTransferReceipt {
  id: ID;
  receivedAt: ISODate;
  note?: string;
  items: Array<{ itemId: ID; destinationProductId: ID; quantity: number }>;
}
export type TransferDecision = "rejected" | "returned" | "missing" | "damaged";

export interface TransferResolutionInput {
  expectedRevision: number;
  itemId: ID;
  quantity: number;
  action: TransferDecision;
  fromRejected?: boolean;
  reason: string;
}

export interface InventoryTransferDraftInput {
  destinationStoreId: ID;
  expectedRevision?: number;
  note?: string;
  items: Array<{ productId: ID; quantity: number; expectedSaleUnit?: ProductUnit; scannedCodes?: string[] }>;
}

export interface InventoryTransferReceiptInput {
  expectedRevision: number;
  note?: string;
  items: Array<{ itemId: ID; quantity: number }>;
}

export interface InventoryTransferSummary {
  revision: number;
  sourceStoreNameAr?: string;
  destinationStoreNameAr?: string;
  id: ID;
  transferNumber: string;
  sourceStoreId: ID;
  sourceStoreName: string;
  destinationStoreId: ID;
  destinationStoreName: string;
  direction: "outbound" | "inbound";
  status: InventoryTransferStatus;
  note?: string;
  createdAt: ISODate;
  sentAt?: ISODate;
  receivedAt?: ISODate;
  cancelledAt?: ISODate;
}

export interface InventoryTransfer extends InventoryTransferSummary {
  resolutions: Array<Omit<TransferResolutionInput, "expectedRevision"> & { id: ID; storeId: ID; createdAt: ISODate }>;
  items: InventoryTransferItem[];
  receipts: InventoryTransferReceipt[];
}

export interface Customer {
  id: ID;
  storeId: ID;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  note?: string;
  totalDebt: number;
  storeCreditBalance: number;
  creditLimit?: number | null;
  paymentTermsDays: number;
  active: boolean;
  aging?: CustomerDebtAging;
  createdAt?: ISODate;
}

export type OnlineMenuServiceMode = "pickup" | "delivery" | "dine_in";
export type OnlineMenuAvailabilityOverride = "schedule" | "open" | "closed";
export interface OnlineMenuAppearance {
  primary: string;
  accent: string;
  background: string;
  surface: string;
  text: string;
}
export interface StoreOnlineMenu {
  revision: string;
  available: boolean;
  slug: string;
  enabled: boolean;
  whatsappNumber?: string;
  defaultLocale: StoreLocale;
  timezone: string;
  serviceModes: OnlineMenuServiceMode[];
  menuNote?: string;
  menuNoteAr?: string;
  orderingNote?: string;
  orderingNoteAr?: string;
  appearance: OnlineMenuAppearance;
  schedule: Record<string, Array<{ open: string; close: string }>>;
  availabilityOverride: OnlineMenuAvailabilityOverride;
  publishedAt?: ISODate;
  publicUrl: string;
}

export type CustomerDebtType = "charge" | "payment";

export interface CustomerDebtAging {
  current: number;
  days1To30: number;
  days31To60: number;
  days61Plus: number;
  overdue: number;
}

export interface CustomerPaymentInput {
  expectedRegisterId?: ID | null;
  amount: number;
  method: "cash" | "card" | "transfer";
  cashSessionId?: ID;
  terminalConfirmed?: boolean;
  terminalReference?: string;
  note?: string;
}

export interface CustomerOpeningInput {
  amount: number;
  effectiveDate: string;
  note: string;
}

export interface CollectionReturn {
  id: ID;
  customerId: ID;
  movementId: ID;
  cashSessionId?: ID | null;
  customer: string;
  operator: string;
  register?: string | null;
  reservedAt: ISODate;
  number: string;
  reason: string;
  method: CustomerPaymentInput["method"];
  amount: number;
  balanceBefore: number;
  currency?: string | null;
}

export type CollectionReturnDecision = {
  decision: "returned" | "cancelled";
  reason: string;
  stopped: true;
  verified: true;
  terminalConfirmed?: boolean;
  terminalReference?: string;
};

export interface CollectionCorrectionInput {
  confirmedUnreceived: true;
  expectedRegisterId: ID | null;
  reason: string;
}

export interface CollectionReversalInput {
  claimId: ID;
  fundsReturned: true;
  expectedRegisterId?: ID | null;
  reason: string;
  terminalConfirmed?: boolean;
  terminalReference?: string;
}

export interface CustomerBalances {
  debt: number;
  credit: number;
  overdue: number;
  customers: number;
  debtors: number;
}

export interface CustomerDebt {
  currency?: string | null;
  operatorName?: string;
  branchName?: string;
  branchNameAr?: string | null;
  branchTimezone?: string | null;
  originalReference?: string;
  historicalIdentity?: boolean;
  method?: CustomerPaymentInput["method"];
  source?: "opening" | "sale" | "order_reversal" | "collection" | "collection_reversal" | "collection_correction" | "legacy";
  reversalOfId?: ID;
  effectiveDate?: string;
  terminalReference?: string;
  createdByUserId?: ID;
  cashSessionId?: ID;
  id: ID;
  storeId: ID;
  customerId: ID;
  customerName: string;
  type: CustomerDebtType;
  amount: number;
  balanceAfter?: number;
  referenceNumber?: string;
  orderId?: ID;
  dueAt?: ISODate;
  createdAt: ISODate;
  note?: string;
}

export type CustomerInput = Pick<Customer, "name"> &
  Partial<Pick<Customer, "phone" | "email" | "address" | "note" | "creditLimit" | "paymentTermsDays">>;

export interface PageResult<T> {
  rows: T[];
  nextCursor: string | null;
}

export interface StatementRows {
  movements: CustomerDebt;
  storeCreditMovements: CustomerStoreCreditMovement;
  orders: Pick<Order, "id" | "storeId" | "customerId" | "receiptNumber" | "createdAt" | "total">;
}

export type StatementSection = keyof StatementRows;

export interface CustomerAccount {
  nextCursors?: Record<StatementSection, string | null>;
  returnPending?: boolean;
  reversibleId?: string;
  correctableId?: ID | null;
  customer: Customer;
  movements: CustomerDebt[];
  storeCreditMovements: CustomerStoreCreditMovement[];
  orders: StatementRows["orders"][];
}

export type CustomerStoreCreditMovementType = "issue" | "redeem" | "restore";

export interface CustomerStoreCreditMovement {
  id: ID;
  storeId: ID;
  customerId: ID;
  orderId: ID;
  type: CustomerStoreCreditMovementType;
  amount: number;
  balanceAfter: number;
  createdAt: ISODate;
  note?: string;
}

export interface CurrentBalances {
  activeProducts: number;
  outstandingBills: number;
  customerDebt: number;
  lowStock: number;
}

// Historical lines can lack a unit or disagree on it. Keep money independently.
interface ReportQuantity {
  unit: ProductUnit | null;
  quantity: number | null;
}

export interface DailySalesSummary {
  summary: ReportSummary;
  current: CurrentBalances | null;
  asOf: ISODate;
  totalCredit: number;
  date: ISODate;
  totalSales: number;
  totalOrders: number;
  totalCash: number;
  totalCard: number;
  totalDebt: number;
  totalDiscount: number;
  totalExpenses: number;
  /** Before inventory losses, retained for existing clients. */
  estimatedProfit: number | null;
  inventoryLosses: number | null;
  estimatedProfitAfterLosses: number | null;
  topProducts: Array<ReportQuantity & { productId: ID; name: string; nameAr?: string; total: number }>;
  discountBreakdown: Array<{ reasonCode: DiscountReasonCode | "unclassified"; amount: number; count: number | null }>;
}

export type TenantPlan = "trial" | "basic" | "pro";
export type TenantStatus = "active" | "trial" | "suspended";
export type TenantBillingMode = "manual";
export type TenantBillingStatus = "ok" | "due" | "overdue" | "paused";

export interface Tenant {
  id: ID;
  /** Explicit at creation, independent of the plan, trial status and catalog preset. */
  isPractice?: boolean;
  /** Admin only. A completed clean start leaves the practice company intact. */
  realTenantId?: string | null;
  /** Public identifier used at login (e.g. "abu-khalaf"). */
  companyCode?: string;
  name: string;
  /** Optional Arabic display name. */
  nameAr?: string;
  ownerName: string;
  ownerEmail: string;
  city: string | null;
  revision?: string;
  plan: TenantPlan;
  status: TenantStatus;
  billingMode?: TenantBillingMode;
  billingStatus?: TenantBillingStatus;
  createdAt: ISODate;
  activeUsersCount?: number;
  productsCount?: number;
  openShiftsCount?: number;
  storesCount: number;
  usersCount: number;
}

// ============================================================================
// Platform-level SaaS billing (mock). Manual billing only — no payment gateway.
// ============================================================================

export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "suspended"
  | "cancelled"
  | "expired";

export type PlatformInvoiceStatus = "draft" | "issued" | "paid" | "overdue" | "void" | "refunded";

export interface PlanDefinition {
  revision: number;
  limitsPolicy: "advisory";
  id: ID;
  code: TenantPlan;
  name: string;
  nameAr: string;
  description: string;
  descriptionAr: string;
  monthlyPrice: number;
  yearlyPrice: number;
  currency: Currency; // default ILS
  maxBranches: number;
  maxUsers: number;
  maxProducts?: number | null;
  features: string[];
  featuresAr: string[];
  capabilities: { onlineMenu: boolean };
  active: boolean;
  sortOrder: number;
}

export interface PaidPeriod {
  anchorDate: string | null;
  periodStart: string;
  periodEnd: string;
  billingInterval: "monthly" | "yearly";
  rate: number;
}

export interface Subscription {
  /** Period end protected on renewal. An automatic window has no agreed end, even if access has a cutoff. */
  renewalPeriodEnd?: string | null;
  /** Only the individual subscription response includes invoice date evidence. */
  billableFrom?: string | null;
  priorPeriods?: PaidPeriod[];
  id: ID;
  revision: number;
  billingInterval: "monthly" | "yearly" | null;
  rate: number | null;
  currency: string | null;
  periodStart: string;
  periodEnd: string | null;
  graceDate: string | null;
  anchorDate: string | null;
  access: SubscriptionAccess;
  tenantId: ID;
  planId: ID;
  status: SubscriptionStatus;
  startsAt: ISODate;
  trialEndsAt?: ISODate;
  currentPeriodStartsAt: ISODate;
  currentPeriodEndsAt: ISODate;
  renewsAt?: ISODate;
  cancelledAt?: ISODate;
  graceEndsAt?: ISODate;
  billingStatus: TenantBillingStatus;
  collectionStatus?: Exclude<TenantBillingStatus, "paused">;
  manualNote?: string;
}

export interface PlatformInvoice {
  isPractice?: boolean;
  id: ID;
  tenantId: ID;
  subscriptionId: ID | null;
  invoiceNumber: string;
  revision: number;
  amount: number;
  currency: Currency;
  asOf: string;
  periodStart: string | null;
  periodEnd: string | null;
  issueDate: string;
  issuedAt: ISODate;
  dueDate: string | null;
  status: PlatformInvoiceStatus;
  paidAt?: string | null;
  paymentMethod?: string | null;
  planId?: ID | null;
  planName?: string | null;
  planNameAr?: string | null;
  termsVersion?: number | null;
  billingInterval?: "monthly" | "yearly" | null;
  rate?: number | null;
  conflict: boolean;
  collectionReview: boolean;
  replacesInvoiceId?: ID | null;
}

export type PlatformAuditAction =
  | "tenant.updated"
  | "tenant.created"
  | "branch.created"
  | "tenant.suspended"
  | "tenant.activated"
  | "plan.changed"
  | "subscription.renewed"
  | "subscription.updated"
  | "subscription.extended"
  | "subscription.paused"
  | "subscription.resumed"
  | "subscription.cancelled"
  | "invoice.created"
  | "invoice.paid"
  | "invoice.voided"
  | "invoice.payment_reversed"
  | "invoice.refunded"
  | "platform.security.updated"
  | "owner.access_reset";

export type PlatformAuditTargetType =
  | "tenant"
  | "branch"
  | "store"
  | "user"
  | "platform_setting"
  | "subscription"
  | "invoice"
  | "plan";

export interface PlatformAuditLog {
  id: ID;
  actorAdminId: ID;
  actorName?: string | null;
  tenantId?: string | null;
  reason?: string | null;
  before?: Record<string, string | number | boolean | null> | null;
  after?: Record<string, string | number | boolean | null> | null;
  action: PlatformAuditAction;
  targetType: PlatformAuditTargetType;
  targetId: ID;
  message?: string;
  createdAt: ISODate;
}

export interface SubscriptionAccess {
  mode: "full" | "review" | "warning" | "grace" | "restricted";
  reason: "account_locked" | "missing_subscription" | "legacy_terms" | "cancelled" | "paused" | "expired" | "grace"
    | "trial_expired" | "due" | "trial_ending" | "renewal" | null;
  endsAt: ISODate | null;
  graceEndsAt: ISODate | null;
  serverTime: ISODate;
}

export interface AuthSession {
  access?: SubscriptionAccess;
  user: User;
  tenant: Tenant;
  /** Branches the user can access within the tenant. */
  stores: Store[];
  /** Currently selected branch, or null when user must pick one. */
  selectedStore: Store | null;
  /** Role-derived ability strings (mock — informational only). */
  abilities: string[];
  register: Register | null;
}

export interface ReportRange {
  from: string;
  to: string;
  days: number;
}

export type ReportEntryType = "supplier" | "collection" | "cash_collection" | "expense";

export interface ReportEntry {
  correction?: boolean;
  id: ID;
  documentId: ID;
  label?: string | null;
  reference?: string | null;
  postedAt: ISODate;
  method?: ExpensePaymentMethod | null;
  amount: number;
  reversed: boolean;
}

export interface ReportSummary {
  expenseCount: number;
  collectionCount: number;
  supplierPaymentCount: number;
  netSales: number;
  grossSales: number;
  orderCount: number;
  averageOrderValue: number;
  discountAmount: number;
  refundAmount: number;
  refundCount: number;
  voidAmount: number;
  voidCount: number;
  expenseAmount: number;
  cashReceived: number;
  cashReturned: number;
  creditRedeemed: number;
  creditIssued: number;
  debtAdded: number;
  debtReturned: number;
  collections: number;
  cashCollected: number;
  cardCollected: number;
  transferCollected: number;
  unclassifiedCollected: number;
  supplierPayments: number;
  priorVoidAmount: number;
  costLines: number;
  costKnownLines: number;
  grossMargin: number | null;
  /** Before inventory losses, retained for existing clients. */
  estimatedProfit: number | null;
  inventoryLosses: number | null;
  estimatedProfitAfterLosses: number | null;
}

export type ReportSummaryMetric = keyof ReportSummary;

export interface ReportException {
  label?: string;
  nameAr?: string;
  unit?: ProductUnit;
  scope: "current" | "period";
  id: string;
  type: "cash_variance" | "negative_stock" | "high_discount" | "refund" | "customer_debt" | "overdue_bill" | "integration_failure";
  severity: "high" | "medium";
  entityId: ID;
  value: number;
  occurredAt?: ISODate;
  integration?: string;
  operation?: string;
  message?: string;
}

export interface SalesRangeReport {
  hasInventoryAdjustments?: boolean;
  current: CurrentBalances | null;
  asOf: ISODate;
  range: ReportRange;
  summary: ReportSummary;
  comparison: {
    range: ReportRange;
    summary: ReportSummary;
    changes: Record<ReportSummaryMetric, number | null>;
  };
  payments: Array<{ method: PaymentMethod; amount: number }>;
  products: Array<ReportQuantity & { id?: ID; name: string; nameAr?: string; sales: number; margin: number | null }>;
  categories: Array<ReportQuantity & { id?: ID; name: string; nameAr?: string; sales: number; margin: number | null }>;
  hours: Array<{ hour: string; sales: number; orders: number }>;
  cashiers: Array<{ cashierId: ID; name: string; sales: number; orders: number; refunds: number; discountAmount: number }>;
  discounts: Array<{ reasonCode: DiscountReasonCode | "unclassified"; amount: number; count: number | null }>;
  exceptions: {
    items: ReportException[];
    counts: { high: number; medium: number; total: number };
  };
}

