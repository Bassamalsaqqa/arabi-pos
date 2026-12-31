<?php

namespace App\Support;

use App\Models\Store;
use Symfony\Component\HttpFoundation\Response;

final class CsvDocument
{
    private $stream;

    public function __construct()
    {
        $this->stream = fopen('php://temp/maxmemory:1048576', 'w+');
        fwrite($this->stream, "\xEF\xBB\xBF");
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
        if (fputcsv($this->stream, $values, ',', '"', '', "\r\n") === false) {
            throw new \RuntimeException('Unable to write the export.');
        }
    }

    public function rows(array $columns, iterable $records): void
    {
        $this->row($columns);
        foreach ($records as $record) {
            $quantity = ($record['type'] ?? '') === 'negative_stock' ? 'value' : 'quantity';
            $this->row(array_map(fn (string $key) => $record[$key] ?? null, $columns), array_keys($columns, $quantity, true));
        }
    }

    public function reportResponse(Store $store, string $filename, array $additional = []): Response
    {
        return $this->response(($store->tenant->is_practice ? 'practice-only-' : '').$filename, $additional);
    }

    public function response(string $filename, array $additional = []): Response
    {
        $bytes = ftell($this->stream);
        rewind($this->stream);
        if (request()->boolean('download') || $bytes > 1048576) {
            return response()->streamDownload(function () {
                try {
                    fpassthru($this->stream);
                } finally {
                    fclose($this->stream);
                }
            }, $filename, ['Content-Type' => 'text/csv; charset=UTF-8', 'Content-Length' => (string) $bytes, 'Cache-Control' => 'private, no-store']);
        }
        $content = stream_get_contents($this->stream);
        fclose($this->stream);

        return response()->json(['data' => [...$additional, 'filename' => $filename, 'content' => $content]])
            ->header('Cache-Control', 'private, no-store');
    }
}
