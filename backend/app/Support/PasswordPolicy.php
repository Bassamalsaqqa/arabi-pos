<?php

namespace App\Support;

use App\Models\PlatformSetting;

class PasswordPolicy
{
    public const DEFAULT_MINIMUM = 6;

    /** Serialize new credential and trial checks with policy changes. */
    public function lockForUpdate(): PlatformSetting
    {
        PlatformSetting::insertOrIgnore([
            'key' => 'security.password', 'value' => json_encode(['minimumLength' => self::DEFAULT_MINIMUM]),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return PlatformSetting::whereKey('security.password')->lockForUpdate()->firstOrFail();
    }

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
