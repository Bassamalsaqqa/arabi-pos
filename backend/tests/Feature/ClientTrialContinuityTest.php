<?php

namespace Tests\Feature;

use App\Models\PlatformAdmin;
use App\Models\PlatformAuditLog;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Tests\TestCase;

final class ClientTrialContinuityTest extends TestCase
{
    use RefreshDatabase;

    public function test_extending_one_expired_trial_restores_only_that_shop_until_hebron_midnight_without_charging(): void
    {
        // The autumn clock change falls inside these 14 local calendar days.
        $this->travelTo(CarbonImmutable::parse('2026-10-20 00:15', 'Asia/Hebron'));
        $admin = PlatformAdmin::create(['name' => 'Ops', 'email' => 'ops@example.test',
            'active' => true, 'password' => 'example-test'])
            ->createToken('ops', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken;
        $this->withToken($admin);
        $market = $this->trial('market');
        $cafe = $this->trial('cafe');
        $this->travelTo(CarbonImmutable::parse('2026-11-01 12:00', 'Asia/Hebron'));
        $control = $this->trial('blank');

        $expires = CarbonImmutable::parse('2026-11-03 00:15', 'Asia/Hebron');
        $this->travelTo($expires->subSecond());
        $subscription = fn (string $id) => $this->getJson("/api/v1/admin/tenants/$id/subscription")->assertOk();
        $id = $subscription($market)->assertJsonPath('data.access.reason', 'trial_ending')
            ->assertJsonPath('data.trialEndsAt', $expires->toISOString())->json('data.id');

        $this->travelTo($expires);
        $subscription($market)->assertJsonPath('data.access.reason', 'trial_expired');
        $other = $subscription($cafe)->assertJsonPath('data.access.reason', 'trial_expired')->json('data');
        $blank = $subscription($control)->assertJsonPath('data.access.mode', 'full')->json('data');

        $midnight = CarbonImmutable::parse('2026-11-05 00:00', 'Asia/Hebron');
        $extend = fn () => $this->postJson("/api/v1/admin/subscriptions/$id/extend", [
            'currentPeriodEndsAt' => '2026-11-05', 'revision' => 1, 'reason' => 'Extra practice time',
        ], ['Idempotency-Key' => 'market-extension']);
        $extend()->assertOk()->assertJsonPath('data.planId', 'plan_trial')
            ->assertJsonPath('data.status', 'trialing')->assertJsonPath('data.rate', 0)
            ->assertJsonPath('data.trialEndsAt', $midnight->toISOString())->assertJsonPath('data.billableFrom', null);
        $extend()->assertOk()->assertJsonPath('data.revision', 2);
        $this->assertSame($market, PlatformAuditLog::where('action', 'subscription.extended')->sole()->tenant_id);
        $this->assertSame($other, $subscription($cafe)->json('data'));
        $this->assertSame($blank, $subscription($control)->json('data'));

        Auth::forgetGuards();
        $this->flushHeaders();
        $this->travelTo($midnight->subSecond());
        $owner = $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'market', 'username' => 'owner', 'password' => 'market-password',
        ])->assertOk()->assertJsonPath('data.access.reason', 'trial_ending')->json('data.token');
        $this->withToken($owner);
        $drawer = $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'open'])
            ->assertCreated()->json('data.id');
        $this->travelTo($midnight);
        $this->getJson('/api/v1/auth/me')->assertOk()->assertJsonPath('data.access.reason', 'trial_expired');

        $lock = function () use ($admin, $market) {
            Auth::forgetGuards();

            return $this->withToken($admin)->patchJson("/api/v1/admin/tenants/$market", [
                'status' => 'suspended', 'reason' => 'Practice finished',
            ], ['Idempotency-Key' => 'lock-market']);
        };
        $lock()->assertUnprocessable()->assertJsonStructure(['error' => ['fields' => ['openShifts']]]);
        Auth::forgetGuards();
        $this->withToken($owner);
        $this->postJson("/api/v1/cash-sessions/$drawer/close", [
            'review' => $this->drawerReview($drawer), 'closingAmount' => 0,
        ])->assertOk();
        $this->postJson('/api/v1/cash-sessions', ['openingFloat' => 0], ['Idempotency-Key' => 'late'])
            ->assertConflict()->assertJsonPath('error.access.reason', 'trial_expired');
        $lock()->assertOk()->assertJsonPath('data.status', 'suspended');
        $this->assertDatabaseCount('platform_invoices', 0);
        $this->assertDatabaseCount('platform_invoice_events', 0);
    }

    private function trial(string $preset): string
    {
        return $this->postJson('/api/v1/admin/tenants', [
            'name' => ucfirst($preset), 'companyCode' => $preset, 'branchName' => 'Main', 'preset' => $preset,
            'isPractice' => $preset !== 'blank',
            'ownerName' => 'Owner', 'ownerUsername' => 'owner', 'ownerEmail' => "$preset@example.test",
            'ownerPassword' => "$preset-password", 'plan' => 'trial', 'status' => 'trial',
            'expectedTrialDurationDays' => 14, 'planRevision' => 1, 'rate' => 0, 'currency' => 'ILS',
        ], ['Idempotency-Key' => "create-$preset"])->assertCreated()->json('data.tenant.id');
    }
}
