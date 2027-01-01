<?php

namespace App\Support;

use Brick\Math\BigDecimal;
use Brick\Math\BigRational;
use Brick\Math\RoundingMode;
use Illuminate\Database\Query\Builder;

/** Accumulate fractional unit costs without rounding each sale or refund to cents. */
final class DiscountedCosts
{
    /** @var array<string, list<BigRational>> */
    private array $costs = [];

    private array $lineCounts = [];

    public function __construct(Builder $lines)
    {
        // One grouped query for the period, never one query per product or sale.
        $rows = $lines->where('i.cost_basis_units', '>', 0)->whereNotNull('i.cost_basis_cents')
            ->selectRaw('COUNT(*) AS line_count, i.cost_basis_cents, i.cost_basis_units, i.product_id, i.category_id_snapshot,
                CASE WHEN i.product_id IS NULL THEN i.name END AS product_label,
                CASE WHEN i.category_id_snapshot IS NULL THEN i.category_name_snapshot END AS category_label,
                SUM(CASE WHEN '.ReportingService::RECOVERS_COST.' THEN o.entry_sign * ROUND(i.quantity * 1000) ELSE 0 END) AS units')
            ->groupBy('i.cost_basis_cents', 'i.cost_basis_units', 'i.product_id', 'i.category_id_snapshot', 'product_label', 'category_label')
            ->get();
        foreach ($rows as $row) {
            $cost = BigRational::ofFraction($row->cost_basis_cents, $row->cost_basis_units)->multipliedBy((int) $row->units);
            $keys = ['total', 'product:'.($row->product_id ?? 'name:'.$row->product_label),
                'category:'.($row->category_id_snapshot ?? 'name:'.$row->category_label)];
            foreach ($keys as $key) {
                $this->costs[$key][] = $cost;
                $this->lineCounts[$key] = ($this->lineCounts[$key] ?? 0) + (int) $row->line_count;
            }
        }
    }

    public function withRegularCost(object $row, ?bool $category): ?int
    {
        $key = $category === null ? 'total' : ($category ? 'category:' : 'product:').($row->entity_id ?? 'name:'.$row->display_name);
        if (($this->lineCounts[$key] ?? 0) !== (int) $row->fractional_lines) {
            return null;
        }

        $regular = BigRational::ofFraction($row->cost_milli, 1000);

        return self::roundedCents($regular, $this->costs[$key]);
    }

    /** @param list<BigRational> $parts */
    public static function roundedCents(BigRational $regular, array $parts): int
    {
        // Bound the total at fixed precision to avoid huge common denominators on long reports.
        // Each truncated term misses by less than one last place. Resolve close calls exactly.
        $lower = $regular->toScale(12);
        foreach ($parts as $part) {
            $lower = $lower->plus($part->toScale(12, RoundingMode::Floor));
        }
        $upper = $lower->plus(BigDecimal::ofUnscaledValue(count($parts), 12));
        $cents = $lower->toScale(0, RoundingMode::HalfUp);
        if ($cents->isEqualTo($upper->toScale(0, RoundingMode::HalfUp))) {
            return $cents->toInt();
        }

        return BigRational::sum($regular, ...$parts)->toScale(0, RoundingMode::HalfUp)->toInt();
    }
}
