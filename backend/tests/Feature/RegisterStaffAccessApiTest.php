<?php

namespace Tests\Feature;

use App\Models\BusinessAuditLog;
use App\Models\Category;
use App\Models\Product;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\StoreDefaults;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class RegisterStaffAccessApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_supervisor_matches_a_disabled_cashiers_original_receipt_or_confirms_returned_tender_once(): void
    {
        [$store, $owner, $token, $manager, $cashier, $product] = $this->fixture();
        $sessionId = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $cashierToken = $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'register-shop', 'username' => $cashier->username, 'password' => 'password123',
        ])->assertOk()->json('data.token');
        $path = '/api/v1/cash-sessions/recoveries';
        $input = ['key' => 'device.sale', 'kind' => 'sale', 'cashSessionId' => $sessionId,
            'cashierId' => $cashier->id, 'registerId' => null];
        $this->postJson($path.'/inspect', $input)->assertOk()->assertJsonPath('data.status', 'active');
        Auth::forgetGuards();
        $this->withToken($cashierToken)->postJson($path.'/inspect', $input)->assertForbidden();
        $this->postJson($path, $input)->assertForbidden();
        $sale = $this->withHeader('Idempotency-Key', $input['key'])->postJson('/api/v1/orders', [
            'cashSessionId' => $sessionId, 'items' => [['productId' => $product->id, 'quantity' => 1]],
            'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]],
        ])->assertCreated()->json('data');
        $this->assertEquals(0, $sale['payments'][0]['changeAmount']);
        $hold = $this->withHeader('Idempotency-Key', 'ticket-2')->postJson('/api/v1/held-orders', [
            'paymentMethod' => 'card', 'items' => [['productId' => $product->id, 'quantity' => 1]],
        ])->assertCreated()->json('data');
        Auth::forgetGuards();
        $this->withToken($token)->withHeader('Idempotency-Key', 'disable')->patchJson('/api/v1/users/'.$cashier->id, ['active' => false])->assertOk();
        $this->assertSame(0, $cashier->tokens()->count());
        $this->postJson($path.'/inspect', $input)->assertOk()->assertJsonPath('data.status', 'posted')
            ->assertJsonPath('data.number', $sale['receiptNumber'])->assertJsonPath('data.total', 10)
            ->assertJsonMissingPath('data.items');
        $this->postJson($path.'/inspect', ['cashierId' => (string) str()->ulid()] + $input)->assertNotFound();
        $this->postJson($path.'/inspect', ['registerId' => (string) str()->ulid()] + $input)->assertNotFound();
        $review = ['reason' => 'Checked the ticket against the drawer', 'verified' => true, 'status' => 'posted',
            'observed' => [['method' => 'cash', 'amount' => 10]]];
        $this->withHeader('Idempotency-Key', 'confirm-1')->postJson($path, ['status' => 'unposted'] + $review + $input)->assertUnprocessable();
        $this->postJson($path, ['verified' => false] + $review + $input)->assertUnprocessable();
        $this->postJson($path, $review + $input)->assertOk();
        $this->postJson($path, $review + $input)->assertOk();
        $this->postJson($path, ['reason' => 'Edited'] + $review + $input)->assertUnprocessable();
        $this->withHeader('Idempotency-Key', 'confirm-1-other-tab')->postJson($path, $review + $input)->assertUnprocessable();
        $audit = BusinessAuditLog::where('action', 'ticket.reconciled')->sole();
        $this->postJson($path.'/inspect', $input)->assertOk()->assertJsonPath('data.resolutionId', $audit->id);
        $this->assertSame($owner->id, $audit->user_id);
        $this->assertSame($cashier->id, $audit->target_id);
        $this->assertSame($sale['id'], $audit->metadata['documentId']);
        $this->assertSame($cashier->id, $store->orders()->sole()->cashier_id);
        $this->assertFalse($cashier->refresh()->active);
        $unposted = ['key' => 'device.unsent'] + $input;
        $this->postJson($path.'/inspect', $unposted)->assertOk()->assertJsonPath('data.status', 'unposted');
        $this->withHeader('Idempotency-Key', 'confirm-2')->postJson($path, ['status' => 'unposted'] + $review + $unposted)->assertOk();
        $held = ['key' => 'ticket-2', 'kind' => 'hold', 'cashSessionId' => null] + $input;
        $this->postJson($path.'/inspect', $held)->assertOk()->assertJsonPath('data.status', 'held')->assertJsonPath('data.number', $hold['ticketLabel']);
        $this->withHeader('Idempotency-Key', 'confirm-3')->postJson($path, ['status' => 'held', 'observed' => []] + $review + $held)->assertOk();
        $this->withHeader('Idempotency-Key', 'confirm-4')->postJson($path, ['cashierId' => $manager->id] + $review + $unposted)->assertUnprocessable();
        $this->assertSame(3, BusinessAuditLog::where('action', 'ticket.reconciled')->count());
        $this->getJson('/api/v1/cash-sessions/'.$sessionId.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 10);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('held_orders', 1);
    }

    public function test_reactivation_cannot_post_a_reconciled_ticket_after_a_lost_review_response(): void
    {
        [$store, , $token, , $cashier, $product] = $this->fixture();
        $product->update(['track_stock' => true, 'stock_qty' => 5]);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data.id');
        $path = '/api/v1/cash-sessions/recoveries';
        $this->withHeader('Idempotency-Key', 'disable')->patchJson('/api/v1/users/'.$cashier->id, ['active' => false])->assertOk();
        $resolutions = [];
        foreach (['sale', 'hold'] as $kind) {
            $input = ['key' => 'device.'.$kind, 'kind' => $kind, 'cashierId' => $cashier->id,
                'cashSessionId' => $kind === 'sale' ? $session : null, 'registerId' => null];
            $review = ['status' => 'unposted', 'reason' => 'Tender returned', 'verified' => true,
                'observed' => $kind === 'sale' ? [['method' => 'cash', 'amount' => 10]] : []];
            $id = $this->withHeader('Idempotency-Key', 'decision.'.$kind)->postJson($path, $input + $review)->assertOk()->json('data.resolutionId');
            $resolutions[] = [$input, $id];
        }
        $this->withHeader('Idempotency-Key', 'enable')->patchJson('/api/v1/users/'.$cashier->id, ['active' => true])->assertOk();
        $signedIn = $this->postJson('/api/v1/staff/switch', ['userId' => $cashier->id, 'pin' => '2468'])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->flushHeaders();
        $items = [['productId' => $product->id, 'quantity' => 1]];
        $sale = ['items' => $items, 'cashSessionId' => $session, 'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10]]];
        $this->withToken($signedIn)->withHeader('Idempotency-Key', 'device.sale')->getJson('/api/v1/orders/checkout-result?cashSessionId='.$session)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->postJson('/api/v1/orders', $sale)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->withHeader('Idempotency-Key', 'device.hold')->postJson('/api/v1/held-orders', ['items' => $items, 'paymentMethod' => 'cash'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['reconciled']]]);
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseCount('held_orders', 0);
        $this->assertEquals(5, $product->refresh()->stock_qty);
        $this->getJson('/api/v1/cash-sessions/'.$session.'/stats')->assertOk()->assertJsonPath('data.expectedCash', 100);
        $owner = $this->postJson('/api/v1/auth/login', ['companyCode' => 'register-shop', 'username' => 'owner', 'password' => 'password123'])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->withToken($owner);
        foreach ($resolutions as [$input, $id]) {
            $this->postJson($path.'/inspect', array_reverse($input, true))->assertOk()
                ->assertJsonPath('data.resolutionId', $id)->assertJsonPath('data.status', 'unposted');
        }
        $this->postJson($path.'/inspect', ['key' => 'new'] + $resolutions[0][0])->assertOk()->assertJsonPath('data.status', 'active');
        $this->withHeader('Idempotency-Key', 'device.sale')->postJson('/api/v1/orders', $sale)->assertCreated();
        $this->postJson($path.'/inspect', $resolutions[0][0])->assertOk()->assertJsonPath('data.status', 'unposted')
            ->assertJsonPath('data.resolutionId', $resolutions[0][1])->assertJsonPath('data.number', null);
    }

    public function test_blind_close_approval_must_be_renewed_if_cash_moves_before_closing(): void
    {
        [$store, , $token, $manager, $cashier, $product] = $this->fixture();
        $settings = $store->settings;
        $settings['cashControl']['blindClose'] = true;
        $settings['cashControl']['varianceApprovalThreshold'] = 0;
        $store->update(['settings' => $settings]);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'open')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 100])->assertCreated()->json('data.id');
        $signedIn = $this->postJson('/api/v1/staff/switch', ['userId' => $cashier->id, 'pin' => '2468'])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->flushHeaders();
        $this->withToken($signedIn);
        $body = ['review' => $this->drawerReview($session), 'closingAmount' => 90, 'varianceReason' => 'Recounted by manager'];
        $path = 'cash-sessions/'.$session.'/close';
        $approve = fn (array $body) => $this->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'cash.adjust',
            'operation' => ['path' => $path, 'body' => $body],
        ])->assertCreated()->assertJsonMissingPath('data.expectedCash')->assertJsonMissingPath('data.difference')->json('data.token');
        $grant = $approve($body);
        $this->withHeader('Idempotency-Key', 'movement')->postJson('/api/v1/orders', [
            'items' => [['productId' => $product->id, 'quantity' => 5]], 'cashSessionId' => $session,
            'payments' => [['method' => 'cash', 'amount' => 50, 'tenderedAmount' => 50]],
        ])->assertCreated();
        $this->withHeader('X-Approval-Token', $grant)->postJson('/api/v1/'.$path, $body)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['review']]]);
        $this->getJson('/api/v1/cash-sessions/'.$session.'/stats')->assertOk()->assertJsonPath('data.expectedCash', null);
        $this->assertSame('open', $store->cashSessions()->sole()->status);
        $this->assertSame(0, BusinessAuditLog::where('action', 'approval.used')->count());
        $this->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'cash.adjust',
            'operation' => ['path' => $path, 'body' => $body],
        ])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['review']]]);
        $body['review'] = $this->drawerReview($session);
        $this->withHeader('X-Approval-Token', $grant)->postJson('/api/v1/'.$path, $body)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->withHeader('X-Approval-Token', $approve($body))->postJson('/api/v1/'.$path, $body)->assertOk()
            ->assertJsonPath('data.expectedCash', 150)->assertJsonPath('data.difference', -60);
        $this->assertSame(1, BusinessAuditLog::where('action', 'approval.used')->count());
    }

    public function test_staff_pin_is_hashed_and_never_returned(): void
    {
        [$store, , $ownerToken] = $this->fixture();
        $created = $this->withToken($ownerToken)->postJson('/api/v1/users', [
            'name' => 'Second Cashier', 'username' => 'cashier-two',
            'password' => 'password123', 'role' => 'cashier', 'pin' => '9876',
        ])->assertCreated()
            ->assertJsonPath('data.pinConfigured', true)
            ->assertJsonMissing(['pin'])
            ->json('data');

        $member = $store->users()->whereKey($created['id'])->firstOrFail();
        $this->assertNotSame('9876', $member->pivot->pin);
        $this->assertTrue(Hash::check('9876', $member->pivot->pin));
        $this->getJson('/api/v1/staff/pin-users')->assertOk()
            ->assertJsonFragment(['id' => $member->id, 'username' => 'cashier-two'])->assertJsonMissing(['pin' => '9876']);
    }

    public function test_register_retries_return_one_device_and_one_audited_change(): void
    {
        [$store, , $ownerToken] = $this->fixture();
        $create = ['name' => 'North', 'code' => 'n-01'];
        $this->withToken($ownerToken)->withHeader('Idempotency-Key', 'north');
        $id = $this->postJson('/api/v1/registers', $create)->assertCreated()->json('data.id');
        $this->postJson('/api/v1/registers', $create)->assertCreated()->assertJsonPath('data.id', $id);
        $this->assertSame(1, $store->registers()->count());
        $this->withHeader('Idempotency-Key', 'disable')->patchJson('/api/v1/registers/'.$id, ['active' => false])->assertOk();
        $this->patchJson('/api/v1/registers/'.$id, ['active' => false])->assertOk();
        $this->patchJson('/api/v1/registers/'.$id, ['active' => true])->assertUnprocessable();
        $this->assertSame(1, BusinessAuditLog::where('action', 'register.updated')->count());
    }

    public function test_owner_manages_registers_and_pos_requires_selection_once_configured(): void
    {
        [$store, $owner, $ownerToken, , , $product] = $this->fixture();

        $register = $this->withToken($ownerToken)->postJson('/api/v1/registers', [
            'name' => 'Front counter', 'code' => 'pos-1',
        ])->assertCreated()
            ->assertJsonPath('data.code', 'POS-1')
            ->json('data');

        $this->withToken($ownerToken)->getJson('/api/v1/registers')->assertOk()
            ->assertJsonPath('data.0.id', $register['id'])->assertJsonPath('data.0.code', 'POS-1');
        $this->withToken($ownerToken)->postJson('/api/v1/held-orders', [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'discount' => 0, 'paymentMethod' => 'cash',
        ])->assertUnprocessable()
            ->assertJsonPath('error.fields.register.0', 'An active register must be selected before using POS operations.');

        $this->withToken($ownerToken)->postJson('/api/v1/registers/select', [
            'registerId' => $register['id'],
        ])->assertOk()->assertJsonPath('data.name', 'Front counter');

        $this->withToken($ownerToken)->getJson('/api/v1/auth/me')
            ->assertOk()->assertJsonPath('data.register.id', $register['id']);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'user_id' => $owner->id,
            'action' => 'register.selected', 'target_id' => $register['id'],
        ]);
    }

    public function test_demotion_takes_effect_on_the_next_store_request(): void
    {
        [$store, $owner, $token] = $this->fixture();
        $store->users()->updateExistingPivot($owner->id, ['role' => 'cashier']);
        $this->withToken($token)->postJson('/api/v1/registers', ['name' => 'Front', 'code' => 'TILL'])->assertForbidden();
        $this->assertDatabaseCount('registers', 0);
    }

    public function test_register_check_rejects_a_stale_device_and_a_fresh_token_does_not_bypass_disabled_registers(): void
    {
        [$store, , $token] = $this->fixture();
        $register = $this->registerAndSelect($token);
        $this->withToken($token)->patchJson("/api/v1/registers/$register", ['active' => false])->assertOk();
        $this->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $this->flushHeaders();
        Auth::forgetGuards();
        $fresh = $this->postJson('/api/v1/auth/login', ['companyCode' => 'register-shop', 'username' => 'owner', 'password' => 'password123'])->json('data.token');
        $this->withToken($fresh)->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $this->assertDatabaseCount('cash_sessions', 0);
    }

    public function test_checkout_and_hold_refuse_an_earlier_selected_register_after_a_lost_selection_response(): void
    {
        [$store, , $token, , , $product] = $this->fixture();
        $first = $this->registerAndSelect($token);
        $session = $this->withToken($token)->withHeader('Idempotency-Key', (string) str()->ulid())
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $second = $store->registers()->create(['name' => 'Side counter', 'code' => 'POS-2', 'active' => true]);
        $this->postJson('/api/v1/registers/select', ['registerId' => $second->id])->assertOk();
        $ticket = ['items' => [['productId' => $product->id, 'quantity' => 1]], 'expectedRegisterId' => $first];
        $sale = $ticket + ['cashSessionId' => $session, 'payments' => [['method' => 'cash', 'amount' => 10, 'tenderedAmount' => 10, 'changeAmount' => 0]]];
        $this->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/orders', $sale)
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $this->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/held-orders', $ticket + ['paymentMethod' => 'cash'])
            ->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['register']]]);
        $this->assertDatabaseCount('held_orders', 0);
        $this->assertDatabaseCount('orders', 0);
        $sale['expectedRegisterId'] = $second->id;
        $this->withHeader('Idempotency-Key', (string) str()->ulid())->postJson('/api/v1/orders', $sale)
            ->assertCreated()->assertJsonPath('data.registerId', $second->id);
    }

    public function test_pin_switch_rotates_token_and_rebinds_register_and_role(): void
    {
        [$store, , $ownerToken, , $cashier] = $this->fixture();
        $registerId = $this->registerAndSelect($ownerToken);

        $switched = $this->withToken($ownerToken)->postJson('/api/v1/staff/switch', [
            'userId' => $cashier->id, 'pin' => '2468',
        ])->assertOk()
            ->assertJsonPath('data.user.id', $cashier->id)
            ->assertJsonPath('data.user.role', 'cashier')
            ->assertJsonPath('data.register.id', $registerId)
            ->assertJsonMissing(['pos.discount'])
            ->json('data');

        Auth::forgetGuards();
        $this->flushHeaders();
        $this->withToken($ownerToken)->getJson('/api/v1/auth/me')->assertUnauthorized();
        Auth::forgetGuards();
        $this->flushHeaders();
        $this->withToken($switched['token'])->getJson('/api/v1/auth/me')
            ->assertOk()->assertJsonPath('data.user.id', $cashier->id);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'user_id' => $cashier->id,
            'action' => 'staff.switched',
        ]);
    }

    public function test_grant_cannot_outlive_a_managers_permission_or_move_to_another_register(): void
    {
        [$store, , $token, $manager, $cashier, $product] = $this->fixture();
        $cashierToken = $this->withToken($token)->postJson('/api/v1/staff/switch', [
            'userId' => $cashier->id, 'pin' => '2468',
        ])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->flushHeaders();
        $payload = [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'], 'paymentMethod' => 'cash',
        ];
        $grant = $this->withToken($cashierToken)->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'pos.discount',
            'operation' => ['path' => 'held-orders', 'body' => $payload, 'total' => 8, 'discount' => 2],
        ])->assertCreated()->json('data.token');
        $this->withHeader('X-Approval-Token', $grant)->withHeader('Idempotency-Key', 'stale-grant');
        $manager->update(['active' => false]);
        $this->postJson('/api/v1/held-orders', $payload)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $manager->update(['active' => true]);
        $register = $store->registers()->create(['name' => 'Front', 'code' => 'FR1', 'active' => true]);
        $this->postJson('/api/v1/registers/select', ['registerId' => $register->id])->assertOk();
        $this->postJson('/api/v1/held-orders', $payload)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        $this->assertDatabaseCount('held_orders', 0);
    }

    public function test_drawer_grant_is_bound_to_the_session_reason_direction_and_amount(): void
    {
        [, , $token, $manager, $cashier] = $this->fixture();
        $session = $this->withToken($token)->withHeader('Idempotency-Key', 'float')->postJson('/api/v1/cash-sessions', ['openingFloat' => 50])->assertCreated()->json('data.id');
        $cashierToken = $this->postJson('/api/v1/staff/switch', ['userId' => $cashier->id, 'pin' => '2468'])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->flushHeaders();
        $body = ['amount' => 5, 'type' => 'correction', 'direction' => 'out', 'reasonCode' => 'Cash recount'];
        $path = 'cash-sessions/'.$session.'/events';
        $grant = $this->withToken($cashierToken)->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'cash.adjust', 'operation' => compact('path', 'body'),
        ])->assertCreated()->json('data.token');
        $this->withHeader('X-Approval-Token', $grant)->withHeader('Idempotency-Key', 'correct');
        foreach ([['amount' => 15], ['direction' => 'in'], ['reasonCode' => 'Unrelated']] as $change) {
            $this->postJson('/api/v1/'.$path, $change + $body)->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['approval']]]);
        }
        $this->postJson('/api/v1/'.$path, array_reverse($body, true))->assertCreated();
        $this->postJson('/api/v1/'.$path, $body)->assertOk();
        $this->assertSame(1, BusinessAuditLog::where('action', 'approval.used')->count());
    }

    #[TestWith(['debt'])]
    #[TestWith(['store_credit'])]
    public function test_a_lost_discounted_account_sale_can_use_a_fresh_grant_on_the_same_key(string $method): void
    {
        [$store, , $token, $manager, $cashier, $product] = $this->fixture();
        $drawer = $this->withToken($token)->withHeader('Idempotency-Key', 'drawer')
            ->postJson('/api/v1/cash-sessions', ['openingFloat' => 0])->assertCreated()->json('data.id');
        $buyer = $store->customers()->create(['name' => 'Buyer', 'total_debt' => 0, 'store_credit_balance' => 12]);
        $cashierToken = $this->postJson('/api/v1/staff/switch', [
            'userId' => $cashier->id, 'pin' => '2468',
        ])->assertOk()->json('data.token');
        Auth::forgetGuards();
        $this->flushHeaders();
        $this->withToken($cashierToken);
        $body = [
            'expectedRegisterId' => null, 'cashSessionId' => $drawer, 'customerId' => $buyer->id,
            'items' => [['productId' => $product->id, 'expectedUnitPrice' => 10, 'quantity' => 1, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'percentage', 'value' => 20, 'reasonCode' => 'promotion'],
            'payments' => [['method' => $method, 'amount' => 8, 'customerId' => $buyer->id]],
        ];
        $key = ['Idempotency-Key' => 'saved-sale'];
        $retry = $key + ['X-Checkout-Recovery' => $store->id.'/'.$cashier->id];
        $this->postJson('/api/v1/orders', $body, $retry)->assertUnprocessable()->assertJsonValidationErrors('approval', 'error.fields');
        $this->assertDatabaseCount('orders', 0);
        $this->assertDatabaseMissing('business_audit_logs', ['action' => 'checkout.rejected']);
        $grant = $this->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'pos.discount',
            'operation' => ['path' => 'orders', 'body' => $body, 'total' => 8, 'discount' => 2],
        ])->assertCreated()->json('data.token');
        $id = $this->postJson('/api/v1/orders', $body, $retry + ['X-Approval-Token' => $grant])->assertCreated()->json('data.id');
        $this->postJson('/api/v1/orders', $body, $key)->assertOk()->assertJsonPath('data.id', $id);
        $this->assertDatabaseCount('orders', 1);
        $this->assertDatabaseCount('payments', 1);
        $this->assertDatabaseHas('customers', ['id' => $buyer->id, 'total_debt' => $method === 'debt' ? 8 : 0,
            'store_credit_balance' => $method === 'store_credit' ? 4 : 12]);
    }

    public function test_manager_approval_is_bound_single_use_and_audited(): void
    {
        [$store, , $ownerToken, $manager, $cashier, $product] = $this->fixture();
        $registerId = $this->registerAndSelect($ownerToken);
        $cashierSession = $this->withToken($ownerToken)->postJson('/api/v1/staff/switch', [
            'userId' => $cashier->id, 'pin' => '2468',
        ])->assertOk()->json('data');
        $cashierToken = $cashierSession['token'];

        Auth::forgetGuards();
        $this->flushHeaders();
        $payload = [
            'items' => [['productId' => $product->id, 'quantity' => 1, 'modifiers' => []]],
            'orderDiscount' => ['type' => 'fixed', 'value' => 2, 'reasonCode' => 'promotion'],
            'paymentMethod' => 'cash',
        ];
        $grant = $this->withToken($cashierToken)->postJson('/api/v1/staff/approvals', [
            'approverUserId' => $manager->id, 'pin' => '1357', 'action' => 'pos.discount',
            'operation' => ['path' => 'held-orders', 'body' => $payload, 'total' => 8, 'discount' => 2],
        ])->assertCreated()->json('data');

        $this->withToken($cashierToken)->withHeader('X-Approval-Token', $grant['token'])
            ->withHeader('Idempotency-Key', 'hold-a')->postJson('/api/v1/held-orders', $payload)
            ->assertCreated()->assertJsonPath('data.discount', 2);
        Auth::forgetGuards();
        $this->flushHeaders();
        $this->withToken($cashierToken)->withHeader('X-Approval-Token', $grant['token'])
            ->withHeader('Idempotency-Key', 'hold-b')->postJson('/api/v1/held-orders', $payload)
            ->assertUnprocessable()
            ->assertJsonPath('error.fields.approval.0', 'Manager approval is invalid, expired, or already used.');

        $this->assertDatabaseHas('approval_grants', [
            'store_id' => $store->id, 'register_id' => $registerId,
            'requested_by_user_id' => $cashier->id, 'approved_by_user_id' => $manager->id,
            'action' => 'pos.discount',
        ]);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'action' => 'approval.granted', 'user_id' => $manager->id,
        ]);
        $this->assertDatabaseHas('business_audit_logs', [
            'store_id' => $store->id, 'action' => 'approval.used', 'user_id' => $cashier->id,
        ]);
    }

    private function registerAndSelect(string $token): string
    {
        $id = $this->withToken($token)->postJson('/api/v1/registers', [
            'name' => 'Front counter', 'code' => 'POS-1',
        ])->assertCreated()->json('data.id');
        $this->withToken($token)->postJson('/api/v1/registers/select', ['registerId' => $id])->assertOk();

        return $id;
    }

    /** @return array{Store, User, string, User, User, Product} */
    private function fixture(): array
    {
        $tenant = Tenant::create([
            'company_code' => 'register-shop', 'name' => 'Register Shop',
            'owner_name' => 'Owner', 'owner_email' => 'register@test.local',
            'plan' => 'trial', 'status' => 'active',
        ]);
        $store = Store::create(['tenant_id' => $tenant->id, 'name' => 'Store', 'currency' => 'ILS']);
        $settings = StoreDefaults::settings($store);
        $settings['operations']['permissionMode'] = 'manager_pin_optional';
        $store->update(['settings' => $settings]);

        $owner = $this->user($tenant, 'owner', 'Owner');
        $manager = $this->user($tenant, 'manager', 'Manager');
        $cashier = $this->user($tenant, 'cashier', 'Cashier');
        $store->users()->attach($owner->id, ['role' => 'owner', 'pin' => Hash::make('1111')]);
        $store->users()->attach($manager->id, ['role' => 'manager', 'pin' => Hash::make('1357')]);
        $store->users()->attach($cashier->id, ['role' => 'cashier', 'pin' => Hash::make('2468')]);

        $category = Category::create([
            'store_id' => $store->id, 'name' => 'Products', 'sort_order' => 0, 'active' => true,
        ]);
        $product = Product::create([
            'store_id' => $store->id, 'category_id' => $category->id,
            'name' => 'Coffee', 'price' => 10, 'cost' => 4, 'active' => true,
            'track_stock' => false, 'stock_qty' => 0, 'low_stock_threshold' => 0,
            'unit' => 'piece', 'product_type' => 'retail_item',
        ]);
        $token = $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'register-shop', 'username' => 'owner', 'password' => 'password123',
        ])->assertOk()->json('data.token');

        return [$store, $owner, $token, $manager, $cashier, $product];
    }

    private function user(Tenant $tenant, string $username, string $name): User
    {
        return User::create([
            'tenant_id' => $tenant->id, 'name' => $name,
            'username' => $username, 'password' => 'password123', 'active' => true,
        ]);
    }
}
