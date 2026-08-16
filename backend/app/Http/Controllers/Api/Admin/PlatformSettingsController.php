<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformAuditLog;
use App\Models\PlatformSetting;
use App\Support\PasswordPolicy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PlatformSettingsController extends Controller
{
    public function show(PasswordPolicy $policy): JsonResponse
    {
        $trial = PlatformSetting::query()->where('key', 'billing.trial')->value('value');

        return response()->json(['data' => ['minimumPasswordLength' => $policy->minimum(), 'trialDurationDays' => (int) ($trial['durationDays'] ?? 14)]]);
    }

    public function update(Request $request, PasswordPolicy $policy): JsonResponse
    {
        $data = $request->validate([
            'minimumPasswordLength' => ['required', 'integer', 'min:6', 'max:64'],
            'trialDurationDays' => ['sometimes', 'integer', 'min:1', 'max:90'],
        ]);
        $before = $this->show($policy)->getData(true)['data'];
        PlatformSetting::query()->updateOrCreate(
            ['key' => 'security.password'],
            ['value' => ['minimumLength' => $data['minimumPasswordLength']]],
        );
        if (array_key_exists('trialDurationDays', $data)) {
            PlatformSetting::query()->updateOrCreate(
                ['key' => 'billing.trial'],
                ['value' => ['durationDays' => $data['trialDurationDays']]],
            );
        }
        PlatformAuditLog::create([
            'platform_admin_id' => $request->user()->id,
            'action' => 'platform.security.updated', 'target_type' => 'platform_setting',
            'target_id' => 'security.password', 'before_json' => $before,
            'after_json' => $data, 'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);

        return $this->show($policy);
    }
}
