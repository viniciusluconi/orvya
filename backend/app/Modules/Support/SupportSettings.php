<?php

namespace App\Modules\Support;

use App\Core\Services\SettingsService;
use Illuminate\Support\Str;

/**
 * Configurações do atendimento em GlobalSetting: respostas rápidas da equipe (`support.quickReplies`, até 100), o
 * horário da equipe em texto (`support.hours`, usado na resposta ao pedido de falar com a equipe) e o prazo de
 * retenção das conversas (`retention.supportDays`, em Configurações › Segurança; padrão de 12 meses depois da última
 * mensagem).
 */
class SupportSettings
{
    public const QUICK_REPLIES = 'support.quickReplies';

    public const HOURS = 'support.hours';

    public const DEFAULT_HOURS = 'dias úteis, das 9h às 18h';

    public const DEFAULT_RETENTION_DAYS = 365;

    public const MAX_QUICK_REPLIES = 100;

    public const SUPPORT_EMAIL = 'suporte@orvya.net';

    public function __construct(private SettingsService $settings) {}

    public function hours(): string
    {
        $value = $this->settings->get(self::HOURS);
        $value = is_array($value) ? ($value['text'] ?? '') : $value;

        return is_string($value) && trim($value) !== '' ? trim($value) : self::DEFAULT_HOURS;
    }

    public function saveHours(?string $text, ?string $by = null): string
    {
        $text = mb_substr(trim((string) preg_replace('/\s+/u', ' ', (string) $text)), 0, 80);
        if ($text === '') {
            $this->settings->remove(self::HOURS);

            return self::DEFAULT_HOURS;
        }
        $this->settings->set(self::HOURS, ['text' => $text], $by);

        return $text;
    }

    /** Assistente de IA ligado, pronto e dentro do teto do dia (sem ele, a mensagem comum vai para a equipe). */
    public function assistantActive(): bool
    {
        return app(Assistant\AssistantSettings::class)->active();
    }

    /** Dias que as conversas e os arquivos ficam guardados depois da última mensagem. */
    public function retentionDays(): int
    {
        $value = $this->settings->get('retention');
        $days = is_array($value) ? ($value['supportDays'] ?? null) : null;

        return is_numeric($days) && (int) $days >= 30 ? (int) $days : self::DEFAULT_RETENTION_DAYS;
    }

    /** @return list<array{shortcut: string, text: string}> */
    public function quickReplies(): array
    {
        $saved = $this->settings->get(self::QUICK_REPLIES, []);
        $out = [];
        foreach (is_array($saved) ? $saved : [] as $r) {
            if (is_array($r) && trim((string) ($r['shortcut'] ?? '')) !== '' && trim((string) ($r['text'] ?? '')) !== '') {
                $out[] = ['shortcut' => (string) $r['shortcut'], 'text' => (string) $r['text']];
            }
        }

        return $out;
    }

    /**
     * Atalho sem acento, minúsculo, com letras, números, "-" e "_" (até 30); um texto por atalho, em ordem alfabética.
     *
     * @param  list<array{shortcut?: string|null, text?: string|null}>  $replies
     * @return list<array{shortcut: string, text: string}>
     */
    public function saveQuickReplies(array $replies, ?string $by = null): array
    {
        $clean = [];
        foreach ($replies as $r) {
            $shortcut = mb_substr((string) preg_replace('/[^a-z0-9_-]+/', '', Str::lower(Str::ascii((string) ($r['shortcut'] ?? '')))), 0, 30);
            $text = trim((string) ($r['text'] ?? ''));
            if ($shortcut !== '' && $text !== '' && ! isset($clean[$shortcut])) {
                $clean[$shortcut] = ['shortcut' => $shortcut, 'text' => mb_substr($text, 0, 4096)];
            }
        }
        ksort($clean);
        $list = array_slice(array_values($clean), 0, self::MAX_QUICK_REPLIES);
        $this->settings->set(self::QUICK_REPLIES, $list, $by);

        return $list;
    }
}
