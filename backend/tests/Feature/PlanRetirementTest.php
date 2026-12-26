<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformPlan;
use App\Models\Tenant;
use App\Support\PlanEntitlements;
use App\Support\PlatformBillingService;
use App\Support\SubscriptionAccess;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class PlanRetirementTest extends TestCase
{
    use RefreshDatabase;

    private const PATH = '/api/v1/admin/plans/plan_pro';

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo(CarbonImmutable::parse('2028-01-15 08:00 UTC'));
        $this->token = $this->admin('first');
    }

    private function admin(string $name): string
    {
        return PlatformAdmin::create(['name' => $name, 'email' => $name.'@example.test', 'active' => true, 'password' => 'test-password'])
            ->createToken('test', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken;
    }

    private function company(string $code, string $plan = 'pro'): Tenant
    {
        return Tenant::create(['name' => $code, 'company_code' => $code, 'plan' => $plan, 'status' => 'active',
            'owner_name' => 'Private Owner', 'owner_email' => $code.'@example.test']);
    }

    private function review(): array
    {
        return $this->withToken($this->token)->getJson(self::PATH.'/retirement-impact')->assertOk()
            ->assertDontSee('@example.test')->assertDontSee('Private Owner')->json('data');
    }

    private function retire(?string $token = null, bool $confirmed = true): TestResponse
    {
        $body = ['revision' => 1, 'active' => false, 'reason' => 'Stop new assignments'];
        if ($token !== null) {
            $body['retirement'] = compact('token', 'confirmed');
        }

        return $this->withToken($this->token)->patchJson(self::PATH, $body, ['Idempotency-Key' => 'retire']);
    }

    private function rejected(TestResponse $response): void
    {
        $response->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['retirement']]]);
        $this->assertTrue(PlatformPlan::findOrFail('plan_pro')->active);
        $this->assertDatabaseMissing('platform_audit_logs', ['target_type' => 'plan', 'target_id' => 'plan_pro']);
    }

    public function test_second_admin_assignment_invalidates_empty_and_assigned_reviews(): void
    {
        $empty = $this->review();
        $this->assertSame([], $empty['companies']);
        $first = $this->company('first');
        $this->rejected($this->retire());
        $this->rejected($this->retire($empty['token']));
        $one = $this->review();
        $this->assertSame($first->id, $one['companies'][0]['id']);
        $this->rejected($this->retire($one['token'], false));
        $this->rejected($this->retire(str_repeat('0', 64)));

        $second = $this->company('second', 'basic');
        $sub = app(PlatformBillingService::class)->initialSubscription($second);
        $this->app['auth']->forgetGuards();
        $this->withToken($this->admin('second'))->postJson('/api/v1/admin/tenants/'.$second->id.'/change-plan', [
            'planId' => 'plan_pro', 'planRevision' => 1, 'billingInterval' => 'monthly', 'rate' => 99,
            'revision' => $sub->revision, 'reason' => 'Second admin assignment',
        ], ['Idempotency-Key' => 'assign'])->assertOk();
        $this->app['auth']->forgetGuards();
        $this->rejected($this->retire($one['token']));
        $two = $this->review();
        $this->assertCount(2, $two['companies']);
        $first->update(['plan' => 'basic']);
        $this->company('replacement');
        $this->rejected($this->retire($two['token']));
        $fresh = $this->review();
        $this->retire($fresh['token'])->assertOk()->assertJsonPath('data.active', false)
            ->assertJsonPath('data.limitsPolicy', 'advisory');
        $this->assertSame('full', SubscriptionAccess::for($second->fresh())['mode']);
        $this->assertFalse(PlanEntitlements::onlineMenu($second->fresh()));
        $this->assertSame('99.00', $sub->fresh()->rate);
    }

    public function test_access_changes_and_manual_deadline_crossing_require_new_consent_but_exact_retry_is_safe(): void
    {
        $shop = $this->company('legacy');
        $sub = app(PlatformBillingService::class)->initialSubscription($shop);
        $paid = $this->review();
        $sub->forceFill(['legacy_manual_access' => true, 'billing_interval' => null, 'rate' => null,
            'currency' => null, 'anchor_date' => null, 'current_period_ends_at' => now()->addHour()])->save();
        $this->rejected($this->retire($paid['token']));
        $before = $this->review();
        $this->assertSame('deadline', $before['companies'][0]['sales']);
        $this->travel(2)->hours();
        $this->rejected($this->retire($before['token']));
        $expired = $this->review();
        $this->assertSame('stop', $expired['companies'][0]['sales']);
        $this->assertTrue($expired['companies'][0]['menuStops']);
        $shop->update(['status' => 'suspended']);
        $this->rejected($this->retire($expired['token']));
        $shop->update(['status' => 'active']);
        $review = $this->review();
        $this->travel(1)->minute();
        $this->retire($review['token'])->assertOk()->assertJsonPath('data.revision', 2);
        $this->assertSame('restricted', SubscriptionAccess::for($shop->fresh())['mode']);
        $this->retire($review['token'])->assertOk()->assertJsonPath('data.revision', 2);
        $this->retire($before['token'])->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['idempotencyKey']]]);
        $this->assertDatabaseCount('platform_audit_logs', 1);
        $this->assertDatabaseCount('platform_subscriptions', 1);
    }

    public function test_the_review_is_bound_to_the_billing_admin_and_ignores_unrelated_contact_edits(): void
    {
        $shop = $this->company('shared');
        $review = $this->review();
        $this->app['auth']->forgetGuards();
        $this->token = $this->admin('other');
        $this->rejected($this->retire($review['token']));
        $own = $this->review();
        $shop->update(['owner_name' => 'New contact']);
        $this->retire($own['token'])->assertOk();
    }

    public function test_removed_assignment_invalidates_review_but_empty_plan_needs_no_consent(): void
    {
        $shop = $this->company('removed');
        $review = $this->review();
        $shop->update(['plan' => 'basic']);
        $this->rejected($this->retire($review['token']));
        $this->retire()->assertOk()->assertJsonPath('data.active', false);
    }
}
