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
            'شو صافي مبيعات', 'شو صافي المبيعات',
            'sales', 'net sales', 'what were net sales', 'what are net sales', 'how much did we sell', 'what were sales', 'how much did the shop sell',
        ],
        'sales_summary' => [
            'اجمالي مبيعات', 'اجمالي المبيعات', 'شو اجمالي مبيعات', 'شو اجمالي المبيعات',
            'كم اجمالي مبيعات', 'كم اجمالي المبيعات', 'قديش اجمالي مبيعات', 'قديش اجمالي المبيعات',
            'مجموع مبيعات', 'مجموع المبيعات', 'كم مجموع مبيعات', 'كم مجموع المبيعات',
            'total sales', 'what were total sales', 'what are total sales', 'what were the total sales', 'what are the total sales',
            'what were our total sales', 'what are our total sales',
        ],
        'sales_gross' => [
            'المبيعات قبل المرتجعات', 'مبيعات قبل المرتجعات', 'كم المبيعات قبل المرتجعات', 'شو المبيعات قبل المرتجعات',
            'كم مبيعات قبل المرتجعات', 'شو مبيعات قبل المرتجعات', 'اجمالي المبيعات قبل المرتجعات', 'اجمالي مبيعات قبل المرتجعات',
            'gross sales', 'what were gross sales', 'what are gross sales', 'sales before returns', 'what were sales before returns',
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
                if (in_array($text, [
                    "مبيعات {$date} قبل المرتجعات", "المبيعات {$date} قبل المرتجعات",
                    "شو مبيعات {$date} قبل المرتجعات", "كم مبيعات {$date} قبل المرتجعات",
                    "شو المبيعات {$date} قبل المرتجعات", "كم المبيعات {$date} قبل المرتجعات",
                    "اجمالي مبيعات {$date} قبل المرتجعات", "اجمالي المبيعات {$date} قبل المرتجعات",
                    "شو اجمالي مبيعات {$date} قبل المرتجعات", "شو اجمالي المبيعات {$date} قبل المرتجعات",
                    "كم اجمالي مبيعات {$date} قبل المرتجعات", "كم اجمالي المبيعات {$date} قبل المرتجعات",
                    "sales {$date} before returns", "what were sales {$date} before returns",
                ], true)) {
                    return ['sales_gross', $period];
                }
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
            "today's sales", "today's net sales" => ['sales_net', 'today'],
            "yesterday's sales", "yesterday's net sales" => ['sales_net', 'yesterday'],
            "today's total sales", "what are today's total sales", "what were today's total sales" => ['sales_summary', 'today'],
            "yesterday's total sales", "what were yesterday's total sales" => ['sales_summary', 'yesterday'],
            "today's gross sales", "what are today's gross sales" => ['sales_gross', 'today'],
            "yesterday's gross sales", "what were yesterday's gross sales" => ['sales_gross', 'yesterday'],
            'كم ربحنا', 'شو ربحنا', 'قديش ربحنا', 'شو ربحنا اليوم', 'كم ربحنا اليوم', 'profit today', 'how much profit did we make today' => ['profit_report', 'today'],
            default => preg_match('/^(?:رجع|ارجع|اعمل|احذف|ابعث|اعطيني|هات|غير|عدل|refund|send|give|delete|export|apply|update)(?:\s|$)/u', $text)
                ? ['unsupported', 'unknown'] : ['clarify', 'unknown'],
        };
    }
}
