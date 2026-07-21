<?php

namespace Database\Factories;

use App\Models\Tenant;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Facades\Hash;

/**
 * @extends Factory<User>
 */
class UserFactory extends Factory
{
    /**
     * The current password being used by the factory.
     */
    protected static ?string $password;

    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'tenant_id' => Tenant::query()->firstOrCreate(
                ['company_code' => fake()->unique()->slug(2)],
                ['name' => fake()->company(), 'owner_name' => fake()->name(), 'owner_email' => fake()->unique()->safeEmail()],
            )->id,
            'name' => fake()->name(),
            'username' => fake()->unique()->userName(),
            'email' => fake()->safeEmail(),
            'password' => static::$password ??= Hash::make('password'),
            'active' => true,
        ];
    }

    /**
     * Indicate that the model's email address should be unverified.
     */
    public function unverified(): static
    {
        return $this->state(fn (array $attributes) => [
            'email' => null,
        ]);
    }
}
