<?php

namespace App\Support;

use App\Models\ModifierGroup;
use Illuminate\Validation\ValidationException;

final class ModifierRules
{
    public static function limits(ModifierGroup $group): array
    {
        return [
            max($group->required ? 1 : 0, $group->min_select ?? 0),
            $group->selection_type === 'single' ? 1 : $group->max_select,
        ];
    }

    public static function check(ModifierGroup $group, int $available): void
    {
        [$min, $max] = self::limits($group);
        if ($available < $min || ($max !== null && $min > $max) ||
            ($group->selection_type === 'single' && ($group->max_select ?? 1) !== 1)) {
            throw ValidationException::withMessages(['options' => ['Provide enough options to satisfy the selection limits.']]);
        }
    }
}
