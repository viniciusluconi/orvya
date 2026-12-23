<?php

namespace App\Modules\Captain\Office;

use App\Core\Jobs\JobsService;
use App\Core\Services\FeatureAccess;
use App\Models\CaptainAccount;
use App\Models\CaptainPublicationTriage;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Modules\Alerts\AlertsService;
use App\Modules\Captain\CaptainSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Triagem automática das publicações (10/12/2026): a cada 5 minutos, as publicações que chegaram nos últimos
 * {@see WINDOW_DAYS} dias, ainda não tratadas e sem triagem, entram na fila; cada uma é lida pelo Assistente como no
 * botão "Resumir e sugerir prazo" ({@see OfficeTasks::autoTriage()}), e a lista e a página da publicação mostram a
 * urgência, o resumo e o prazo calculado com os feriados do escritório. Nada é criado na agenda: a pessoa confere e
 * adiciona.
 *
 * Só entra escritório com o Assistente liberado no plano, as funcionalidades Publicações e Triagem automática ligadas em
 * Configurações › Assistente e espaço na parte dos créditos reservada à triagem ({@see OfficeAccountService::triageRoom()}).
 * Sem espaço, quem recebe as publicações é avisado ({@see pausedNotice()}) e a tela de Publicações diz que ela parou.
 *
 * Desde 11/12/2026, a triagem automática que marca urgência ALTA gera uma notificação (categoria Publicações, com push
 * nos apps) para os destinatários da pesquisa da publicação ({@see urgentNotice()}). O texto não traz o conteúdo da
 * publicação nem o resumo, porque o push aparece na tela bloqueada: só o número do processo e o link.
 */
class OfficeTriage
{
    public const JOB = 'captain-publication-triage';

    public const CRON = 'captain-publication-triage-due';

    /** Publicações mais antigas do que isso não entram (a triagem é do que chega, não do acervo). */
    public const WINDOW_DAYS = 3;

    /** Publicações por escritório em cada volta, e o total da volta. */
    private const PER_TENANT = 15;

    private const PER_TICK = 120;

    public function __construct(
        private JobsService $jobs,
        private OfficePolicy $policy,
        private CaptainSettings $platform,
        private OfficeAccountService $account,
        private OfficeTasks $tasks,
        private AlertsService $alerts,
    ) {}

    /** Uma volta do cron: enfileira a triagem das publicações novas dos escritórios que a usam. */
    public function due(): array
    {
        if (! $this->platform->anyReady()) {
            return ['enfileiradas' => 0, 'motivo' => 'Assistente sem chave'];
        }
        // Por escritório: publicações paradas de quem não usa a triagem não podem ocupar o lugar das dos outros.
        $waiting = static fn () => Publication::admin()->from('Publication as p')
            ->where('p.createdAt', '>=', Carbon::now()->subDays(self::WINDOW_DAYS))
            ->where('p.status', 'RECEIVED')
            ->whereNotExists(static fn ($q) => $q->selectRaw('1')->from('CaptainPublicationTriage as t')->whereColumn('t.publicationId', 'p.id'));
        $queued = 0;
        foreach ($waiting()->groupBy('p.tenantId')->orderByRaw('min(p."createdAt")')->pluck('p.tenantId') as $tenantId) {
            $room = $this->room((string) $tenantId);
            if ($room === null) {
                continue;
            }
            if ($room < 1) {
                $this->pausedNotice((string) $tenantId);

                continue;
            }
            foreach ($waiting()->where('p.tenantId', $tenantId)->orderBy('p.createdAt')->limit(min($room, self::PER_TENANT))->pluck('p.id') as $id) {
                if ($queued >= self::PER_TICK) {
                    break 2;
                }
                $this->jobs->enqueue(self::JOB, ['publicationId' => $id, '__tenantId' => $tenantId], ['jobId' => 'captain-triage:'.$id, 'attempts' => 1, 'timeout' => 180, 'removeOnComplete' => ['age' => 600], 'removeOnFail' => ['age' => 3600]]);
                $queued++;
            }
        }

        return ['enfileiradas' => $queued];
    }

    /** Quantas o escritório pode triar agora (`null` quando não usa a triagem automática). */
    private function room(string $tenantId): ?int
    {
        if (! $this->platform->readyFor($tenantId) || ! $this->policy->availableFor($tenantId) || ! FeatureAccess::enabled('publications', $tenantId)) {
            return null;
        }
        $a = CaptainAccount::admin()->where('tenantId', $tenantId)->first();
        if ($a !== null) {
            if (! OfficeAccountService::triageOn($a)) {
                return null;
            }

            return $this->account->triageRoom($a);
        }

        // Sem preferências salvas: tudo ligado, com a parte reservada dos créditos do plano.
        return $this->account->triageRoomFor($tenantId);
    }

    /**
     * A triagem parou no limite de créditos e há publicação esperando: avisa, uma vez no mês, quem recebe as publicações
     * e os administradores. Sem isso, a falta do aviso de publicação urgente passaria por falta de urgência.
     */
    private function pausedNotice(string $tenantId): void
    {
        $admins = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isAdmin', true)->where('isCustomerPortal', false)->pluck('userId')->all();
        $recipients = PublicationSearch::admin()->where('tenantId', $tenantId)->where('isActive', true)->get(['recipientIds'])->flatMap(static fn ($s) => $s->recipientIds)->all();
        try {
            $this->alerts->notify([...$admins, ...$recipients], [
                'tenantId' => $tenantId,
                'category' => 'PUBLICATION',
                'prefKey' => 'publications',
                'important' => true,
                'dedupeKey' => 'captain-triage-paused:'.OfficeAccountService::monthStart()->setTimezone(OfficeAccountService::TZ)->format('Y-m'),
                'title' => 'Triagem automática das publicações parada',
                'body' => 'Acabou a parte dos créditos do mês que a triagem pode usar (80% do total, somando o chat). Até o dia 1º, as publicações chegam sem urgência, resumo nem prazo sugerido: confira cada uma.',
                'link' => '/app/publications',
            ]);
        } catch (Throwable $e) {
            Log::warning('Assistente: o aviso de triagem parada não saiu', ['tenantId' => $tenantId, 'erro' => $e->getMessage()]);
        }
    }

    /**
     * O job de uma publicação, no contexto do escritório dela.
     *
     * @param  array<string, mixed>  $data
     */
    public function run(array $data): array
    {
        $p = Publication::query()->where('id', (string) ($data['publicationId'] ?? ''))->first();
        if ($p === null || $p->status !== 'RECEIVED') {
            return ['situacao' => 'FORA'];
        }

        $status = $this->tasks->autoTriage($p);
        $notified = $status === 'OK' ? $this->urgentNotice($p) : 0;

        return ['situacao' => $status, 'avisados' => $notified];
    }

    /**
     * Aviso da publicação que a triagem automática marcou como urgente (ALTA), para quem recebe as publicações: os
     * destinatários da pesquisa que a trouxe ou, sem pesquisa (importada), os de todas as pesquisas ativas, como no aviso
     * de publicações recebidas. Sem destinatário, ninguém é avisado. Respeita a preferência "Publicações" de cada pessoa
     * (Meu perfil › Notificações) e não traz o conteúdo nem o resumo, só o número do processo.
     */
    private function urgentNotice(Publication $p): int
    {
        $t = CaptainPublicationTriage::query()->where('publicationId', $p->id)->where('status', 'OK')->first(['urgency']);
        if ($t?->urgency !== 'ALTA') {
            return 0;
        }
        $search = $p->searchId ? PublicationSearch::query()->where('id', $p->searchId)->first(['recipientIds']) : null;
        $recipients = $search?->recipientIds
            ?? PublicationSearch::query()->where('isActive', true)->get(['recipientIds'])->flatMap(static fn ($s) => $s->recipientIds)->all();
        $recipients = array_values(array_unique(array_filter($recipients, static fn ($id) => is_string($id) && $id !== '')));
        if ($recipients === []) {
            return 0;
        }
        $cnj = $p->cnjNumber ?: ($p->matterId ? Matter::query()->where('id', $p->matterId)->value('cnjNumber') : null);

        return $this->alerts->notify($recipients, [
            'tenantId' => $p->tenantId,
            'category' => 'PUBLICATION',
            'prefKey' => 'publications',
            'important' => true,
            'title' => 'Publicação urgente',
            'body' => $cnj ? "Processo $cnj. Abra o Orvya para ver o prazo sugerido pelo Assistente." : 'Abra o Orvya para ver o prazo sugerido pelo Assistente.',
            'link' => "/app/publications/{$p->id}",
        ]);
    }
}
