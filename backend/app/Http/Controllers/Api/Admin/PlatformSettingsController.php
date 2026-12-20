<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformSetting;
use App\Support\PasswordPolicy;
use App\Support\PlatformAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class PlatformSettingsController extends Controller
{
    public function show(PasswordPolicy $policy): JsonResponse
    {
        return response()->json(['data' => $this->values($policy)])->header('Cache-Control', 'private, no-store');
    }

    private function values(PasswordPolicy $policy): array
    {
        $trial = PlatformSetting::where('key', 'billing.trial')->value('value');
        $values = [
            'minimumPasswordLength' => $policy->minimum(),
            'trialDurationDays' => min(90, max(1, (int) ($trial['durationDays'] ?? 14))),
        ];

        return $values + ['revision' => hash('sha256', json_encode($values, JSON_THROW_ON_ERROR))];
    }

    public function update(Request $request, PasswordPolicy $policy): JsonResponse
    {
        PlatformAction::record($request, 'platform.security.updated', 'platform_setting', function () use ($request, $policy) {
            $data = $request->validate([
                'minimumPasswordLength' => ['required', 'integer', 'min:6', 'max:64'],
                'trialDurationDays' => ['sometimes', 'integer', 'min:1', 'max:90'],
                'revision' => ['sometimes', 'string', 'size:64'],
            ]);
            PlatformSetting::insertOrIgnore([
                'key' => 'security.password', 'value' => json_encode(['minimumLength' => PasswordPolicy::DEFAULT_MINIMUM]),
                'created_at' => now(), 'updated_at' => now(),
            ]);
            $security = PlatformSetting::whereKey('security.password')->lockForUpdate()->firstOrFail();
            $before = $this->values($policy);
            if (isset($data['revision']) && ! hash_equals($before['revision'], $data['revision'])) {
                throw ValidationException::withMessages(['revision' => ['Platform settings changed. Reload before editing.']]);
            }
            $security->update([
                'value' => ['minimumLength' => (int) $data['minimumPasswordLength']],
            ]);
            if (isset($data['trialDurationDays'])) {
                PlatformSetting::updateOrCreate(['key' => 'billing.trial'], ['value' => ['durationDays' => (int) $data['trialDurationDays']]]);
            }

            return ['target' => 'security.password', 'before' => $before, 'after' => $this->values($policy)];
        });

        return $this->show($policy);
    }
}
