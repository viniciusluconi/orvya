<?php

namespace App\Modules\Reviews\Review;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Support\Pagination;
use App\Models\AdminTask;
use App\Models\ModuleReview;
use App\Models\User;
use App\Modules\Reviews\Ai\AiProviders;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Tasks\ExecutorStatus;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;

/**
 * Regras das revisões por IA: pré-requisitos, a IA de cada revisão (ChatGPT, Codex CLI, Anthropic ou Claude Code, com
 * o modelo e a força escolhidos no modal "Revisar", {@see AiProviders}), uma revisão por vez (garantida no banco pelo
 * índice único parcial de "ModuleReview"), intervalo mínimo por alvo depois de concluída como íntegra, fila para o
 * executor, retomada da revisão interrompida pelo executor, cancelamento, sinal de vida e a apresentação para o
 * painel. Revisões nunca commitam, enviam nem publicam nada.
 */
class ModuleReviewService
{
    public const ACTIVE = ['QUEUED', 'RUNNING'];

    /** Só a revisão íntegra impõe o intervalo: a que terminou sem concluir pode continuar numa nova revisão já. */
    public const COOLDOWN_STATUSES = ['INTEGRO'];

    /** Quantas vezes uma revisão interrompida pelo executor (reinício, nova versão, falha) volta para a fila. */
    public const MAX_RESUMES = 5;

    public const STATUS_LABEL = [
        'QUEUED' => 'Na fila',
        'RUNNING' => 'Em andamento',
        'INTEGRO' => 'Íntegro',
        'NAO_INTEGRO' => 'Não íntegro',
        'ERROR' => 'Erro',
        'CANCELED' => 'Cancelada',
    ];

    public function __construct(
        protected AnthropicService $ai,
        protected CheckRunner $checks,
        protected ExecutorStatus $executor,
        protected AuditService $audit,
        protected RateLimitService $rate,
        protected ?AiProviders $providers = null,
    ) {
        $this->providers ??= app(AiProviders::class);
    }

    private static function iso(mixed $at): ?string
    {
        return $at ? Carbon::parse($at)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;
    }

    /**
     * Pré-requisitos que faltam para revisar (aviso no painel e recusa ao iniciar): o executor, o repositório, as
     * verificações e pelo menos uma IA pronta. O que falta em cada IA aparece no modal "Revisar", ao lado dela.
     */
    public function blockers(): array
    {
        $out = [];
        $executor = $this->executor->get();
        if (! $executor['available']) {
            $out[] = 'O executor de revisões não está em execução. Suba o serviço reviewer (perfil review do Docker Compose).';
        } else {
            $ws = $executor['workspace'] ?? null;
            if (! ($ws['isRepo'] ?? false)) {
                $out[] = 'O executor não encontrou o repositório do Orvya em REVIEW_WORKSPACE.';
            } elseif (! empty($ws['problem'])) {
                $out[] = (string) $ws['problem'];
            }
        }
        if ($executor['available'] && ! $executor['checks']['available']) {
            $out[] = 'O contêiner de verificações (review-checks) não está em execução: sem ele nenhuma revisão pode concluir como íntegra.';
        }
        $reasons = [];
        foreach (array_keys(AiProviders::REVIEW) as $provider) {
            if (($why = $this->providers->reason($provider, $executor)) === null) {
                $reasons = [];
                break;
            }
            $reasons[] = AiProviders::REVIEW[$provider]['label'].': '.$why;
        }
        if ($reasons) {
            $out[] = 'Nenhuma IA está pronta para revisar. Configure uma em Integrações › OpenAI ou Integrações › Anthropic.';
            array_push($out, ...$reasons);
        }

        return $out;
    }

    /** @return array<string, ModuleReview> última revisão de cada alvo */
    public function latestPerTarget(): array
    {
        $rows = ModuleReview::admin()->select(['id', 'targetKey', 'status', 'startedAt', 'finishedAt', 'queuedAt'])
            ->whereIn('id', static fn ($q) => $q->from('ModuleReview')->selectRaw('(array_agg("id" ORDER BY "queuedAt" DESC))[1]')->groupBy('targetKey'))
            ->get();

        return $rows->keyBy('targetKey')->all();
    }

    public static function availableAt(ModuleReview $r): ?Carbon
    {
        if (! in_array($r->status, self::COOLDOWN_STATUSES, true) || ! $r->finishedAt) {
            return null;
        }
        $at = Carbon::parse($r->finishedAt)->addMinutes((int) config('reviews.cooldown_minutes', 60));

        return $at->isFuture() ? $at : null;
    }

    public function active(): ?ModuleReview
    {
        return ModuleReview::admin()->whereIn('status', self::ACTIVE)->first();
    }

    /** Catálogo da área Revisões por IA: alvos com a última revisão, pré-requisitos e a revisão ativa. */
    public function catalog(): array
    {
        $this->reapStale();
        $latest = $this->latestPerTarget();
        $active = $this->active();
        $last = ModuleReview::admin()->whereNotNull('mode')->orderByDesc('queuedAt')->value('mode');
        $choices = $this->providers->catalog($this->executor->get(), is_string($last) ? $last : null);

        return [
            'targets' => array_map(static function (ReviewTarget $t) use ($latest) {
                $r = $latest[$t->key] ?? null;

                return [
                    'key' => $t->key,
                    'kind' => $t->kind,
                    'name' => $t->name,
                    'scope' => $t->scope,
                    'docPath' => $t->docPath,
                    'lastReview' => $r ? ['id' => $r->id, 'status' => $r->status, 'finishedAt' => self::iso($r->finishedAt), 'startedAt' => self::iso($r->startedAt), 'availableAt' => self::iso(self::availableAt($r))] : null,
                ];
            }, ReviewCatalog::all()),
            'blockers' => $this->blockers(),
            'running' => $active ? ['id' => $active->id, 'key' => $active->targetKey, 'status' => $active->status] : null,
            'settings' => ['mode' => $this->ai->mode(), 'model' => $this->ai->model(), 'modelLabel' => $this->ai->modelLabel(), 'effort' => mb_strtolower((string) preg_replace('/\s*\(.*\)$/', '', AnthropicService::EFFORTS[ReviewAgent::effectiveEffort($this->ai)] ?? ''))],
            // Opções do modal "Revisar": cada IA com a situação, os modelos, as forças e a sugestão.
            'providers' => $choices['providers'],
            'defaultProvider' => $choices['default'],
            'efforts' => array_map(static fn ($id, $label) => ['id' => $id, 'label' => $label], array_keys(AiProviders::EFFORTS), AiProviders::EFFORTS),
        ];
    }

    /**
     * Coloca a revisão na fila do executor, com a IA, o modelo e a força escolhidos. Sem a escolha (chamadas antigas),
     * vale a integração Anthropic: o modo, o modelo e o esforço dela (no mínimo alto).
     */
    public function start(string $key, ?string $provider = null, ?string $model = null, ?string $effort = null): array
    {
        $target = ReviewCatalog::find($key);
        if (! $target) {
            throw Errors::notFound('Módulo ou integração não encontrado no catálogo de revisões.', 'REVIEW_TARGET_NOT_FOUND');
        }
        $this->rate->hit('sa:review:'.Ctx::userId(), 10, 600);
        $this->reapStale();
        if ($blockers = $this->blockers()) {
            throw Errors::rule('REVIEW_BLOCKED', $blockers[0], ['blockers' => $blockers]);
        }
        if ($active = $this->active()) {
            throw Errors::conflict('REVIEW_ACTIVE', 'Já existe uma revisão '.($active->status === 'QUEUED' ? 'na fila' : 'em andamento').' ('.(ReviewCatalog::find($active->targetKey)?->name ?? $active->targetKey).'). Aguarde terminar.');
        }
        if (AdminTask::admin()->where('kind', 'like', 'git.%')->whereIn('status', ['QUEUED', 'RUNNING'])->exists()) {
            throw Errors::conflict('GIT_TASK_ACTIVE', 'Há uma operação de Git em andamento. Aguarde terminar para iniciar a revisão.');
        }
        $explicit = $provider !== null || $model !== null || $effort !== null;
        $provider ??= $this->ai->mode();
        if (! AiProviders::exists($provider)) {
            throw Errors::field('provider', 'Escolha uma das integrações de IA oferecidas.');
        }
        $label = AiProviders::REVIEW[$provider]['label'];
        if (($why = $this->providers->reason($provider, $this->executor->get())) !== null) {
            throw Errors::rule('REVIEW_PROVIDER_UNAVAILABLE', "{$label}: {$why}", ['provider' => $provider]);
        }
        $model ??= $this->providers->defaultModel($provider);
        if (! isset(AiProviders::models($provider)[$model])) {
            throw Errors::field('model', "Escolha um dos modelos oferecidos para {$label}.");
        }
        $effort ??= $explicit ? $this->providers->defaultEffort($provider, $model) : ReviewAgent::effectiveEffort($this->ai);
        if (! AiProviders::accepts($provider, $model, $effort)) {
            throw Errors::field('effort', 'Este modelo não aceita a força escolhida.');
        }
        $last = ModuleReview::admin()->where('targetKey', $key)->orderByDesc('queuedAt')->first();
        if ($last && ($at = self::availableAt($last))) {
            throw Errors::rule('REVIEW_COOLDOWN', ($target->isIntegration() ? 'Esta integração foi revisada' : 'Este módulo foi revisado').' há pouco. Nova revisão disponível a partir de '.$at->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i').'.', ['availableAt' => self::iso($at)]);
        }
        try {
            $review = Db::adminTx(fn () => ModuleReview::admin()->create([
                'targetKey' => $key,
                'status' => 'QUEUED',
                'requestedById' => Ctx::userId(),
                'model' => $model,
                'effort' => $effort,
                'mode' => $provider,
            ]));
        } catch (QueryException $e) {
            // Índice único parcial: outra requisição colocou uma revisão na fila ao mesmo tempo.
            if (($e->errorInfo[0] ?? null) === '23505') {
                throw Errors::conflict('REVIEW_ACTIVE', 'Já existe uma revisão na fila ou em andamento. Aguarde terminar.');
            }
            throw $e;
        }
        ReviewTools::appendLog($review->id, 'Na fila do executor de revisões (pedida por '.(Ctx::get()->userName ?? 'um administrador').'), com '.AiProviders::label($provider).', '.$model.' e força '.mb_strtolower((string) preg_replace('/\s*\(.*\)$/', '', AiProviders::EFFORTS[$effort] ?? $effort)).'.');
        $this->audit->log(['action' => 'review.start', 'entity' => 'ModuleReview', 'entityId' => $review->id, 'tenantId' => null, 'after' => ['targetKey' => $key, 'model' => $review->model, 'effort' => $review->effort, 'mode' => $review->mode]]);

        return $this->row($review->refresh());
    }

    public function cancel(string $id): array
    {
        $review = ModuleReview::admin()->find($id) ?? throw Errors::notFound('Revisão não encontrada.');
        if ($review->status === 'QUEUED') {
            $summary = $review->startedAt ? 'Revisão cancelada na fila, quando ia continuar. As alterações feitas até ali continuam no código local, com os originais guardados.' : 'Revisão cancelada antes de começar.';
            $done = ModuleReview::admin()->whereKey($id)->where('status', 'QUEUED')->update(['status' => 'CANCELED', 'cancelRequested' => true, 'finishedAt' => now(), 'summary' => $summary]);
            if ($done) {
                ReviewTools::appendLog($id, 'Cancelada na fila por '.(Ctx::get()->userName ?? 'um administrador').'.');
            }
        } elseif ($review->status === 'RUNNING') {
            ModuleReview::admin()->whereKey($id)->update(['cancelRequested' => true]);
            ReviewTools::appendLog($id, 'Cancelamento pedido por '.(Ctx::get()->userName ?? 'um administrador').'.');
        } else {
            throw Errors::rule('REVIEW_FINISHED', 'Esta revisão já terminou.');
        }
        $this->audit->log(['action' => 'review.cancel', 'entity' => 'ModuleReview', 'entityId' => $id, 'tenantId' => null, 'before' => ['status' => $review->status], 'after' => ['cancelRequested' => true]]);

        return $this->detail($id);
    }

    /** Revisões em andamento sem sinal de vida viram erro (o processo parou). */
    public function reapStale(): int
    {
        $limit = now()->subMinutes((int) config('reviews.stale_minutes', 30));
        $ids = ModuleReview::admin()->where('status', 'RUNNING')->whereNull('finishedAt')->where(static fn ($q) => $q->where('heartbeatAt', '<', $limit)->orWhereNull('heartbeatAt'))->pluck('id')->all();
        foreach ($ids as $id) {
            $this->abandon($id, 'O processo da revisão parou de responder (reinício do executor ou falha). As alterações feitas até ali continuam no código local, com os originais guardados.');
        }

        return count($ids);
    }

    /** Encerra como erro uma revisão cujo processo não existe mais (só se ninguém concluiu antes). */
    public function abandon(string $id, string $summary): bool
    {
        $done = ModuleReview::admin()->whereKey($id)->whereIn('status', self::ACTIVE)->whereNull('finishedAt')->update(['status' => 'ERROR', 'summary' => $summary, 'finishedAt' => now()]);
        if ($done) {
            ReviewTools::appendLog($id, $summary);
        }

        return (bool) $done;
    }

    /**
     * Revisão em andamento cujo processo parou por causa do executor (reinício, nova versão, falha do processo): volta
     * para a fila e continua de onde parou, com as alterações e os originais guardados e o mesmo prazo. Com o
     * cancelamento pedido, encerra como cancelada; depois de MAX_RESUMES retomadas ou fora do prazo, como erro.
     */
    public function requeue(string $id, string $why): bool
    {
        $r = ModuleReview::admin()->find($id, ['id', 'status', 'cancelRequested', 'startedAt', 'finishedAt', 'usage']);
        if (! $r || $r->status !== 'RUNNING' || $r->finishedAt) {
            return false;
        }
        $running = fn () => ModuleReview::admin()->whereKey($id)->where('status', 'RUNNING')->whereNull('finishedAt');
        if ($r->cancelRequested) {
            $done = $running()->update(['status' => 'CANCELED', 'finishedAt' => now(), 'summary' => ReviewAgent::CANCELED]);
            if ($done) {
                ReviewTools::appendLog($id, "{$why} O cancelamento pedido foi concluído.");
            }

            return (bool) $done;
        }
        $usage = is_array($r->usage) ? $r->usage : [];
        $resumes = (int) ($usage['resumes'] ?? 0);
        $deadline = Carbon::parse($r->startedAt ?? now())->addMinutes(ReviewAgent::maxMinutes());
        if ($resumes >= self::MAX_RESUMES || $deadline->isPast()) {
            return $this->abandon($id, $why.' '.($resumes >= self::MAX_RESUMES ? "A revisão já tinha sido retomada {$resumes} vezes" : 'O prazo da revisão terminou').'; as alterações feitas até ali continuam no código local, com os originais guardados, e uma nova revisão continua de onde esta parou.');
        }
        $usage['resumes'] = $resumes + 1;
        $done = $running()->update(['status' => 'QUEUED', 'heartbeatAt' => now(), 'usage' => json_encode($usage)]);
        if ($done) {
            ReviewTools::appendLog($id, $why.' A revisão voltou para a fila e continua de onde parou (retomada '.($resumes + 1).' de '.self::MAX_RESUMES.').');
        }

        return (bool) $done;
    }

    /** Executor: reserva a próxima revisão da fila (atômico). A retomada mantém o início, e com ele o prazo. */
    public function claimNext(): ?ModuleReview
    {
        $row = Db::admin()->selectOne(<<<'SQL'
            UPDATE "ModuleReview" SET "status" = 'RUNNING', "startedAt" = COALESCE("startedAt", now()), "heartbeatAt" = now(), "updatedAt" = now()
            WHERE "id" = (SELECT "id" FROM "ModuleReview" WHERE "status" = 'QUEUED' AND "cancelRequested" = false ORDER BY "queuedAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
            RETURNING "id"
            SQL);

        return $row ? ModuleReview::admin()->find($row->id) : null;
    }

    public function list(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $w = ModuleReview::admin();
        if (! empty($q['status']) && isset(self::STATUS_LABEL[$q['status']])) {
            $w->where('status', $q['status']);
        }
        if (! empty($q['target']) && is_string($q['target'])) {
            $w->where('targetKey', $q['target']);
        }
        if (! empty($q['q']) && is_string($q['q'])) {
            $w->where('summary', 'ilike', '%'.Db::likeEscape(trim($q['q'])).'%');
        }
        $total = (clone $w)->count();
        $rows = $w->orderByDesc('queuedAt')->offset($paging['skip'])->limit($paging['take'])
            ->get(['id', 'targetKey', 'status', 'summary', 'requestedById', 'model', 'effort', 'mode', 'queuedAt', 'startedAt', 'finishedAt', 'usage']);

        return ['data' => $rows->map(fn ($r) => $this->row($r))->values()->all(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    public function detail(string $id): array
    {
        $this->reapStale();
        $r = ModuleReview::admin()->find($id) ?? throw Errors::notFound('Revisão não encontrada.');
        $target = ReviewCatalog::find($r->targetKey);
        $checks = is_array($r->checks) ? $r->checks : [];

        return $this->row($r) + [
            'findings' => is_array($r->findings) ? array_values($r->findings) : [],
            'changedFiles' => array_values(array_map(static fn ($f) => is_array($f) ? (string) ($f['path'] ?? '') : (string) $f, is_array($r->changedFiles) ? $r->changedFiles : [])),
            // Na ordem da validação final (o JSONB não guarda a ordem das chaves).
            'checks' => array_values(array_map(static fn ($key) => ['key' => $key, 'label' => CheckRunner::CHECKS[$key] ?? $key, 'ok' => (bool) ($checks[$key]['ok'] ?? false)], array_merge(array_values(array_intersect(array_keys(CheckRunner::CHECKS), array_keys($checks))), array_values(array_diff(array_keys($checks), array_keys(CheckRunner::CHECKS)))))),
            'log' => (string) $r->log,
            'cancelRequested' => (bool) $r->cancelRequested,
            'heartbeatAt' => self::iso($r->heartbeatAt),
            'availableAt' => self::iso(self::availableAt($r)),
            'docPath' => $target?->docPath ?? '',
        ];
    }

    /** Diff de um arquivo alterado pela revisão (gravado pelo executor junto com a lista de arquivos). */
    public function diff(string $id, string $path): array
    {
        $r = ModuleReview::admin()->find($id, ['id', 'changedFiles']) ?? throw Errors::notFound('Revisão não encontrada.');
        foreach (is_array($r->changedFiles) ? $r->changedFiles : [] as $f) {
            if (is_array($f) && ($f['path'] ?? null) === $path) {
                return ['path' => $path, 'status' => $f['status'] ?? 'modified', 'diff' => (string) ($f['diff'] ?? '')];
            }
        }
        throw Errors::notFound('Este arquivo não foi alterado nesta revisão.');
    }

    public function row(ModuleReview $r): array
    {
        $target = ReviewCatalog::find($r->targetKey);
        $requester = $r->requestedById ? User::admin()->find($r->requestedById, ['id', 'name']) : null;
        $usage = is_array($r->usage) ? $r->usage : null;

        return [
            'id' => $r->id,
            'targetKey' => $r->targetKey,
            'targetName' => $target?->name ?? $r->targetKey,
            'kind' => $target?->kind ?? (str_starts_with($r->targetKey, ReviewTarget::INTEGRATION_PREFIX) ? 'integration' : 'module'),
            'status' => $r->status,
            'summary' => $r->summary,
            'requestedBy' => $requester ? ['id' => $requester->id, 'name' => $requester->name] : null,
            'model' => $r->model,
            'effort' => $r->effort,
            'mode' => $r->mode,
            'modeLabel' => $r->mode ? AiProviders::label($r->mode) : null,
            'queuedAt' => self::iso($r->queuedAt),
            'startedAt' => self::iso($r->startedAt),
            'finishedAt' => self::iso($r->finishedAt),
            'usage' => $usage ? ['input' => (int) ($usage['input'] ?? 0), 'output' => (int) ($usage['output'] ?? 0), 'cacheRead' => (int) ($usage['cacheRead'] ?? 0), 'cacheWrite' => (int) ($usage['cacheWrite'] ?? 0), 'turns' => (int) ($usage['turns'] ?? 0)] : null,
        ];
    }
}
