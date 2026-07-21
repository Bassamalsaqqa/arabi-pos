<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class SeedDevelopmentAccountsTest extends TestCase
{
    use RefreshDatabase;

    public function test_it_creates_documented_development_accounts_idempotently(): void
    {
        $this->artisan('app:seed-dev')->assertSuccessful();
        $this->artisan('app:seed-dev')->assertSuccessful();

        $this->assertDatabaseCount('platform_admins', 1);
        $this->assertDatabaseCount('tenants', 1);
        $this->assertDatabaseCount('stores', 1);
        $this->assertDatabaseCount('users', 1);
        $this->assertDatabaseCount('store_user', 1);
        $this->assertDatabaseCount('categories', 3);
        $this->assertDatabaseCount('products', 4);

        $this->postJson('/api/v1/admin/auth/login', [
            'email' => 'admin@palsync.test',
            'password' => 'admin123',
        ])->assertOk();

        $this->postJson('/api/v1/auth/login', [
            'companyCode' => 'demo-shop',
            'username' => 'owner',
            'password' => 'owner123',
        ])->assertOk();
    }
}
