<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformAuditLog;
use App\Support\PlatformAction;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PlatformActivityController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $query = PlatformAuditLog::with('admin:id,name')->orderByDesc('created_at')->orderByDesc('id');
        foreach (['action' => 'action', 'targetType' => 'target_type', 'targetId' => 'target_id', 'tenantId' => 'tenant_id'] as $key => $column) {
            $value = $request->query($key);
            if (is_string($value) && $value !== '' && $value !== 'all') {
                $query->where($column, $value);
            }
        }
        $limit = min(max((int) $request->query('limit', 100), 1), 500);
        $events = $query->limit($limit + 1)->get();

        return response()->json([
            'data' => $events->take($limit)->map(fn (PlatformAuditLog $row) => [
                'id' => $row->id, 'actorAdminId' => $row->platform_admin_id, 'actorName' => $row->admin?->name,
                'tenantId' => $row->tenant_id, 'action' => $row->action,
                'targetType' => $row->target_type, 'targetId' => $row->target_id,
                'before' => PlatformAction::visible($row->before_json), 'after' => PlatformAction::visible($row->after_json),
                'reason' => $row->reason, 'createdAt' => $row->created_at->toISOString(),
            ])->values(),
            'meta' => ['hasMore' => $events->count() > $limit],
        ]);
    }
}
