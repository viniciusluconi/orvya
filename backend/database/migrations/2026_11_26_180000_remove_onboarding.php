<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Retira o onboarding do app (coachmarks, checklists e dicas dispensadas), sem cópia dos dados.
 *
 * - Apaga, em "UserPreference", as colunas das dicas dispensadas e do estado dos checklists.
 * - Apaga a chave `onboarding` em "FeatureFlag" e nos recursos dos planos.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "UserPreference"
              DROP COLUMN IF EXISTS "helpTipsSeen",
              DROP COLUMN IF EXISTS "onboardingState";

            DELETE FROM "FeatureFlag" WHERE "key" = 'onboarding';
            UPDATE "Plan" SET features = features - 'onboarding' WHERE jsonb_typeof(features) = 'object' AND features ? 'onboarding';
        SQL);
    }

    public function down(): void
    {
        // O onboarding e os dados apagados não voltam.
    }
};
