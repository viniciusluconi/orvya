<?php

namespace App\Modules\Support\Assistant;

use App\Models\AuditLog;
use App\Models\SupportAiCall;
use App\Models\SupportConversation;
use App\Modules\Support\Site\SiteChatChannel;
use App\Modules\Support\Site\SiteChatSettings;
use App\Modules\Support\SupportEvents;
use Illuminate\Support\Carbon;

/**
 * Uso e custo do assistente: uma linha por chamada ao modelo (SupportAiCall, sem o texto), o gasto do dia para o teto
 * diário e os números do painel (últimos 30 dias).
 *
 * O custo é estimado pelos tokens da resposta da API e pela tabela PRICES (US$ por milhão de tokens), conferida em
 * PRICES_CHECKED_AT (Anthropic) e OPENAI_PRICES_CHECKED_AT (OpenAI) nas páginas de preços. "Escrita no cache" é a de 5 minutos da Anthropic
 * (a que o assistente usa); a OpenAI não cobra a escrita. Acima de 272 mil tokens de entrada, os modelos da OpenAI têm
 * outro preço (over272k).
 */
final class AssistantUsage
{
    public const PRICES_CHECKED_AT = '2026-11-13';

    public const PRICES_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';

    /** Preços dos modelos da OpenAI, conferidos à parte. */
    public const OPENAI_PRICES_CHECKED_AT = '2026-11-21';

    public const OPENAI_PRICES_SOURCE = 'https://developers.openai.com/api/docs/pricing';

    /** @var array<string, array{input: float, cacheWrite: float, cacheRead: float, output: float, over100k?: array{input: float, cacheWrite: float, cacheRead: float, output: float}, over272k?: array{input: float, cacheWrite: float, cacheRead: float, output: float}}> */
    public const PRICES = [
        'claude-opus-5-5' => ['input' => 4.0, 'cacheWrite' => 5.0, 'cacheRead' => 0.20, 'output' => 20.0],
        'claude-sonnet-5-5' => ['input' => 2.0, 'cacheWrite' => 2.5, 'cacheRead' => 0.10, 'output' => 10.0],
        'claude-haiku-5-5' => ['input' => 0.10, 'cacheWrite' => 0.125, 'cacheRead' => 0.01, 'output' => 0.50,
            'over100k' => ['input' => 0.50, 'cacheWrite' => 0.625, 'cacheRead' => 0.05, 'output' => 2.50]],
        'claude-fable-5-2' => ['input' => 8.0, 'cacheWrite' => 10.0, 'cacheRead' => 0.20, 'output' => 40.0],
        'gpt-6.2-sol' => ['input' => 2.0, 'cacheWrite' => 2.0, 'cacheRead' => 0.10, 'output' => 10.0,
            'over272k' => ['input' => 4.0, 'cacheWrite' => 4.0, 'cacheRead' => 0.20, 'output' => 15.0]],
        'gpt-6.2-astra' => ['input' => 8.0, 'cacheWrite' => 8.0, 'cacheRead' => 0.40, 'output' => 40.0,
            'over272k' => ['input' => 16.0, 'cacheWrite' => 16.0, 'cacheRead' => 0.80, 'output' => 60.0]],
        'gpt-6.1-terra' => ['input' => 1.0, 'cacheWrite' => 1.0, 'cacheRead' => 0.05, 'output' => 5.0,
            'over272k' => ['input' => 2.0, 'cacheWrite' => 2.0, 'cacheRead' => 0.10, 'output' => 7.50]],
        'gpt-6-luna' => ['input' => 0.10, 'cacheWrite' => 0.10, 'cacheRead' => 0.01, 'output' => 0.50,
            'over272k' => ['input' => 0.20, 'cacheWrite' => 0.20, 'cacheRead' => 0.02, 'output' => 0.75]],
    ];

    /** Fuso do "dia" do teto diário. */
    public const TZ = 'America/Sao_Paulo';

    /**
     * Custo estimado de uma chamada. Modelo fora da tabela: o preço do Opus 5.5 (o padrão da integração).
     *
     * @param  array{input?: int, output?: int, cacheRead?: int, cacheWrite?: int}  $usage
     */
    public static function cost(string $model, array $usage): float
    {
        $p = self::PRICES[$model] ?? self::PRICES['claude-opus-5-5'];
        $input = (int) ($usage['input'] ?? 0);
        $read = (int) ($usage['cacheRead'] ?? 0);
        $write = (int) ($usage['cacheWrite'] ?? 0);
        // Haiku 5.5: prompt acima de 100 mil tokens (entrada + cache) tem outro preço, em todas as categorias; os modelos
        // da OpenAI, acima de 272 mil.
        if (isset($p['over100k']) && $input + $read + $write > 100_000) {
            $p = $p['over100k'];
        } elseif (isset($p['over272k']) && $input + $read + $write > 272_000) {
            $p = $p['over272k'];
        }

        return round(($input * $p['input'] + $write * $p['cacheWrite'] + $read * $p['cacheRead'] + (int) ($usage['output'] ?? 0) * $p['output']) / 1_000_000, 6);
    }

    /**
     * @param  array{conversationId?: ?string, messageId?: ?string, purpose?: string, model: string, effort?: ?string, usage?: array<string, int>, durationMs?: int, stopReason?: ?string, error?: ?string}  $row
     */
    public function record(array $row): SupportAiCall
    {
        $usage = $row['usage'] ?? [];

        return SupportAiCall::admin()->create([
            'conversationId' => $row['conversationId'] ?? null,
            'messageId' => $row['messageId'] ?? null,
            'purpose' => $row['purpose'] ?? 'reply',
            'model' => $row['model'],
            'effort' => $row['effort'] ?? null,
            'inputTokens' => (int) ($usage['input'] ?? 0),
            'cacheReadTokens' => (int) ($usage['cacheRead'] ?? 0),
            'cacheWriteTokens' => (int) ($usage['cacheWrite'] ?? 0),
            'outputTokens' => (int) ($usage['output'] ?? 0),
            'costUsd' => number_format(self::cost($row['model'], $usage), 6, '.', ''),
            'durationMs' => max(0, (int) ($row['durationMs'] ?? 0)),
            'stopReason' => $row['stopReason'] ?? null,
            'error' => isset($row['error']) ? mb_substr((string) $row['error'], 0, 500) : null,
        ]);
    }

    /** @param  list<string>  $ids */
    public function markDiscarded(array $ids): void
    {
        if ($ids) {
            SupportAiCall::admin()->whereIn('id', $ids)->update(['discarded' => true]);
        }
    }

    public static function startOfToday(): Carbon
    {
        return Carbon::now(self::TZ)->startOfDay()->utc();
    }

    /** Gasto estimado de hoje (fuso de Brasília), em dólar. */
    public function spentToday(): float
    {
        return round((float) SupportAiCall::admin()->where('createdAt', '>=', self::startOfToday())->sum('costUsd'), 6);
    }

    /**
     * Números do painel do assistente nos últimos $days dias: custo, cache, atendimentos, resolução e notas.
     *
     * @return array<string, mixed>
     */
    public function stats(int $days = 30): array
    {
        $since = Carbon::now()->subDays($days);
        $calls = SupportAiCall::admin()->where('createdAt', '>=', $since);
        $sum = static fn (string $col) => (int) (clone $calls)->sum($col);
        $cost = round((float) (clone $calls)->sum('costUsd'), 4);
        $prompt = $sum('inputTokens') + $sum('cacheReadTokens') + $sum('cacheWriteTokens');

        // Com a IA no site desligada, o chat do site é atendido só pela equipe: as conversas dele ficam fora dos números
        // do painel. Com ela ligada, contam como as do WhatsApp (o custo das chamadas já conta os dois canais).
        $site = app(SiteChatSettings::class)->assistant() ? null : SupportConversation::admin()->where('channel', SiteChatChannel::KEY)->select('id');
        $events = static fn (string $action) => AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('action', $action)->where('createdAt', '>=', $since)
            ->when($site, static fn ($q) => $q->whereNotIn('entityId', $site))->get(['after', 'entityId', 'createdAt']);
        $closed = $events('support.closed');
        $reasons = $closed->map(static fn (AuditLog $l) => is_array($l->after) ? ($l->after['motivo'] ?? null) : null);
        $withoutTeam = $closed->filter(static fn (AuditLog $l) => is_array($l->after) && ($l->after['semEquipe'] ?? false) === true)->count();
        $confirmed = $reasons->filter(static fn ($r) => in_array($r, ['resolvido', 'nota'], true))->count();
        $presumed = $reasons->filter(static fn ($r) => $r === 'sem resposta')->count();
        $ratings = $events('support.rating')->map(static fn (AuditLog $l) => is_array($l->after) ? (int) ($l->after['nota'] ?? 0) : 0)->filter(static fn (int $n) => $n >= 1 && $n <= 5);
        $reopened = $events('support.reopened')->filter(static fn (AuditLog $l) => is_array($l->after) && isset($l->after['horas']) && (int) $l->after['horas'] < 24)->count();

        return [
            'days' => $days,
            'today' => $this->spentToday(),
            'cost' => $cost,
            'calls' => (clone $calls)->count(),
            'discarded' => (clone $calls)->where('discarded', true)->count(),
            'errors' => (clone $calls)->whereNotNull('error')->count(),
            'cacheReadShare' => $prompt > 0 ? round($sum('cacheReadTokens') / $prompt, 3) : null,
            'closed' => $closed->count(),
            'resolvedWithoutTeam' => $withoutTeam,
            'resolutionConfirmed' => $confirmed,
            'resolutionPresumed' => $presumed,
            'reopened' => $reopened,
            'ratingAverage' => $ratings->count() ? round($ratings->avg(), 2) : null,
            'ratings' => $ratings->count(),
            'ratingsHigh' => $ratings->filter(static fn (int $n) => $n >= 4)->count(),
            'costPerClosed' => $closed->count() ? round($cost / $closed->count(), 4) : null,
            'costPerResolved' => $withoutTeam ? round($cost / $withoutTeam, 4) : null,
            'pricesCheckedAt' => self::PRICES_CHECKED_AT,
        ];
    }
}
