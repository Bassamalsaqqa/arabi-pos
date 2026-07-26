<?php

namespace App\Support;

use App\Models\PlatformSetting;

class PasswordPolicy
{
    public const DEFAULT_MINIMUM = 6;

    public function minimum(): int
    {
        $value = PlatformSetting::query()->find('security.password')?->value['minimumLength'] ?? self::DEFAULT_MINIMUM;

        return min(64, max(6, (int) $value));
    }

    public function rule(): string
    {
        return 'min:'.$this->minimum();
    }
}
