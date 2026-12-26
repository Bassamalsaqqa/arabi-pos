<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformPlan;
use App\Support\Money;
use App\Support\PlanRetirement;
use App\Support\PlatformAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class PlatformPlanController extends Controller
{
    public function index(): JsonResponse
    {
        return response()->json(['data' => PlatformPlan::orderBy('sort_order')->get()->map($this->payload(...))->values()]);
    }

    public function show(string $planId): JsonResponse
    {
        return response()->json(['data' => $this->payload(PlatformPlan::findOrFail($planId))]);
    }

    public function retirementImpact(Request $request, string $planId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('admin.billing.manage'), 403);
        $plan = PlatformPlan::findOrFail($planId);

        return response()->json(['data' => PlanRetirement::review($plan, $request->user()->id)])
            ->header('Cache-Control', 'private, no-store');
    }

    public function update(Request $request, string $planId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('admin.billing.manage'), 403);
        PlatformAction::record($request, 'plan.changed', 'plan', function () use ($planId, $request) {
            $plan = PlatformPlan::whereKey($planId)->lockForUpdate()->firstOrFail();
            $data = $request->validate([
                'revision' => ['required', 'integer', 'min:1'], 'reason' => ['required', 'string', 'max:500'],
                'name' => ['sometimes', 'string', 'max:80'], 'nameAr' => ['sometimes', 'string', 'max:80'],
                'description' => ['sometimes', 'nullable', 'string', 'max:240'], 'descriptionAr' => ['sometimes', 'nullable', 'string', 'max:240'],
                'monthlyPrice' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'], 'yearlyPrice' => ['sometimes', 'numeric', Money::AMOUNT, 'min:0'],
                'currency' => ['sometimes', 'in:ILS'], 'maxBranches' => ['sometimes', 'integer', 'min:1', 'max:1000000'],
                'maxUsers' => ['sometimes', 'integer', 'min:1', 'max:1000000'], 'maxProducts' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:1000000000'],
                'features' => ['sometimes', 'array', 'list', 'max:40'], 'features.*' => ['string', 'max:120'],
                'featuresAr' => ['sometimes', 'array', 'list', 'max:40'], 'featuresAr.*' => ['string', 'max:120'],
                'capabilities' => ['sometimes', 'array:onlineMenu'], 'capabilities.onlineMenu' => ['required_with:capabilities', 'boolean'],
                'active' => ['sometimes', 'boolean'], 'sortOrder' => ['sometimes', 'integer', 'min:0', 'max:1000000'],
            ]);
            if ((int) $data['revision'] !== $plan->revision) {
                throw ValidationException::withMessages(['revision' => ['This plan changed. Review the current terms.']]);
            }
            if ($plan->active && ! ($data['active'] ?? true)) {
                PlanRetirement::verify($plan, $request->user()->id, $request->input('retirement'));
            }
            $before = $this->snapshot($plan);
            $reason = $data['reason'];
            unset($data['reason'], $data['revision']);
            foreach ($data as $key => $value) {
                $column = Str::snake($key);
                $plan->$column = $value ?? (in_array($column, ['description', 'description_ar'], true) ? '' : null);
            }
            $plan->revision++;
            $plan->save();

            return ['target' => $plan->id, 'before' => $before, 'after' => $this->snapshot($plan), 'reason' => $reason];
        }, requireKey: true);

        return $this->show($planId);
    }

    private function snapshot(PlatformPlan $plan): array
    {
        return $this->payload($plan) + ['onlineMenu' => (bool) ($plan->capabilities['onlineMenu'] ?? false)];
    }

    private function payload(PlatformPlan $plan): array
    {
        return [
            'id' => $plan->id, 'code' => $plan->code, 'name' => $plan->name, 'nameAr' => $plan->name_ar,
            'description' => $plan->description ?? '', 'descriptionAr' => $plan->description_ar ?? '',
            'monthlyPrice' => $plan->monthly_price, 'yearlyPrice' => $plan->yearly_price, 'currency' => $plan->currency,
            'maxBranches' => $plan->max_branches, 'maxUsers' => $plan->max_users, 'maxProducts' => $plan->max_products,
            'limitsPolicy' => 'advisory', 'features' => $plan->features, 'featuresAr' => $plan->features_ar ?? [],
            'capabilities' => $plan->capabilities ?? ['onlineMenu' => false], 'active' => $plan->active,
            'sortOrder' => $plan->sort_order, 'revision' => $plan->revision,
        ];
    }
}
