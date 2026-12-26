<?php

namespace Tests\Feature;

use App\Support\ShopPhrases;
use PHPUnit\Framework\TestCase;

class ShopPhrasesTest extends TestCase
{
    /** Synthetic examples. Keep merchant-language sign-off separate. */
    public function test_questions_are_classified_whole_with_no_inferred_business_date(): void
    {
        $arabic = $english = 0;
        foreach ([
            ['sales_net', 'today', [
                'قديش بعنا اليوم؟', 'كم بعنا اليوم', 'مبيعات اليوم', 'شو مبيعات اليوم',
                'كم مبيعات اليوم؟', 'كم كانت مبيعات اليوم', 'قديش المبيعات اليوم', 'صافي المبيعات اليوم',
                'قَدّيش بِعنا اليَوم؟', 'شو صافي مبيعات اليوم؟', 'كم صافي المبيعات اليوم', 'قديش صافي مبيعات اليوم',
                'What were net sales today?', 'Sales today?', 'net sales today', 'How much did we sell today?',
                'What were sales today?', 'Today’s sales',
            ]],
            ['sales_summary', 'today', [
                'شو إجمالي مبيعات اليوم؟', 'كم إجمالي المبيعات اليوم', 'كم مجموع مبيعات اليوم', 'إجمالي المبيعات اليوم',
                'Total sales today?', 'What were total sales today?', 'What are our total sales today?', 'What are today’s total sales?', 'Today’s total sales',
            ]],
            ['sales_summary', 'yesterday', ['شو إجمالي مبيعات مبارح؟', 'Total sales yesterday?', "Yesterday's total sales"]],
            ['sales_gross', 'today', [
                'المبيعات قبل المرتجعات اليوم', 'شو مبيعات اليوم قبل المرتجعات؟', 'كم إجمالي مبيعات اليوم قبل المرتجعات؟',
                'شو إجمالي المبيعات اليوم قبل المرتجعات؟', 'كم المبيعات اليوم قبل المرتجعات؟', 'شو مبيعات قبل المرتجعات اليوم؟',
                'Gross sales today?', 'What were gross sales today?', 'Sales before returns today', 'Sales today before returns',
            ]],
            ['sales_gross', 'yesterday', ['مبيعات مبارح قبل المرتجعات', 'Gross sales yesterday', 'Yesterday’s gross sales']],
            ['sales_net', 'yesterday', [
                'كم مبيعات امبارح؟', 'مبيعات مبارح', 'كم بعنا مبارح', 'كم كانت مبيعات الأمس؟',
                'قديش بعنا امبارح؟', 'شو مبيعات مبارح؟', 'صافي مبيعات امبارح', 'كم المبيعات أمس',
                'قَدّيش بعنا إمبارح', 'كم بعنا البارحة؟', 'SALES YESTERDAY.', 'What were sales yesterday?',
                'How much did we sell yesterday?', 'Yesterday\'s sales',
            ]],
            ['drawer_expected', 'current_shift', [
                'كم لازم يكون بالدرج؟', 'كم بالصندوق؟', 'قديش في الدرج؟', 'شو لازم يكون بالصندوق',
                'قديش لازم يكون بالدرج؟', 'كم المفروض يكون بالدرج', 'كم بالدرج', 'قديش بالصندوق',
                'كم لازم يكون في درج الكاش', 'شو المتوقع بالدرج', 'Expected cash', 'Cash in drawer?',
                'What should be in the drawer?', 'Expected drawer balance',
            ]],
            ['refunds_total', 'today', [
                'كم رجعنا اليوم؟', 'قديش رجّعنا اليوم', 'كم المرتجعات اليوم', 'مرتجعات اليوم',
                'شو مجموع المرتجعات اليوم', 'Refunds today', 'How much did we refund today?',
            ]],
            ['refunds_total', 'yesterday', [
                'كم رجعنا مبارح؟', 'قديش رجعنا امبارح', 'مرتجعات أمس', 'مجموع المرتجعات مبارح',
                'Refunds yesterday',
            ]],
            ['low_stock', 'now', [
                'شو قرب يخلص؟', 'شو ناقص؟', 'شو بدّه يخلص؟', 'شو ضايل قليل؟',
                'شو قَرّب يخلص', 'شو الأصناف الناقصة؟', 'شو رح يخلص', 'شو على وشك يخلص؟',
                'Low stock?', 'What is running low?', 'What needs restocking?',
            ]],
            ['outstanding_count', 'now', [
                'مين عليه دين؟', 'كم زبون عليه دين', 'مين مديون؟', 'كم حساب عليه دين؟',
                'مين عليه ذمم', 'قديش عدد المديونين', 'كم عدد الزباين اللي عليهم دين؟', 'Who owes money?',
                'How many customers owe us?', 'Open debt accounts',
            ]],
        ] as [$intent, $period, $examples]) {
            foreach ($examples as $question) {
                preg_match('/\p{Arabic}/u', $question) ? $arabic++ : $english++;
                $this->assertSame([$intent, $period], ShopPhrases::match($question), $question);
            }
        }
        $this->assertGreaterThanOrEqual(50, $arabic);
        $this->assertGreaterThanOrEqual(20, $english);
        foreach (['sales', 'yesterday', 'مبيعات', 'مبيعات اليوم ومبارح', 'شو ناقص من فرع المنارة', 'drawer yesterday',
            'إجمالي المبيعات', 'شو إجمالي مبيعات اليوم ومبارح؟', 'كم إجمالي مبيعات فرع نابلس اليوم؟',
            'gross sales', 'total sales next week', 'total sales today and refunds today', 'sales before returns today yesterday',
            'sales today or refunds today', 'sales today - not store A', 'sales today 2025-01-01', 'كم بعنا في العيد؟', 'المبيعات بكرا', 'صافي اليوم', 'شو بعنا اليوم؟'] as $question) {
            $this->assertSame(['clarify', 'unknown'], ShopPhrases::match($question), $question);
        }
    }
}
