<?php

namespace App\Support;

/** Whole questions only. A date, second intent or branch outside the grammar must never disappear. */
final class ShopPhrases
{
    private const PERIODS = [
        'today' => ['اليوم', 'today'],
        'yesterday' => ['امبارح', 'مبارح', 'امس', 'الامس', 'البارحة', 'يوم امس', 'yesterday'],
    ];

    private const DAILY = [
        'sales_net' => [
            'كم بعنا', 'قديش بعنا', 'مبيعات', 'المبيعات', 'شو مبيعات', 'قديش مبيعات', 'كم مبيعات',
            'كم كانت مبيعات', 'قديش المبيعات', 'كم المبيعات', 'قديش كانت مبيعات', 'صافي المبيعات',
            'صافي مبيعات', 'قديش صافي مبيعات', 'كم صافي المبيعات', 'كم صافي مبيعات',
            'شو اجمالي مبيعات', 'كم مجموع مبيعات', 'كم اجمالي المبيعات',
            'sales', 'net sales', 'how much did we sell', 'what were sales', 'how much did the shop sell',
        ],
        'refunds_total' => [
            'مرتجعات', 'المرتجعات', 'كم رجعنا', 'قديش رجعنا', 'كم المرتجعات', 'قديش المرتجعات',
            'مجموع المرتجعات', 'شو مجموع المرتجعات', 'كم مجموع المرتجعات',
            'refunds', 'returns', 'how much did we refund', 'total refunds',
        ],
    ];

    private const CURRENT = [
        'drawer_expected' => [
            'كم لازم يكون بالدرج', 'قديش لازم يكون بالدرج', 'كم المفروض يكون بالدرج', 'كم لازم يكون في درج الكاش',
            'شو المتوقع بالدرج', 'كم بالصندوق', 'شو لازم يكون بالصندوق', 'كم لازم يكون بالصندوق',
            'قديش في الدرج', 'كم في الدرج', 'كم بالدرج', 'قديش بالصندوق', 'قديش بالدرج',
            'expected cash', 'cash in drawer', 'what should be in the drawer', 'expected drawer balance',
        ],
        'low_stock' => [
            'شو قرب يخلص', 'شو ناقص', 'شو بده يخلص', 'شو ضايل قليل', 'شو الاصناف الناقصة', 'شو رح يخلص',
            'شو على وشك يخلص', 'شو قرب ينفد', 'شو المخزون الناقص', 'المخزون المنخفض',
            'low stock', 'what is running low', "what's running low", 'what needs restocking',
        ],
        'outstanding_count' => [
            'مين عليه دين', 'مين مديون', 'مين عليه ذمم', 'كم زبون عليه دين', 'كم حساب عليه دين',
            'قديش عدد المديونين', 'كم عدد الزباين اللي عليهم دين', 'كم عدد المدينين',
            'who owes money', 'who owes us money', 'how many customers owe us', 'open debt accounts',
        ],
    ];

    /** @return array{string,string} intent and period */
    public static function match(string $question): array
    {
        $text = strtr(mb_strtolower($question), ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ٱ' => 'ا', '’' => "'"]);
        $text = preg_replace('/[\x{0640}\x{064B}-\x{065F}\x{0670}]/u', '', $text);
        $text = trim(preg_replace('/[؟?!.]+\s*$/u', '', preg_replace('/\s+/u', ' ', $text)));

        foreach (self::CURRENT as $intent => $names) {
            if (in_array($text, $names, true)) {
                return [$intent, $intent === 'drawer_expected' ? 'current_shift' : 'now'];
            }
        }
        foreach (self::PERIODS as $period => $aliases) {
            foreach ($aliases as $date) {
                if (! str_ends_with($text, ' '.$date)) {
                    continue;
                }
                $stem = substr($text, 0, -strlen($date) - 1);
                foreach (self::DAILY as $intent => $names) {
                    if (in_array($stem, $names, true)) {
                        return [$intent, $period];
                    }
                }
            }
        }

        return match ($text) {
            "today's sales" => ['sales_net', 'today'],
            "yesterday's sales" => ['sales_net', 'yesterday'],
            'كم ربحنا', 'شو ربحنا', 'قديش ربحنا', 'شو ربحنا اليوم', 'كم ربحنا اليوم', 'profit today', 'how much profit did we make today' => ['profit_report', 'today'],
            default => preg_match('/^(?:رجع|ارجع|اعمل|احذف|ابعث|اعطيني|هات|غير|عدل|refund|send|give|delete|export|apply|update)(?:\s|$)/u', $text)
                ? ['unsupported', 'unknown'] : ['clarify', 'unknown'],
        };
    }
}
