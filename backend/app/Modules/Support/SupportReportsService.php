<?php

namespace App\Modules\Support;

use App\Models\AuditLog;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use Illuminate\Support\Carbon;

/**
 * Relatórios do Atendimento (Super Admin › Atendimento › Relatórios), no método dos relatórios do Chatwoot: novos
 * atendimentos por dia, primeira resposta da equipe, resolução, volume por atendente e notas.
 *
 * Um atendimento é o trecho da conversa entre a mensagem da pessoa que o abre (a primeira, ou a primeira depois de
 * encerrado) e o encerramento (`support.closed` no AuditLog) — a mesma regra de `SupportConversationsService::open`.
 * A conversa só guarda o atendimento atual, por isso o histórico é refeito das mensagens recebidas e dos eventos:
 * notas e tipos silenciosos (reação, sistema…) não abrem atendimento.
 *
 * - Primeira resposta: da mensagem que abriu o atendimento até a primeira mensagem da equipe nele (texto, arquivo ou
 *   modelo; campanhas não contam), pelos atendimentos abertos no período.
 * - Resolução: da abertura ao encerramento, pelos encerramentos no período (o atendimento pode ter começado antes).
 * - Notas: as dadas no período (`support.rating`), com o pedido de nota enviado como base da taxa de resposta.
 *
 * Os dias são os de America/Sao_Paulo; os tempos saem em segundos.
 */
class SupportReportsService
{
    public const TZ = 'America/Sao_Paulo';

    public const CHANNEL_LABELS = ['WHATSAPP' => 'WhatsApp', 'EMAIL' => 'E-mail'];

    /** Faixas da distribuição da primeira resposta, como os intervalos dos relatórios do Chatwoot (limite em segundos). */
    private const BUCKETS = [
        ['label' => 'Até 5 min', 'max' => 300],
        ['label' => '5 a 15 min', 'max' => 900],
        ['label' => '15 min a 1 h', 'max' => 3600],
        ['label' => '1 a 4 h', 'max' => 14400],
        ['label' => '4 a 24 h', 'max' => 86400],
        ['label' => 'Mais de 24 h', 'max' => null],
    ];

    public function __construct(private SupportChannels $channels) {}

    /** @return list<array{value: string, label: string}> */
    public function channelOptions(): array
    {
        $keys = array_values(array_unique([...$this->channels->keys(), ...SupportConversation::admin()->distinct()->pluck('channel')->all()]));
        sort($keys);

        return array_map(static fn (string $k) => ['value' => $k, 'label' => self::CHANNEL_LABELS[$k] ?? $k], $keys);
    }

    /** @return array<string, mixed> */
    public function report(int $days, ?string $channel = null): array
    {
        $now = Carbon::now();
        $from = Carbon::now(self::TZ)->startOfDay()->subDays($days - 1)->utc();

        $scope = SupportConversation::admin()->when($channel, static fn ($q) => $q->where('channel', $channel))->select('id');
        $opening = static fn ($q) => $q->where('direction', 'IN')->whereNotIn('type', SupportIntents::SILENT)
            ->where(static fn ($w) => $w->whereNull('intent')->orWhere('intent', '!=', 'rating'));
        $human = static fn ($q) => $q->where('direction', 'OUT')->where('author', 'TEAM')->where(static fn ($w) => $w->whereNull('action')->orWhere('action', 'not like', 'campaign%'));
        $closes = static fn () => AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('action', 'support.closed')->whereIn('entityId', $scope);

        // Conversas com atendimento aberto ou encerrado no período.
        $ids = array_values(array_unique([
            ...SupportMessage::admin()->whereIn('conversationId', $scope)->where('createdAt', '>=', $from)->where($opening)->distinct()->pluck('conversationId')->all(),
            ...$closes()->where('createdAt', '>=', $from)->distinct()->pluck('entityId')->all(),
        ]));

        // Atendimento aberto na virada do período: a última mensagem antes dele é posterior ao último encerramento.
        $lastInBefore = $ids ? SupportMessage::admin()->whereIn('conversationId', $ids)->where('createdAt', '<', $from)->where($opening)
            ->groupBy('conversationId')->selectRaw('"conversationId" as id, max("createdAt") as at')->pluck('at', 'id')->all() : [];
        $lastCloseBefore = $ids ? AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('action', 'support.closed')->whereIn('entityId', $ids)->where('createdAt', '<', $from)
            ->groupBy('entityId')->selectRaw('"entityId" as id, max("createdAt") as at')->pluck('at', 'id')->all() : [];
        $openAtStart = [];
        foreach ($lastInBefore as $id => $at) {
            $closed = $lastCloseBefore[$id] ?? null;
            if (! $closed || Carbon::parse($at)->gt(Carbon::parse($closed))) {
                $first = SupportMessage::admin()->where('conversationId', $id)->where('createdAt', '<', $from)->where($opening)
                    ->when($closed, static fn ($q) => $q->where('createdAt', '>', $closed))->min('createdAt');
                $openAtStart[$id] = Carbon::parse($first);
            }
        }

        // Linha do tempo de cada conversa: mensagens que abrem atendimento e encerramentos, em ordem.
        $events = [];
        if ($ids) {
            foreach (SupportMessage::admin()->whereIn('conversationId', $ids)->where('createdAt', '>=', $from)->where($opening)->get(['conversationId', 'createdAt']) as $m) {
                $events[$m->conversationId][] = ['at' => $m->createdAt, 'kind' => 'in'];
            }
            foreach ($closes()->whereIn('entityId', $ids)->where('createdAt', '>=', $from)->get(['entityId', 'createdAt', 'actorId', 'after']) as $l) {
                $after = is_array($l->after) ? $l->after : [];
                $events[$l->entityId][] = ['at' => $l->createdAt, 'kind' => 'close', 'actor' => ($after['motivo'] ?? null) === 'equipe' ? $l->actorId : null, 'withoutTeam' => ($after['semEquipe'] ?? false) === true];
            }
        }

        $sessions = [];
        $resolutions = [];
        foreach ($ids as $id) {
            $list = $events[$id] ?? [];
            usort($list, static fn ($a, $b) => $a['at'] <=> $b['at']);
            $start = $openAtStart[$id] ?? null;
            foreach ($list as $e) {
                if ($e['kind'] === 'in') {
                    if (! $start) {
                        $start = $e['at'];
                        $sessions[] = ['conversationId' => $id, 'start' => $start, 'end' => null];
                    }

                    continue;
                }
                if ($start) {
                    foreach ($sessions as &$s) {
                        if ($s['conversationId'] === $id && $s['end'] === null) {
                            $s['end'] = $e['at'];
                        }
                    }
                    unset($s);
                    $resolutions[] = ['at' => $e['at'], 'seconds' => max(0, $e['at']->getTimestamp() - $start->getTimestamp()), 'actor' => $e['actor'], 'withoutTeam' => $e['withoutTeam']];
                    $start = null;
                }
            }
        }

        // Mensagens da equipe: no período (volume por atendente) e desde a abertura mais antiga (primeira resposta).
        $since = $from->copy();
        foreach ($sessions as $s) {
            $since = $s['start']->lt($since) ? $s['start']->copy() : $since;
        }
        $replies = SupportMessage::admin()->whereIn('conversationId', $scope)->where('createdAt', '>=', $since)->where($human)->orderBy('createdAt')
            ->get(['conversationId', 'senderId', 'createdAt']);
        $byConversation = [];
        foreach ($replies as $r) {
            $byConversation[$r->conversationId][] = $r;
        }

        $agents = [];
        $agent = static function (?string $id) use (&$agents) {
            $key = $id ?? '';
            $agents[$key] ??= ['id' => $id, 'sessions' => [], 'replies' => 0, 'firstReplies' => 0, 'firstSeconds' => 0, 'closed' => 0, 'ratingSum' => 0, 'ratingCount' => 0];

            return $key;
        };
        foreach ($replies as $r) {
            if ($r->createdAt->gte($from)) {
                $agents[$agent($r->senderId)]['replies']++;
            }
        }

        $firstTimes = [];
        $unanswered = 0;
        foreach ($sessions as $s) {
            $first = null;
            foreach ($byConversation[$s['conversationId']] ?? [] as $r) {
                if ($r->createdAt->lt($s['start']) || ($s['end'] && $r->createdAt->gt($s['end']))) {
                    continue;
                }
                $agents[$agent($r->senderId)]['sessions'][$s['conversationId'].'@'.$s['start']->getTimestamp()] = true;
                $first ??= $r;
            }
            if (! $first) {
                $unanswered++;

                continue;
            }
            $seconds = max(0, $first->createdAt->getTimestamp() - $s['start']->getTimestamp());
            $firstTimes[] = $seconds;
            $k = $agent($first->senderId);
            $agents[$k]['firstReplies']++;
            $agents[$k]['firstSeconds'] += $seconds;
        }
        foreach ($resolutions as $r) {
            if ($r['actor']) {
                $agents[$agent($r['actor'])]['closed']++;
            }
        }

        // Notas do período: a de cada encerramento, atribuída a quem escreveu por último na conversa antes da nota.
        $ratings = AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('action', 'support.rating')->whereIn('entityId', $scope)->where('createdAt', '>=', $from)
            ->orderBy('createdAt')->get(['entityId', 'createdAt', 'after']);
        $distribution = array_fill(1, 5, 0);
        $ratingSum = 0;
        $comments = [];
        foreach ($ratings as $l) {
            $after = is_array($l->after) ? $l->after : [];
            $score = max(1, min(5, (int) ($after['nota'] ?? 0)));
            $distribution[$score]++;
            $ratingSum += $score;
            $last = SupportMessage::admin()->where('conversationId', $l->entityId)->where($human)->where('createdAt', '<=', $l->createdAt)->orderByDesc('createdAt')->value('senderId');
            if ($last) {
                $k = $agent($last);
                $agents[$k]['ratingSum'] += $score;
                $agents[$k]['ratingCount']++;
            }
            if (! empty($after['comentario']) && is_string($after['comentario'])) {
                $comments[] = ['at' => $l->createdAt, 'score' => $score, 'comment' => $after['comentario']];
            }
        }
        $requested = SupportMessage::admin()->whereIn('conversationId', $scope)->where('createdAt', '>=', $from)->where('direction', 'OUT')->where('action', 'rating_request')
            ->where(static fn ($q) => $q->whereNull('status')->orWhere('status', '!=', 'failed'))->count();

        // Série diária (dias de São Paulo).
        $daily = [];
        $day = Carbon::now(self::TZ)->startOfDay()->subDays($days - 1);
        for ($i = 0; $i < $days; $i++, $day->addDay()) {
            $daily[$day->toDateString()] = ['date' => $day->toDateString(), 'sessions' => 0, 'resolved' => 0, 'inbound' => 0, 'replies' => 0];
        }
        $dayOf = static fn (Carbon $at) => $at->copy()->setTimezone(self::TZ)->toDateString();
        foreach ($sessions as $s) {
            if (isset($daily[$dayOf($s['start'])])) {
                $daily[$dayOf($s['start'])]['sessions']++;
            }
        }
        foreach ($resolutions as $r) {
            $daily[$dayOf($r['at'])]['resolved']++;
        }
        foreach (SupportMessage::admin()->whereIn('conversationId', $scope)->where('createdAt', '>=', $from)->where('direction', 'IN')->whereNotIn('type', SupportIntents::SILENT)->pluck('createdAt') as $at) {
            $daily[$dayOf($at)]['inbound']++;
        }
        foreach ($replies as $r) {
            if ($r->createdAt->gte($from)) {
                $daily[$dayOf($r->createdAt)]['replies']++;
            }
        }

        $buckets = array_map(static fn ($b) => ['label' => $b['label'], 'count' => 0], self::BUCKETS);
        foreach ($firstTimes as $t) {
            foreach (self::BUCKETS as $i => $b) {
                if ($b['max'] === null || $t <= $b['max']) {
                    $buckets[$i]['count']++;
                    break;
                }
            }
        }

        $names = User::admin()->whereIn('id', array_filter(array_keys($agents)))->pluck('name', 'id')->all();
        $agentRows = array_map(static fn ($a) => [
            'id' => $a['id'],
            'name' => $a['id'] ? ($names[$a['id']] ?? 'Usuário removido') : 'Sem identificação',
            'sessions' => count($a['sessions']),
            'replies' => $a['replies'],
            'firstReplies' => $a['firstReplies'],
            'firstResponseAvg' => $a['firstReplies'] ? (int) round($a['firstSeconds'] / $a['firstReplies']) : null,
            'closed' => $a['closed'],
            'ratingAvg' => $a['ratingCount'] ? round($a['ratingSum'] / $a['ratingCount'], 2) : null,
            'ratingCount' => $a['ratingCount'],
        ], array_values($agents));
        usort($agentRows, static fn ($a, $b) => [$b['sessions'], $b['replies']] <=> [$a['sessions'], $a['replies']]);

        $resolutionTimes = array_column($resolutions, 'seconds');
        $count = count($ratings);

        return [
            'period' => ['days' => $days, 'from' => $from->toIso8601ZuluString(), 'to' => $now->toIso8601ZuluString(), 'timezone' => self::TZ],
            'channel' => $channel,
            'channels' => $this->channelOptions(),
            'totals' => [
                'sessions' => count($sessions),
                'open' => count(array_filter($sessions, static fn ($s) => $s['end'] === null)),
                'unanswered' => $unanswered,
                'resolved' => count($resolutions),
                'resolvedWithoutTeam' => count(array_filter($resolutions, static fn ($r) => $r['withoutTeam'])),
                'inbound' => array_sum(array_column($daily, 'inbound')),
                'replies' => array_sum(array_column($daily, 'replies')),
                'firstResponse' => self::stats($firstTimes),
                'resolution' => self::stats($resolutionTimes),
            ],
            'daily' => array_values($daily),
            'firstResponseBuckets' => $buckets,
            'agents' => $agentRows,
            'ratings' => [
                'count' => $count,
                'average' => $count ? round($ratingSum / $count, 2) : null,
                'requested' => $requested,
                'distribution' => array_map(static fn ($s) => ['score' => $s, 'count' => $distribution[$s]], [5, 4, 3, 2, 1]),
                'comments' => array_slice(array_reverse($comments), 0, 10),
            ],
        ];
    }

    /** @param  list<int>  $values  @return array{count: int, average: int|null, median: int|null} */
    private static function stats(array $values): array
    {
        if (! $values) {
            return ['count' => 0, 'average' => null, 'median' => null];
        }
        sort($values);
        $n = count($values);
        $median = $n % 2 ? $values[intdiv($n, 2)] : (int) round(($values[$n / 2 - 1] + $values[$n / 2]) / 2);

        return ['count' => $n, 'average' => (int) round(array_sum($values) / $n), 'median' => $median];
    }
}
