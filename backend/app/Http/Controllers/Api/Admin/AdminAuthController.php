<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\PlatformAdmin;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;

class AdminAuthController extends Controller
{
    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email', 'max:190'],
            'password' => ['required', 'string', 'max:255'],
        ]);
        $admin = PlatformAdmin::query()->where('email', mb_strtolower(trim($validated['email'])))->first();

        if (! $admin || ! $admin->active || ! Hash::check($validated['password'], $admin->password)) {
            throw ValidationException::withMessages(['credentials' => ['The provided credentials are invalid.']]);
        }

        return response()->json(['data' => [
            'token' => $admin->createToken('platform-admin', ['admin.tenants.manage', 'admin.billing.manage'])->plainTextToken,
            'admin' => $this->data($admin),
        ]]);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json(['data' => $this->data($request->user())]);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()->delete();
        Auth::forgetGuards();

        return response()->json(null, 204);
    }

    private function data(PlatformAdmin $admin): array
    {
        return ['id' => $admin->id, 'name' => $admin->name, 'email' => $admin->email];
    }
}
