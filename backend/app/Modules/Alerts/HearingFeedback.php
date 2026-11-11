<?php

namespace App\Modules\Alerts;

use App\Core\Shared\CourtHearings;
use App\Core\Shared\Money;
use App\Models\HearingSuggestionFeedback;
use Illuminate\Support\Facades\DB;

/**
 * Feedback das sugestões de audiência (hearing-feedback.ts).
 *
 * - `USER`: polegar para cima/baixo na badge.
 * - `APPLIED`: o usuário criou, redesignou ou cancelou a audiência pela badge com os dados sugeridos.
 * - `APPLIED_CORRECTED`: aplicou pela badge, mas trocou a data ou o horário extraídos (a extração errou).
 */
final class HearingFeedback
{
    /** Abaixo deste número de votos negativos uma regra nunca é suprimida, só perde confiança. */
    public const RULE_SUPPRESS_MIN_DOWN = 5;

    /** Precisão estimada (com suavização) abaixo da qual uma regra deixa de gerar sugestões. */
    public const RULE_SUPPRESS_PRECISION = 0.25;

    /** Peso da confiança da extração local frente aos votos (equivale a N votos "virtuais"). */
    private const PRIOR_WEIGHT = 4;

    /** @param array{date?: ?string, time?: ?string} $detection */
    public static function suggestionSignature(string $action, array $detection): string
    {
        return implode('|', [$action, $detection['date'] ?? '', $detection['time'] ?? '']);
    }

    /**
     * @param  array{tenantId: string, userId: string, movement: object|array, detection: array<string, mixed>, action: string, vote: string, source: string, alertId?: ?string, activityId?: ?string, appliedDate?: ?string, appliedTime?: ?string}  $input
     */
    public static function recordHearingFeedback(array $input, string $connection = 'pgsql'): HearingSuggestionFeedback
    {
        $movementId = (string) data_get($input['movement'], 'id');
        $text = (string) preg_split('~\n\s*Movimentado por:~iu', CourtHearings::courtMovementText((string) data_get($input['movement'], 'contentHtml')), 2)[0];
        $data = [
            'vote' => $input['vote'], 'source' => $input['source'], 'rule' => $input['detection']['rule'], 'action' => $input['action'],
            'signature' => self::suggestionSignature($input['action'], $input['detection']),
            'movementText' => mb_substr($text, 0, 10000),
            'suggestion' => $input['detection'],
            'alertId' => $input['alertId'] ?? null, 'activityId' => $input['activityId'] ?? null,
            'appliedDate' => $input['appliedDate'] ?? null, 'appliedTime' => $input['appliedTime'] ?? null,
        ];

        // INSERT ... ON CONFLICT: dois votos simultâneos do mesmo usuário não produzem erro de unicidade.
        return HearingSuggestionFeedback::upsertOne(
            ['tenantId' => $input['tenantId'], 'userId' => $input['userId'], 'movementId' => $movementId],
            $data, $data, $connection,
        );
    }

    /**
     * Votos do escritório para as regras e os andamentos das sugestões calculadas (o RLS limita ao escritório).
     *
     * @param  list<string>  $movementIds
     * @param  list<string>  $rules
     * @return array{rules: array<string, array{up: int, down: int}>, movements: array<string, list<array{userId: ?string, vote: string, signature: string}>>}
     */
    public static function loadHearingFeedback(array $movementIds, array $rules, string $connection = 'pgsql'): array
    {
        $votes = $movementIds !== []
            ? HearingSuggestionFeedback::on($connection)->whereIn('movementId', $movementIds)->get(['movementId', 'userId', 'vote', 'signature'])
            : collect();
        $groups = $rules !== []
            ? HearingSuggestionFeedback::on($connection)->whereIn('rule', $rules)->select('rule', 'vote', DB::raw('count(*) as n'))->groupBy('rule', 'vote')->toBase()->get()
            : collect();
        $index = ['rules' => [], 'movements' => []];
        foreach ($groups as $group) {
            $stats = $index['rules'][$group->rule] ?? ['up' => 0, 'down' => 0];
            if ($group->vote === 'UP') {
                $stats['up'] += (int) $group->n;
            } else {
                $stats['down'] += (int) $group->n;
            }
            $index['rules'][$group->rule] = $stats;
        }
        foreach ($votes as $vote) {
            if (! $vote->movementId) {
                continue;
            }
            $index['movements'][$vote->movementId][] = ['userId' => $vote->userId, 'vote' => $vote->vote, 'signature' => $vote->signature];
        }

        return $index;
    }

    /** Média entre a confiança da extração (peso fixo) e a taxa de acerto observada nos votos da regra. @param array{up: int, down: int}|null $stats */
    public static function ruleConfidence(float $base, ?array $stats): float
    {
        $up = $stats['up'] ?? 0;
        $down = $stats['down'] ?? 0;

        return Money::round((($base * self::PRIOR_WEIGHT + $up) / (self::PRIOR_WEIGHT + $up + $down)) * 100) / 100;
    }

    /** @param array{up: int, down: int}|null $stats */
    public static function ruleSuppressed(?array $stats): bool
    {
        if (! $stats || $stats['down'] < self::RULE_SUPPRESS_MIN_DOWN) {
            return false;
        }

        return ($stats['up'] + 1) / ($stats['up'] + $stats['down'] + 2) < self::RULE_SUPPRESS_PRECISION;
    }

    /**
     * Aplica o histórico a uma sugestão: `null` quando ela não deve ser exibida.
     * - o próprio usuário marcou esta sugestão (mesma ação, data e horário) como errada;
     * - no escritório, os votos negativos superam os positivos para esta sugestão deste andamento;
     * - a regra que a gerou acumula erros (veja `ruleSuppressed`) e ninguém a confirmou neste andamento.
     * Caso contrário, ajusta a confiança pela taxa de acerto da regra e informa o voto do usuário.
     *
     * @param  array<string, mixed>  $suggestion
     * @param  array{rules: array<string, array{up: int, down: int}>, movements: array<string, list<array{userId: ?string, vote: string, signature: string}>>}  $index
     * @return array<string, mixed>|null
     */
    public static function applyHearingFeedback(array $suggestion, array $index, string $userId): ?array
    {
        $signature = self::suggestionSignature($suggestion['action'], $suggestion);
        $votes = array_values(array_filter($index['movements'][$suggestion['movementId']] ?? [], static fn (array $vote) => $vote['signature'] === $signature));
        $mine = null;
        foreach ($votes as $vote) {
            if ($vote['userId'] === $userId) {
                $mine = $vote['vote'];
                break;
            }
        }
        if ($mine === 'DOWN') {
            return null;
        }
        $up = count(array_filter($votes, static fn (array $vote) => $vote['vote'] === 'UP'));
        $down = count($votes) - $up;
        if ($down > $up) {
            return null;
        }
        $stats = $index['rules'][$suggestion['rule']] ?? null;
        if (! $up && self::ruleSuppressed($stats)) {
            return null;
        }
        $confidence = $up ? max(self::ruleConfidence($suggestion['confidence'], $stats), 0.9) : self::ruleConfidence($suggestion['confidence'], $stats);

        return array_merge($suggestion, ['confidence' => $confidence, 'feedback' => $mine]);
    }
}
