<?php

namespace Tests\Feature;

use App\Models\Store;
use App\Support\CustomerAccountService;
use Carbon\Carbon;
use Carbon\CarbonImmutable;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

final class CustomerAgingTest extends TestCase
{
    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-01-31 23:59:59', 'days1To30'])]
    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-02-01 00:00:00', 'days31To60'])]
    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-03-01 23:59:59', 'days31To60'])]
    #[TestWith(['Asia/Hebron', '2028-01-01', '2028-03-02 00:00:00', 'days61Plus'])]
    #[TestWith(['UTC', '2028-01-01', '2028-02-01 00:00:00', 'days31To60'])]
    #[TestWith(['America/New_York', '2026-03-01', '2026-03-31 23:59:59', 'days1To30'])]
    #[TestWith(['America/New_York', '2026-03-01', '2026-04-01 00:00:00', 'days31To60'])]
    #[TestWith(['America/New_York', '2026-09-03', '2026-11-02 23:59:59', 'days31To60'])]
    #[TestWith(['America/New_York', '2026-09-03', '2026-11-03 00:00:00', 'days61Plus'])]
    #[TestWith(['UTC', '2028-01-01', '2028-01-01 23:59:59', 'current'])]
    public function test_counts_local_dates_only_after_the_due_instant(string $zone, string $day, string $when, string $expected): void
    {
        $due = CarbonImmutable::parse($day.' 23:59:59', $zone)->utc();
        $cutoff = Carbon::parse($when, $zone)->utc();
        $charges = [['remaining' => 2000, 'dueAt' => $due]];
        $store = new Store(['name' => 'Test', 'settings' => ['localization' => ['timezone' => $zone]]]);

        $aging = (new CustomerAccountService)->aging($charges, $store, $cutoff);
        $this->assertSame(20.0, $aging[$expected]);
        $this->assertSame($expected === 'current' ? 0.0 : 20.0, $aging['overdue']);
        $this->assertSame(20.0, array_sum($aging) - $aging['overdue']);
        $this->assertSame($when, $cutoff->copy()->setTimezone($zone)->toDateTimeString());
    }

    public function test_same_day_pos_debt_flips_one_second_after_due_without_waiting_for_midnight(): void
    {
        $due = CarbonImmutable::parse('2028-02-01 11:15:00', 'Asia/Hebron')->utc();
        $charges = [['remaining' => 800, 'dueAt' => $due]];
        $service = new CustomerAccountService;
        $store = new Store(['name' => 'Test']);
        $this->assertSame(8.0, $service->aging($charges, $store, $due)['current']);
        $this->assertSame(8.0, $service->aging($charges, $store, $due->addSecond())['days1To30']);
    }
}
