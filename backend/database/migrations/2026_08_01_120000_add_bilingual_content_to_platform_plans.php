<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('platform_plans', function (Blueprint $table): void {
            $table->string('description', 240)->default('')->after('name_ar');
            $table->string('description_ar', 240)->default('')->after('description');
            $table->json('features_ar')->nullable()->after('features');
        });

        $content = [
            'trial' => ['Explore the core POS workflow before subscribing.', 'جرّب سير عمل نقطة البيع الأساسي قبل الاشتراك.', ['نقطة البيع', 'التقارير', 'المخزون الأساسي']],
            'basic' => ['Core daily operations for a single-location business.', 'العمليات اليومية الأساسية لنشاط تجاري بفرع واحد.', ['نقطة البيع', 'التقارير', 'المخزون', 'الموردون']],
            'pro' => ['Expanded controls for growing and multi-branch businesses.', 'أدوات موسعة للأنشطة المتنامية ومتعددة الفروع.', ['نقطة بيع متعددة الفروع', 'تقارير متقدمة', 'المخزون', 'الموردون', 'ديون العملاء', 'القائمة الإلكترونية']],
        ];

        foreach ($content as $code => [$description, $descriptionAr, $featuresAr]) {
            DB::table('platform_plans')->where('code', $code)->update([
                'description' => $description,
                'description_ar' => $descriptionAr,
                'features_ar' => json_encode($featuresAr, JSON_UNESCAPED_UNICODE),
            ]);
        }
    }

    public function down(): void
    {
        Schema::table('platform_plans', function (Blueprint $table): void {
            $table->dropColumn(['description', 'description_ar', 'features_ar']);
        });
    }
};
