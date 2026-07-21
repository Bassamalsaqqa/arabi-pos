<?php

namespace App\Support;

final class RoleAbilities
{
    /** @return list<string> */
    public static function for(string $role): array
    {
        return match ($role) {
            'owner' => [
                'pos.sell', 'pos.discount', 'pos.refund', 'pos.void',
                'inventory.read', 'inventory.adjust', 'catalog.write',
                'expenses.write', 'bills.pay', 'reports.read',
                'users.manage', 'settings.manage',
            ],
            'manager' => [
                'pos.sell', 'pos.discount', 'pos.refund', 'pos.void',
                'inventory.read', 'inventory.adjust', 'catalog.write',
                'expenses.write', 'bills.pay', 'reports.read',
            ],
            'cashier' => ['pos.sell', 'inventory.read'],
            default => [],
        };
    }
}
