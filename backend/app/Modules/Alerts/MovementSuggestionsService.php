<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\CourtHearings;
use App\Core\Shared\Permissions;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\Movement;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Activities\CourtHearingMatch;
use Illuminate\Database\Eloquent\Builder;

/** As sugestões refletem as audiências atuais, inclusive depois de concluir/cancelar uma atividade (movement-suggestions.service.ts). */
class MovementSuggestionsService
{
    private const DETAIL_FIELDS = ['time', 'previousDate', 'previousTime', 'modality', 'location', 'courthouse', 'courtRoom', 'meetingUrl'];

    private const MOVEMENT_SELECT = ['id', 'matterId', 'instanceId', 'contentHtml', 'occurredAt'];

    private static function ordered(Builder $query): Builder
    {
        return $query->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id');
    }

    private static function sameTime(?string $a, ?string $b): bool
    {
        return ! $a || ! $b || $a === $b;
    }

    /**
     * `newer` (mais recente) e `older` descrevem a mesma audiência: mesma data (e horário, quando ambos o têm),
     * qualquer que seja o tipo identificado; sem data em comum, compara o tipo e a data anterior da redesignação.
     *
     * @param  array<string, mixed>  $newer
     * @param  array<string, mixed>  $older
     */
    private static function sameHearing(array $newer, array $older): bool
    {
        if ($newer['date'] && $older['date'] && $newer['date'] === $older['date'] && self::sameTime($newer['time'], $older['time'])) {
            return true;
        }
        if (! CourtHearingMatch::compatibleHearingTitles($newer['title'], $older['title'])) {
            return false;
        }
        if ($newer['event'] === 'RESCHEDULED' && $newer['previousDate']) {
            return $newer['previousDate'] === $older['date'] && self::sameTime($newer['previousTime'], $older['time']);
        }
        if ($newer['event'] === 'CANCELED') {
            return ! $newer['date'] && self::sameTime($newer['time'], $older['time']);
        }

        return ! $newer['date'] && ! $older['date'] && self::sameTime($newer['time'], $older['time']);
    }

    /**
     * `withFeedback: false` devolve as sugestões sem o filtro do histórico (para registrar um voto sobre elas).
     *
     * @param  list<array<string, mixed>>  $rows  linhas de Alert em array
     * @return list<array<string, mixed>>
     */
    public function decorate(array $rows, bool $withFeedback = true): array
    {
        $matterIds = array_values(array_unique(array_filter(array_column($rows, 'movementMatterId'))));
        if ($matterIds === []) {
            return $rows;
        }
        $member = Ctx::member();
        $matters = Matter::query()->whereIn('id', $matterIds)->where(ActivityUtils::visibleMatterWhere($member))->get(['id', 'title', 'cnjNumber'])->map(static fn ($m) => $m->toArray())->all();
        $visibleIds = array_column($matters, 'id');
        // A mesma audiência pode aparecer em avisos individuais de páginas diferentes.
        // Compara todos os andamentos já notificados, mantendo só a sugestão mais recente.
        $related = Alert::query()->where('userId', Ctx::userId())->whereIn('movementMatterId', $visibleIds)->get(['movementIds', 'handledMovementIds'])->map(static fn ($a) => ['movementIds' => $a->movementIds, 'handledMovementIds' => $a->handledMovementIds])->all();
        $notified = [...$related, ...$rows];
        $handled = [];
        $wanted = [];
        foreach ($notified as $row) {
            foreach ($row['handledMovementIds'] ?? [] as $id) {
                $handled[$id] = true;
            }
            foreach ($row['movementIds'] ?? [] as $id) {
                $wanted[$id] = true;
            }
        }
        $movements = self::ordered(Movement::query()->whereIn('id', array_keys($wanted))->whereIn('matterId', $visibleIds)->where('source', 'AUTOMATIC'))->get(self::MOVEMENT_SELECT)->all();
        $byMatter = array_column($matters, null, 'id');
        $byMovement = $this->suggest($visibleIds, $movements, $handled, $withFeedback);

        return array_map(static function (array $row) use ($byMatter, $movements, $byMovement) {
            $matterId = $row['movementMatterId'] ?? null;
            if (! $matterId) {
                return $row;
            }
            $matter = $byMatter[$matterId] ?? null;
            if (! $matter) {
                return array_merge($row, ['body' => null, 'link' => null, 'matter' => null, 'hearingSuggestions' => []]);
            }
            // O texto corresponde ao andamento deste aviso, sem corte e sem conteúdo de outro grupo.
            $latest = null;
            foreach ($movements as $movement) {
                if ($movement->matterId === $matter['id'] && in_array($movement->id, $row['movementIds'], true)) {
                    $latest = $movement;
                    break;
                }
            }
            $body = $latest ? CourtHearings::courtMovementText($latest->contentHtml) : $row['body'];
            $hearingSuggestions = [];
            foreach ($row['movementIds'] as $id) {
                if (isset($byMovement[$id])) {
                    $hearingSuggestions[] = $byMovement[$id];
                }
            }

            return array_merge($row, ['body' => $body, 'matter' => $matter, 'hearingSuggestions' => $hearingSuggestions]);
        }, $rows);
    }

    /**
     * Sugestões da lista de andamentos do processo. Valem as mesmas regras do aviso, mas sem depender de o usuário
     * tê-lo recebido; assim, uma criação só aparece sem aviso para audiência futura, e o histórico de um processo
     * recém-vinculado não vira uma lista de audiências que já aconteceram.
     *
     * @return list<array<string, mixed>>
     */
    public function forMatter(string $matterId, bool $withFeedback = true): array
    {
        $this->visibleMatter($matterId);
        $alerts = Alert::query()->where('userId', Ctx::userId())->where('movementMatterId', $matterId)->get(['movementIds', 'handledMovementIds']);
        // Só andamentos que citam audiência: evita carregar todo o histórico do processo.
        $movements = self::ordered(Movement::query()->where('matterId', $matterId)->where('source', 'AUTOMATIC')->where('contentHtml', 'ilike', '%audi%'))->get(self::MOVEMENT_SELECT)->all();
        $handled = [];
        $notified = [];
        foreach ($alerts as $alert) {
            foreach ($alert->handledMovementIds as $id) {
                $handled[$id] = true;
            }
            foreach ($alert->movementIds as $id) {
                $notified[$id] = true;
            }
        }
        $today = ActivityUtils::spToday();
        $suggestions = $this->suggest([$matterId], $movements, $handled, $withFeedback);

        return array_values(array_filter($suggestions, static fn (array $item) => $item['action'] !== 'CREATE' || isset($notified[$item['movementId']]) || (! empty($item['date']) && $item['date'] >= $today)));
    }

    /** Confere que o andamento é deste processo e que o usuário pode ver o processo. */
    public function assertMovement(string $matterId, string $movementId): void
    {
        $this->visibleMatter($matterId);
        if (! Movement::query()->where('id', $movementId)->where('matterId', $matterId)->exists()) {
            throw Errors::notFound('Andamento não encontrado.');
        }
    }

    private function visibleMatter(string $matterId): void
    {
        if (! Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->exists()) {
            throw Errors::notFound('Processo não encontrado.');
        }
    }

    /**
     * `movements` chega do mais recente para o mais antigo: a primeira sugestão de cada audiência é a que vale.
     *
     * @param  list<string>  $matterIds
     * @param  list<Movement>  $movements
     * @param  array<string, true>  $handled
     * @return array<string, array<string, mixed>> por id do andamento, na ordem de inserção
     */
    private function suggest(array $matterIds, array $movements, array $handled, bool $withFeedback): array
    {
        $member = Ctx::member();
        $hearings = Activity::query()->whereIn('matterId', $matterIds)->where('type', 'HEARING')->whereNull('deletedAt')->orderBy('startAt')->orderBy('id')
            ->get(['id', 'matterId', 'title', 'type', 'status', 'startAt', 'allDay', 'sourceMovementId', 'createdById', 'responsibleId', 'responsibleTeamId']);
        // A lista completa só evita sugerir de novo um andamento já convertido. Como candidatas, valem apenas as
        // audiências que o usuário vê em /activities: a ligada a atendimento de processo restrito fica oculta.
        $visible = $hearings->isNotEmpty()
            ? Activity::query()->whereIn('id', $hearings->pluck('id')->all())->where(ActivityUtils::visibleActivityWhere($member))->pluck('id')->flip()
            : collect();
        $byMovement = [];
        foreach ($matterIds as $matterId) {
            $active = $hearings->filter(static fn ($h) => $h->matterId === $matterId && $h->status === 'OPEN' && isset($visible[$h->id]))->values()->all();
            /** @var array<string, list<array{detection: array<string, mixed>, movement: Movement}>> $seen */
            $seen = [];
            foreach ($movements as $movement) {
                if ($movement->matterId !== $matterId) {
                    continue;
                }
                $detection = CourtHearings::detectCourtHearing($movement->contentHtml);
                if (! $detection) {
                    continue;
                }
                $instance = $movement->instanceId ?? 'ROOT';
                // Uma alteração mais recente da mesma audiência substitui a sugestão anterior, e dois andamentos sobre
                // a mesma audiência (designação e intimação, ou o mesmo ato recebido de duas fontes) geram uma só.
                $keptIndex = null;
                foreach ($seen[$instance] ?? [] as $i => $entry) {
                    if (self::sameHearing($entry['detection'], $detection)) {
                        $keptIndex = $i;
                        break;
                    }
                }
                if ($keptIndex !== null) {
                    // A sugestão mantida herda o que só o andamento repetido trouxe (horário, local, link).
                    if ($seen[$instance][$keptIndex]['detection']['event'] !== 'CANCELED' && $seen[$instance][$keptIndex]['detection']['date'] === $detection['date']) {
                        foreach (self::DETAIL_FIELDS as $field) {
                            if (! $seen[$instance][$keptIndex]['detection'][$field] && $detection[$field]) {
                                $seen[$instance][$keptIndex]['detection'][$field] = $detection[$field];
                            }
                        }
                    }

                    continue;
                }
                $seen[$instance][] = ['detection' => $detection, 'movement' => $movement];
            }
            foreach ($seen as $entries) {
                foreach ($entries as ['detection' => $detection, 'movement' => $movement]) {
                    if (isset($handled[$movement->id])) {
                        continue;
                    }
                    if ($hearings->contains(static fn ($h) => $h->sourceMovementId === $movement->id)) {
                        continue;
                    }
                    $plan = CourtHearingMatch::planCourtHearing($detection, $active);
                    if (! $plan) {
                        continue;
                    }
                    ['action' => $action, 'candidates' => $candidates] = $plan;
                    $activities = $action === 'CREATE' ? [] : array_map(static fn ($h) => [
                        'id' => $h->id, 'title' => $h->title, 'startAt' => $h->startAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
                        'canApply' => $action === 'CANCEL' ? Permissions::canCompleteActivity($member, $h) : Permissions::canEditActivity($member, $h),
                    ], $candidates);
                    $excerpt = mb_substr((string) preg_split('~\n\s*Movimentado por:~iu', CourtHearings::courtMovementText($movement->contentHtml), 2)[0], 0, 2000);
                    $byMovement[$movement->id] = array_merge($detection, [
                        'movementId' => $movement->id,
                        'action' => $action,
                        'activities' => $activities,
                        'excerpt' => $excerpt !== '' ? $excerpt : null,
                        'canApply' => $action === 'CREATE' ? Permissions::canCreateActivity($member, 'HEARING') : array_filter($activities, static fn ($a) => $a['canApply']) !== [],
                    ]);
                }
            }
        }
        if ($withFeedback && $byMovement !== []) {
            // O histórico de votos do escritório oculta sugestões recusadas e ajusta a confiança de cada regra.
            $index = HearingFeedback::loadHearingFeedback(array_keys($byMovement), array_values(array_unique(array_column($byMovement, 'rule'))));
            foreach ($byMovement as $id => $suggestion) {
                $adjusted = HearingFeedback::applyHearingFeedback($suggestion, $index, Ctx::userId());
                if ($adjusted) {
                    $byMovement[$id] = $adjusted;
                } else {
                    unset($byMovement[$id]);
                }
            }
        }

        return $byMovement;
    }
}
