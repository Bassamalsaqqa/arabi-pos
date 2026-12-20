<?php

namespace App\Support;

use Illuminate\Http\JsonResponse;

final class CsvDocument
{
    private $stream;

    public function __construct()
    {
        $this->stream = fopen('php://temp', 'w+');
    }

    public function row(array $cells = [], array $quantities = []): void
    {
        $values = array_map(static function ($value, $index) use ($quantities) {
            if (in_array($index, $quantities, true) && is_numeric($value)) {
                return rtrim(rtrim(number_format((float) $value, 3, '.', ''), '0'), '.');
            }
            if (is_string($value) && preg_match('/^[\p{Z}\p{C}\s]*[=+\-@]/u', $value)) {
                return "'".$value;
            }

            return is_float($value) ? number_format($value, 2, '.', '') : $value;
        }, $cells, array_keys($cells));
        fputcsv($this->stream, $values, ',', '"', '', "\r\n");
    }

    public function rows(array $columns, iterable $records): void
    {
        $this->row($columns);
        foreach ($records as $record) {
            $quantity = ($record['type'] ?? '') === 'negative_stock' ? 'value' : 'quantity';
            $this->row(array_map(fn (string $key) => $record[$key] ?? null, $columns), array_keys($columns, $quantity, true));
        }
    }

    public function response(string $filename, array $additional = []): JsonResponse
    {
        rewind($this->stream);
        $content = stream_get_contents($this->stream);
        fclose($this->stream);

        return response()->json(['data' => [...$additional, 'filename' => $filename, 'content' => "\xEF\xBB\xBF".$content]])
            ->header('Cache-Control', 'private, no-store');
    }
}
