<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\ShopAnswers;
use App\Support\ShopPhrases;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

final class ShopQuestionController extends Controller
{
    public function __invoke(Request $request, Store $store, ShopAnswers $answers): JsonResponse
    {
        $start = hrtime(true);
        $actor = $request->user();
        abort_unless(config('app.owner_questions') && data_get($store->settings, 'operations.ownerQuestions') === true
            && $store->pivot->role === 'owner' && $actor->tokenCan('reports.read'), 403);

        $key = 'shop-questions:'.$store->id;
        abort_if(RateLimiter::tooManyAttempts($key, 60), 429);
        RateLimiter::hit($key, 60);
        if (! $request->isJson() || $request->query->count() || $request->except(['question', 'locale'])) {
            throw ValidationException::withMessages(['question' => ['Expected a single question.']]);
        }
        $input = $request->validate([
            'question' => ['required', 'string', 'max:160'],
            'locale' => ['sometimes', 'string', 'in:ar,en'],
        ]);
        [$intent, $period] = ShopPhrases::match($input['question']);
        $ability = match ($intent) {
            'drawer_expected' => 'pos.sell',
            'low_stock' => 'catalog.write',
            default => 'reports.read',
        };
        abort_unless($actor->tokenCan($ability), 403);
        $result = DB::transaction(fn () => $answers->read($store, $intent, $period, $input['locale'] ?? 'ar'));
        // No question, answer, monetary value, customer, or branch identifier in telemetry.
        Log::debug('shop.question', [
            'intent' => $result['intent'], 'outcome' => $result['outcome'],
            'elapsedMs' => round((hrtime(true) - $start) / 1e6, 1), 'cost' => 0,
        ]);

        return response()->json(['data' => $result])->header('Cache-Control', 'private, no-store');
    }
}
