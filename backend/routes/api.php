<?php

use App\Http\Controllers\Api\Admin\AdminAuthController;
use App\Http\Controllers\Api\Admin\OwnerAccessController;
use App\Http\Controllers\Api\Admin\PlatformActivityController;
use App\Http\Controllers\Api\Admin\PlatformBillingController;
use App\Http\Controllers\Api\Admin\PlatformCollectionsController;
use App\Http\Controllers\Api\Admin\PlatformInvoiceController;
use App\Http\Controllers\Api\Admin\PlatformOverviewController;
use App\Http\Controllers\Api\Admin\PlatformPlanController;
use App\Http\Controllers\Api\Admin\PlatformSettingsController;
use App\Http\Controllers\Api\Admin\TenantController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\CardReturnController;
use App\Http\Controllers\Api\CashSessionController;
use App\Http\Controllers\Api\CatalogImportController;
use App\Http\Controllers\Api\CategoryController;
use App\Http\Controllers\Api\CollectionReturnController;
use App\Http\Controllers\Api\CustomerController;
use App\Http\Controllers\Api\CustomerPaymentController;
use App\Http\Controllers\Api\ExpenseController;
use App\Http\Controllers\Api\HeldOrderClaimController;
use App\Http\Controllers\Api\HeldOrderController;
use App\Http\Controllers\Api\InventoryTransferController;
use App\Http\Controllers\Api\ModifierGroupController;
use App\Http\Controllers\Api\OnlineMenuController;
use App\Http\Controllers\Api\OrderController;
use App\Http\Controllers\Api\OwnerSettlementController;
use App\Http\Controllers\Api\ProductController;
use App\Http\Controllers\Api\PublicMenuController;
use App\Http\Controllers\Api\PurchaseOrderController;
use App\Http\Controllers\Api\RegisterController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\SettlementController;
use App\Http\Controllers\Api\ShopQuestionController;
use App\Http\Controllers\Api\StaffAccessController;
use App\Http\Controllers\Api\StockCountController;
use App\Http\Controllers\Api\StoreController;
use App\Http\Controllers\Api\SupplierBillController;
use App\Http\Controllers\Api\TicketRecoveryController;
use App\Http\Controllers\Api\UserController;
use App\Http\Middleware\EnsureSubscriptionAccess;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->middleware('throttle:api')->group(function (): void {
    Route::get('/health', function () {
        try {
            DB::select('select 1');
        } catch (Throwable) {
            return response()->json([
                'error' => [
                    'code' => 'service_unavailable',
                    'message' => 'The service is temporarily unavailable.',
                ],
            ], 503);
        }

        return response()->json([
            'data' => [
                'status' => 'ok',
                'database' => 'ok',
                'service' => 'arabi-pos-api',
                'version' => 1,
                'timestamp' => now()->utc()->toIso8601String(),
            ],
        ]);
    })->name('api.v1.health');

    Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:5,1');
    Route::post('/admin/auth/login', [AdminAuthController::class, 'login'])->middleware('throttle:5,1');
    Route::post('/public/menu/{slug}/check', [PublicMenuController::class, 'check'])->middleware('throttle:public-menu');
    Route::get('/public/menu/{slug}', [PublicMenuController::class, 'show'])->middleware('throttle:public-menu');

    Route::prefix('admin')->middleware(['auth:sanctum', 'platform.admin'])->group(function (): void {
        Route::get('/auth/me', [AdminAuthController::class, 'me']);
        Route::post('/auth/logout', [AdminAuthController::class, 'logout']);
        Route::get('/overview', PlatformOverviewController::class);
        Route::get('/tenants', [TenantController::class, 'index']);
        Route::post('/tenants', [TenantController::class, 'store']);
        Route::get('/tenants/{tenantId}', [TenantController::class, 'show']);
        Route::patch('/tenants/{tenantId}', [TenantController::class, 'update']);
        Route::post('/tenants/{tenantId}/owners/{userId}/reset', OwnerAccessController::class);
        Route::post('/tenants/{tenantId}/stores', [TenantController::class, 'createStore']);
        Route::get('/plans', [PlatformPlanController::class, 'index']);
        Route::get('/plans/{planId}', [PlatformPlanController::class, 'show']);
        Route::get('/plans/{planId}/retirement-impact', [PlatformPlanController::class, 'retirementImpact']);
        Route::patch('/plans/{planId}', [PlatformPlanController::class, 'update']);
        Route::get('/subscriptions', [PlatformBillingController::class, 'subscriptions']);
        Route::get('/tenants/{tenantId}/subscription', [PlatformBillingController::class, 'tenantSubscription']);
        Route::patch('/subscriptions/{subscriptionId}', [PlatformBillingController::class, 'change']);
        Route::post('/tenants/{tenantId}/{operation}', [PlatformBillingController::class, 'terms'])
            ->whereIn('operation', ['change-plan', 'renew']);
        Route::post('/subscriptions/{subscriptionId}/{operation}', [PlatformBillingController::class, 'change'])
            ->whereIn('operation', ['extend', 'pause', 'resume', 'cancel']);
        Route::get('/collections', PlatformCollectionsController::class);
        Route::get('/invoices', [PlatformInvoiceController::class, 'index']);
        Route::get('/invoices/{invoiceId}', [PlatformInvoiceController::class, 'show']);
        Route::post('/invoices', [PlatformInvoiceController::class, 'store']);
        Route::post('/invoices/{invoiceId}/{operation}', [PlatformInvoiceController::class, 'change'])
            ->whereIn('operation', ['pay', 'void', 'reverse-payment', 'refund']);
        Route::get('/audit-logs', PlatformActivityController::class);
        Route::get('/settings/security', [PlatformSettingsController::class, 'show']);
        Route::patch('/settings/security', [PlatformSettingsController::class, 'update']);
    });

    Route::middleware(['auth:sanctum', 'account.active'])->group(function (): void {
        Route::get('/auth/me', [AuthController::class, 'me']);
        Route::get('/auth/stores', [AuthController::class, 'stores']);
        Route::post('/auth/select-store', [AuthController::class, 'selectStore']);
        Route::post('/auth/logout', [AuthController::class, 'logout']);

        // Read-only like the reports below. Keep free text out of URLs and off the sale lock.
        Route::post('/reports/questions', ShopQuestionController::class)->middleware('store.context')->name('shop.questions');

        Route::middleware(['store.context', EnsureSubscriptionAccess::class])->group(function (): void {
            Route::get('/store', [StoreController::class, 'show']);
            Route::patch('/store', [StoreController::class, 'update']);
            Route::get('/store/settings', [StoreController::class, 'settings']);
            Route::patch('/store/settings', [StoreController::class, 'updateSettings']);
            Route::get('/store/online-menu', [OnlineMenuController::class, 'show']);
            Route::patch('/store/online-menu', [OnlineMenuController::class, 'update']);
            Route::get('/users', [UserController::class, 'index']);
            Route::get('/role-capabilities', [UserController::class, 'capabilities']);
            Route::post('/users', [UserController::class, 'store']);
            Route::patch('/users/{userId}', [UserController::class, 'update']);
            Route::get('/registers', [RegisterController::class, 'index']);
            Route::post('/registers', [RegisterController::class, 'store']);
            Route::patch('/registers/{registerId}', [RegisterController::class, 'update']);
            Route::post('/registers/select', [RegisterController::class, 'select']);
            Route::get('/staff/pin-users', [StaffAccessController::class, 'users']);
            Route::post('/staff/switch', [StaffAccessController::class, 'switchUser'])->middleware('throttle:5,1');
            Route::post('/staff/settlements/review', [OwnerSettlementController::class, 'review'])->middleware('throttle:5,1,review-payment');
            Route::post('/staff/settlements/resume', [OwnerSettlementController::class, 'resume'])->middleware('throttle:10,1,resume-payment');
            Route::post('/staff/settlements/lookup', [OwnerSettlementController::class, 'lookup'])->middleware('throttle:5,1,find-payment');
            Route::post('/staff/settlements/confirm', [OwnerSettlementController::class, 'confirm'])->middleware('throttle:5,1');
            Route::post('/staff/settlements', SettlementController::class)->middleware('throttle:5,1');
            Route::post('/staff/approvals', [StaffAccessController::class, 'approve'])->middleware('throttle:5,1');

            Route::get('/categories/colors', [CategoryController::class, 'colors']);
            Route::get('/categories', [CategoryController::class, 'index']);
            Route::post('/categories', [CategoryController::class, 'store']);
            Route::patch('/categories/{categoryId}', [CategoryController::class, 'update']);
            Route::delete('/categories/{categoryId}', [CategoryController::class, 'destroy']);

            Route::get('/products/low-stock', [ProductController::class, 'lowStock']);
            Route::get('/products/find-by-code', [ProductController::class, 'findByCode']);
            Route::post('/products/import/preview', [CatalogImportController::class, 'preview']);
            Route::post('/products/import/apply', [CatalogImportController::class, 'apply']);
            Route::patch('/products/bulk', [ProductController::class, 'bulkUpdate']);
            Route::get('/products', [ProductController::class, 'index']);
            Route::post('/products', [ProductController::class, 'store']);
            Route::patch('/products/{productId}', [ProductController::class, 'update']);
            Route::post('/products/{productId}/duplicate', [ProductController::class, 'duplicate']);
            Route::post('/products/{productId}/archive', [ProductController::class, 'archive']);
            Route::post('/products/{productId}/restore', [ProductController::class, 'restore']);
            Route::get('/products/{productId}/stock-balance', [ProductController::class, 'balance']);
            Route::get('/products/{productId}/stock-movements', [ProductController::class, 'movements']);
            Route::post('/products/{productId}/stock-movements', [ProductController::class, 'adjustStock']);
            Route::get('/stock-counts', [StockCountController::class, 'index']);
            Route::get('/stock-counts/{countId}', [StockCountController::class, 'show']);
            Route::post('/stock-counts/{countId}/reopen', [StockCountController::class, 'reopen']);
            Route::post('/stock-counts', [StockCountController::class, 'store']);
            Route::patch('/stock-counts/{countId}/items', [StockCountController::class, 'updateItems']);
            Route::patch('/stock-counts/{countId}/items/{itemId}', [StockCountController::class, 'updateItem']);
            Route::post('/stock-counts/{countId}/submit', [StockCountController::class, 'submit']);
            Route::post('/stock-counts/{countId}/approve', [StockCountController::class, 'approve']);
            Route::post('/stock-counts/{countId}/cancel', [StockCountController::class, 'cancel']);
            Route::get('/purchase-orders', [PurchaseOrderController::class, 'index']);
            Route::get('/purchase-orders/{orderId}', [PurchaseOrderController::class, 'show']);
            Route::post('/purchase-orders', [PurchaseOrderController::class, 'store']);
            Route::patch('/purchase-orders/{orderId}', [PurchaseOrderController::class, 'update']);
            Route::post('/purchase-orders/{orderId}/send', [PurchaseOrderController::class, 'send']);
            Route::post('/purchase-orders/{orderId}/cancel', [PurchaseOrderController::class, 'cancel']);
            Route::post('/purchase-orders/{orderId}/close', [PurchaseOrderController::class, 'close']);
            Route::post('/purchase-orders/{orderId}/receipts', [PurchaseOrderController::class, 'receive']);
            Route::post('/purchase-orders/{orderId}/receipts/{receiptId}/bill', [PurchaseOrderController::class, 'bill']);
            Route::post('/purchase-orders/{orderId}/returns', [PurchaseOrderController::class, 'createReturn']);
            Route::get('/inventory-transfers', [InventoryTransferController::class, 'index']);
            Route::get('/inventory-transfers/{transferId}', [InventoryTransferController::class, 'show']);
            Route::post('/inventory-transfers/{transferId}/resolutions', [InventoryTransferController::class, 'resolve']);
            Route::post('/inventory-transfers', [InventoryTransferController::class, 'store']);
            Route::patch('/inventory-transfers/{transferId}', [InventoryTransferController::class, 'update']);
            Route::post('/inventory-transfers/{transferId}/send', [InventoryTransferController::class, 'send']);
            Route::post('/inventory-transfers/{transferId}/receipts', [InventoryTransferController::class, 'receive']);
            Route::post('/inventory-transfers/{transferId}/cancel', [InventoryTransferController::class, 'cancel']);

            Route::get('/modifier-groups', [ModifierGroupController::class, 'index']);
            Route::post('/modifier-groups', [ModifierGroupController::class, 'store']);
            Route::patch('/modifier-groups/{groupId}', [ModifierGroupController::class, 'update']);
            Route::delete('/modifier-groups/{groupId}', [ModifierGroupController::class, 'destroy']);
            Route::post('/modifier-groups/{groupId}/options', [ModifierGroupController::class, 'addOption']);
            Route::delete('/modifier-groups/{groupId}/options/{optionId}', [ModifierGroupController::class, 'removeOption']);

            Route::post('/cash-sessions/recoveries/inspect', [TicketRecoveryController::class, 'inspect']);
            Route::post('/cash-sessions/recoveries', [TicketRecoveryController::class, 'confirm']);
            Route::get('/cash-sessions/card-returns', [CardReturnController::class, 'index']);
            Route::post('/cash-sessions/card-returns/{claimId}/resolve', [CardReturnController::class, 'resolve']);
            Route::post('/orders/{orderId}/card-return', [CardReturnController::class, 'reserve']);
            Route::post('/orders/{orderId}/card-return/{claimId}/check', [CardReturnController::class, 'reserve']);
            Route::get('/cash-sessions/collection-returns', [CollectionReturnController::class, 'index']);
            Route::post('/cash-sessions/collection-returns/{claimId}/resolve', [CollectionReturnController::class, 'resolve']);
            Route::get('/cash-sessions/current', [CashSessionController::class, 'current']);
            Route::get('/cash-sessions', [CashSessionController::class, 'index']);
            Route::post('/cash-sessions', [CashSessionController::class, 'store']);
            Route::get('/cash-sessions/{sessionId}/stats', [CashSessionController::class, 'stats']);
            Route::get('/cash-sessions/{sessionId}/events', [CashSessionController::class, 'events']);
            Route::post('/cash-sessions/{sessionId}/events', [CashSessionController::class, 'addEvent']);
            Route::get('/cash-sessions/{sessionId}/report', [CashSessionController::class, 'report']);
            Route::post('/cash-sessions/{sessionId}/close', [CashSessionController::class, 'close']);

            Route::get('/expenses', [ExpenseController::class, 'index']);
            Route::post('/expenses', [ExpenseController::class, 'store']);
            Route::delete('/expenses/{expenseId}', [ExpenseController::class, 'destroy']);

            Route::get('/suppliers', [SupplierBillController::class, 'suppliers']);
            Route::post('/suppliers', [SupplierBillController::class, 'createSupplier']);
            Route::get('/suppliers/{supplierId}', [SupplierBillController::class, 'supplier']);
            Route::patch('/suppliers/{supplierId}', [SupplierBillController::class, 'updateSupplier']);
            Route::get('/supplier-credits', [SupplierBillController::class, 'credits']);
            Route::post('/supplier-bills/{billId}/credits', [SupplierBillController::class, 'applyCredit']);
            Route::get('/supplier-bills/totals', [SupplierBillController::class, 'totals']);
            Route::get('/supplier-bills/{billId}/balance', [SupplierBillController::class, 'paymentBalance']);
            Route::get('/supplier-bills', [SupplierBillController::class, 'bills']);
            Route::post('/supplier-bills', [SupplierBillController::class, 'createBill']);
            Route::post('/supplier-bills/{billId}/payments', [SupplierBillController::class, 'pay']);
            Route::post('/supplier-bills/{billId}/payments/{paymentId}/reverse', [SupplierBillController::class, 'reversePayment']);

            Route::get('/reports/daily', [ReportController::class, 'daily']);
            Route::get('/reports/daily.csv', [ReportController::class, 'dailyCsv']);
            Route::get('/reports/exceptions', [ReportController::class, 'exceptions']);
            Route::get('/reports/entries', [ReportController::class, 'entries']);
            Route::get('/reports/range', [ReportController::class, 'range']);
            Route::get('/reports/range.csv', [ReportController::class, 'rangeCsv']);
            Route::get('/reports/accountant.csv', [ReportController::class, 'accountantCsv']);

            Route::get('/customers/balances', [CustomerController::class, 'balances']);
            Route::get('/customers/total-outstanding', [CustomerController::class, 'total']);
            Route::get('/customers', [CustomerController::class, 'index']);
            Route::post('/customers', [CustomerController::class, 'store']);
            Route::get('/customers/{customerId}', [CustomerController::class, 'show']);
            Route::patch('/customers/{customerId}', [CustomerController::class, 'update']);
            Route::post('/customers/{customerId}/archive', [CustomerController::class, 'archive']);
            Route::post('/customers/{customerId}/restore', [CustomerController::class, 'restore']);
            Route::get('/customers/{customerId}/statement/{section}', [CustomerController::class, 'statement']);
            Route::get('/customers/{customerId}/debts', [CustomerController::class, 'history']);
            Route::post('/customers/{customerId}/opening-balance', [CustomerPaymentController::class, 'opening']);
            Route::post('/customers/{customerId}/payments', [CustomerPaymentController::class, 'payment']);
            Route::post('/customers/{customerId}/payments/{movementId}/reprints', [CustomerPaymentController::class, 'reprint']);
            Route::post('/customers/{customerId}/payments/{movementId}/reserve-return', [CollectionReturnController::class, 'reserve']);
            Route::post('/customers/{customerId}/payments/{movementId}/reverse', [CustomerPaymentController::class, 'reverse']);

            Route::get('/orders.csv', [OrderController::class, 'csv']);
            Route::get('/orders', [OrderController::class, 'index']);
            Route::post('/orders', [OrderController::class, 'store']);
            Route::post('/orders/refunds/quote', [OrderController::class, 'quote']);
            Route::post('/orders/refunds', [OrderController::class, 'refund']);
            Route::get('/orders/checkout-result', [OrderController::class, 'checkoutResult']);
            Route::post('/orders/checkout-result', [OrderController::class, 'checkoutResult']);
            Route::get('/orders/{orderId}', [OrderController::class, 'show']);
            Route::get('/orders/{orderId}/refunded-by-item', [OrderController::class, 'refundedByItem']);
            Route::post('/orders/{orderId}/void', [OrderController::class, 'void']);
            Route::post('/orders/{orderId}/reprints', [OrderController::class, 'recordReprint']);

            Route::get('/held-orders', [HeldOrderController::class, 'index']);
            Route::post('/held-orders', [HeldOrderController::class, 'store']);
            Route::get('/held-orders/{heldOrderId}', [HeldOrderController::class, 'show']);
            Route::post('/held-orders/{heldOrderId}/claim', [HeldOrderClaimController::class, 'claim']);
            Route::post('/held-orders/{heldOrderId}/release', [HeldOrderClaimController::class, 'release']);
            Route::post('/held-orders/{heldOrderId}/cancel', [HeldOrderController::class, 'cancel']);
        });
    });
});
