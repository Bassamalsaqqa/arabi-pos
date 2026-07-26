<?php

namespace App\Console\Commands;

use App\Models\PlatformAdmin;
use App\Support\PasswordPolicy;
use Illuminate\Console\Command;

class BootstrapPlatformAdmin extends Command
{
    protected $signature = 'app:bootstrap-admin {email} {--name=Platform Admin} {--password=}';

    protected $description = 'Create or update the initial platform administrator';

    public function handle(PasswordPolicy $policy): int
    {
        $minimum = $policy->minimum();
        $password = $this->option('password') ?: $this->secret("Password (minimum {$minimum} characters)");
        if (! is_string($password) || strlen($password) < $minimum) {
            $this->error("Password must contain at least {$minimum} characters.");

            return self::FAILURE;
        }

        $admin = PlatformAdmin::updateOrCreate(
            ['email' => mb_strtolower(trim($this->argument('email')))],
            ['name' => $this->option('name'), 'password' => $password, 'active' => true],
        );
        $admin->tokens()->delete();
        $this->info('Platform administrator is ready. Existing tokens were revoked.');

        return self::SUCCESS;
    }
}
