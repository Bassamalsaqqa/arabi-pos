<?php

namespace Tests\Feature;

use Tests\TestCase;

class HealthEndpointTest extends TestCase
{
    public function test_health_endpoint_returns_versioned_json_contract(): void
    {
        $response = $this->getJson('/api/v1/health');

        $response
            ->assertOk()
            ->assertHeader('content-type', 'application/json')
            ->assertHeader('x-ratelimit-limit', '180')
            ->assertJsonPath('data.status', 'ok')
            ->assertJsonPath('data.database', 'ok')
            ->assertJsonPath('data.service', 'arabi-pos-api')
            ->assertJsonPath('data.version', 1)
            ->assertJsonStructure(['data' => ['status', 'database', 'service', 'version', 'timestamp']]);
    }

    public function test_unknown_api_route_returns_json_not_html(): void
    {
        $this->getJson('/api/v1/not-a-route')
            ->assertNotFound()
            ->assertHeader('content-type', 'application/json');
    }

    public function test_protected_api_route_returns_json_unauthenticated_error(): void
    {
        $this->getJson('/api/v1/inventory-transfers')
            ->assertUnauthorized()
            ->assertJsonPath('message', 'Unauthenticated.');
    }

    public function test_login_is_rate_limited_with_a_json_error(): void
    {
        $credentials = [];

        foreach (range(1, 5) as $attempt) {
            $this->postJson('/api/v1/auth/login', $credentials)->assertUnprocessable();
        }

        $this->postJson('/api/v1/auth/login', $credentials)
            ->assertTooManyRequests()
            ->assertJsonPath('error.code', 'rate_limited');
    }
}
