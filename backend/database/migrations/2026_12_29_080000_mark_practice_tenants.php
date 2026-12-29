<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // MySQL commits each ALTER independently. Allow a retry after any completed step.
        if (! Schema::hasColumn('tenants', 'is_practice')) {
            Schema::table('tenants', fn (Blueprint $table) => $table->boolean('is_practice')->default(false));
        }
        if (! Schema::hasColumn('tenants', 'practice_source_id')) {
            Schema::table('tenants', fn (Blueprint $table) => $table->ulid('practice_source_id')->nullable());
        }
        if (! Schema::hasIndex('tenants', ['practice_source_id'], 'unique')) {
            Schema::table('tenants', fn (Blueprint $table) => $table->unique('practice_source_id'));
        }
        if (! $this->hasSourceForeignKey()) {
            Schema::table('tenants', fn (Blueprint $table) => $table->foreign('practice_source_id')->references('id')->on('tenants')->restrictOnDelete());
        }
    }

    public function down(): void
    {
        $hasMarker = Schema::hasColumn('tenants', 'is_practice');
        $hasSource = Schema::hasColumn('tenants', 'practice_source_id');
        if (($hasMarker && DB::table('tenants')->where('is_practice', true)->exists())
            || ($hasSource && DB::table('tenants')->whereNotNull('practice_source_id')->exists())) {
            throw new RuntimeException('Preserve practice restrictions and real shop links. Restore a matching backup to downgrade.');
        }

        if ($hasSource) {
            if ($this->hasSourceForeignKey()) {
                Schema::table('tenants', fn (Blueprint $table) => $table->dropForeign(['practice_source_id']));
            }
            if (Schema::hasIndex('tenants', ['practice_source_id'], 'unique')) {
                Schema::table('tenants', fn (Blueprint $table) => $table->dropUnique(['practice_source_id']));
            }
            Schema::table('tenants', fn (Blueprint $table) => $table->dropColumn('practice_source_id'));
        }
        if ($hasMarker) {
            Schema::table('tenants', fn (Blueprint $table) => $table->dropColumn('is_practice'));
        }
    }

    private function hasSourceForeignKey(): bool
    {
        return collect(Schema::getForeignKeys('tenants'))->contains('columns', ['practice_source_id']);
    }
};
