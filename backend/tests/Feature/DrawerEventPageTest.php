<?php

namespace Tests\Feature;

use App\Models\CashDrawerEvent;
use App\Models\CashSession;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\RoleAbilities;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

class DrawerEventPageTest extends TestCase
{
    use RefreshDatabase;

    private Store $shop;

    private User $owner;

    private CashSession $shift;

    private string $path;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeTime();
        $tenant = Tenant::create(['company_code' => 'drawer', 'name' => 'Shop', 'owner_name' => 'Owner',
            'owner_email' => 'owner@example.test', 'plan' => 'trial', 'status' => 'active']);
        $this->shop = Store::create(['tenant_id' => $tenant->id, 'name' => 'Shop', 'currency' => 'ILS']);
        $this->owner = $this->member('owner');
        $this->shift = $this->sessionFor($this->shop);
        $this->path = "/api/v1/cash-sessions/{$this->shift->id}";
    }

    private function member(string $role): User
    {
        $user = User::create(['tenant_id' => $this->shop->tenant_id, 'name' => ucfirst($role),
            'username' => $role, 'password' => 'fixture-only', 'active' => true]);
        $user->stores()->attach($this->shop->id, ['role' => $role]);

        return $user;
    }

    private function signIn(User $user, string $role): void
    {
        Auth::forgetGuards();
        $this->withToken($user->createToken('test', [...RoleAbilities::for($role), 'store:'.$this->shop->id])->plainTextToken);
    }

    private function sessionFor(Store $shop): CashSession
    {
        return $shop->cashSessions()->create(['opened_by_user_id' => $this->owner->id,
            'opened_at' => now(), 'opening_float' => 0, 'status' => 'open']);
    }

    private function event(int $number, int $second, bool $manual = true, ?CashSession $shift = null): string
    {
        $shift ??= $this->shift;

        return CashDrawerEvent::forceCreate([
            'id' => str_pad((string) $number, 26, '0', STR_PAD_LEFT), 'currency' => 'ILS',
            'cash_session_id' => $shift->id, 'store_id' => $shift->store_id, 'created_by_user_id' => $this->owner->id,
            'source_type' => $manual ? 'manual' : 'sale', 'source_id' => (string) str()->ulid(),
            'type' => $manual ? 'pay_in' : 'sale', 'amount' => 1, 'created_at' => now()->addSeconds($second),
        ])->id;
    }

    public function test_pages_use_timestamp_then_id_even_when_a_new_payment_arrives_and_filter_before_limiting(): void
    {
        $this->signIn($this->owner, 'owner');
        $manual = array_map(fn ($id) => $this->event($id, 2), range(27, 1));
        $old = $this->event(28, 1, false);
        $new = $this->event(29, 3, false);
        $url = $this->path.'/events';
        $first = $this->getJson($url.'?page=1')->assertOk()->assertJsonCount(25, 'data.rows')
            ->assertJsonPath('data.nextCursor', $manual[23])->json('data');
        $later = $this->event(30, 4, false);
        $last = $this->getJson($url.'?page=1&cursor='.$first['nextCursor'])->assertOk()
            ->assertJsonPath('data.nextCursor', null)->json('data.rows');
        $this->assertSame([$new, ...$manual, $old], array_column([...$first['rows'], ...$last], 'id'));

        $first = $this->getJson($url.'?page=1&manual=1')->assertOk()->assertJsonCount(25, 'data.rows')
            ->assertJsonPath('data.rows.0.createdByName', 'Owner')->assertJsonPath('data.nextCursor', $manual[24])->json('data');
        $last = $this->getJson($url.'?page=1&manual=1&cursor='.$first['nextCursor'])->assertOk()
            ->assertJsonPath('data.nextCursor', null)->json('data.rows');
        $this->assertSame($manual, array_column([...$first['rows'], ...$last], 'id'));

        $all = array_reverse([$later, $new, ...$manual, $old]);
        $this->assertSame($all, array_column($this->getJson($url)->assertOk()->json('data'), 'id'));
        $this->assertSame($manual, array_column($this->getJson($url.'?manual=1')->assertOk()->json('data'), 'id'));
        $this->shift->update(['status' => 'closed', 'closed_at' => now(), 'closing_snapshot' => ['movementCount' => count($all)]]);
        $this->getJson($url.'?page=1')->assertNotFound();
        $this->assertSame($all, array_column($this->getJson($this->path.'/report')->assertOk()->json('data.events'), 'id'));
    }

    public function test_pages_require_a_store_session_and_the_correct_ability_and_recheck_blind_close(): void
    {
        $url = $this->path.'/events?page=1';
        $manual = $this->event(1, 2);
        $this->event(2, 1, false);
        $this->getJson($url)->assertUnauthorized();
        $this->signIn($this->member('cashier'), 'cashier');
        $this->getJson($url)->assertForbidden();
        $this->getJson($url.'&manual=1')->assertOk()->assertJsonCount(1, 'data.rows')->assertJsonPath('data.rows.0.id', $manual);
        $this->signIn($this->member('manager'), 'manager');
        $this->getJson($url)->assertOk()->assertJsonCount(2, 'data.rows');
        $this->shop->update(['settings' => ['cashControl' => ['blindClose' => true]]]);
        $this->getJson($url.'&cursor='.$manual)->assertForbidden();
        $this->getJson($url.'&manual=1')->assertForbidden();
        $this->signIn($this->owner, 'owner');
        $this->getJson($url)->assertForbidden();
    }

    public function test_cursors_cannot_change_store_or_select_events_outside_the_filtered_query(): void
    {
        $this->signIn($this->owner, 'owner');
        $other = Store::create(['tenant_id' => $this->shop->tenant_id, 'name' => 'Other', 'currency' => 'ILS']);
        $shift = $this->sessionFor($other);
        $foreign = $this->event(1, 1, true, $shift);
        $sale = $this->event(2, 2, false);
        $url = $this->path.'/events';
        $this->getJson("/api/v1/cash-sessions/{$shift->id}/events?page=1&storeId={$other->id}")->assertNotFound();
        $this->getJson($url.'?page=1&storeId='.$other->id)->assertOk()->assertJsonCount(1, 'data.rows')->assertJsonPath('data.rows.0.id', $sale);
        $this->getJson($url.'?page=1&cursor='.$foreign)->assertNotFound();
        $this->getJson($url.'?page=1&manual=1&cursor='.$sale)->assertNotFound();
        $this->getJson($url.'?cursor='.$sale)->assertUnprocessable();
        $this->getJson($url.'?page=2')->assertUnprocessable();
        $this->getJson($url.'?page=1&cursor=invalid')->assertUnprocessable();
    }
}
