<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Ícones dos avisos globais (Super Admin › Configurações › Avisos) com os nomes do pacote de ícones Light do Orvya. O
 * aviso guarda o nome do ícone, e os nomes do pacote anterior deixaram de existir no app (Core/Shared/Notices.php e
 * packages/shared/src/notices.ts). Avisos sem ícone ou com outro valor ficam como estão.
 */
return new class extends Migration
{
    private const ICONS = [
        'info' => 'info-circle', 'notifications' => 'bell', 'warning' => 'exclamation-triangle', 'error' => 'exclamation-circle',
        'check_circle' => 'check-circle', 'campaign' => 'bullhorn', 'schedule' => 'clock', 'event_available' => 'calendar-check',
        'build' => 'wrench', 'rocket_launch' => 'rocket-launch', 'star' => 'star', 'lightbulb' => 'lightbulb',
        'help' => 'question-circle', 'support' => 'life-ring', 'mail' => 'envelope', 'verified_user' => 'shield-check',
    ];

    public function up(): void
    {
        $this->convert(self::ICONS);
    }

    public function down(): void
    {
        $this->convert(array_flip(self::ICONS));
    }

    /** @param array<string, string> $icons */
    private function convert(array $icons): void
    {
        $db = DB::connection('owner');
        foreach ($icons as $from => $to) {
            if ($from !== $to) {
                $db->update('UPDATE "PlatformNotice" SET "icon" = ? WHERE "icon" = ?', [$to, $from]);
            }
        }
    }
};
