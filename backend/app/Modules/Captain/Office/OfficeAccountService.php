<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\MailTemplates;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\User;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Tools\RunService;
use App\Modules\Subscription\TenantLifecycleService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Preferências do Assistente no escritório (Configurações › Assistente): as funcionalidades ligadas, quem pode usar e o teto
 * mensal de créditos. A credencial é uma só, da plataforma, e nunca passa por aqui.
 *
 * Toda ação passa por {@see run()}: confere a disponibilidade, a permissão e o saldo de créditos (os do plano, ou o
 * teto do escritório se for menor), chama o motor na rota pedida ({@see OfficePolicy}) e registra o uso com o custo
 * real e os créditos cobrados. Chave recusada fica registrada em {@see CaptainSettings}, que é onde alguém pode trocá-la.
 */
class OfficeAccountService
{
    /**
     * `research`: a pesquisa em sites oficiais no chat. `triage`: a triagem automática das publicações que chegam
     * ({@see OfficeTriage}), que usa só a franquia do plano.
     */
    public const FEATURES = ['editor', 'publications', 'matters', 'copilot', 'knowledge', 'research', 'triage'];

    public const FEATURE_KIND = ['editor' => 'EDITOR', 'publications' => 'PUBLICATIONS', 'matters' => 'MATTERS', 'copilot' => 'COPILOT', 'knowledge' => 'KNOWLEDGE'];

    public const TZ = 'America/Sao_Paulo';

    /** Cobra o custo real, com o mínimo por pergunta. */
    public const CHARGE_QUESTION = 'question';

    /** Cobra o custo real, sem mínimo: as tarefas curtas do Leve que fazem parte de uma pergunta (rota, título). */
    public const CHARGE_EXACT = 'exact';

    /** Não cobra: a continuação de uma resposta depois de "Pode fazer". O custo fica registrado. */
    public const CHARGE_NONE = 'none';

    /** Parte dos créditos do mês que a triagem automática pode usar: o resto fica para quem pergunta. */
    public const TRIAGE_SHARE = 0.8;

    public function __construct(
        private OfficePolicy $policy,
        private OfficeLlm $llm,
        private OfficeLlmCli $cli,
        private CaptainSettings $platform,
        private AuditService $audit,
        private TenantLifecycleService $lifecycle,
    ) {}

    public function account(): CaptainAccount
    {
        return CaptainAccount::query()->first()
            ?? CaptainAccount::query()->create(['tenantId' => Ctx::tenantId(), 'features' => []]);
    }

    /** A funcionalidade está ligada nas preferências do escritório do contexto? (Sem preferências salvas, todas estão.) */
    public static function featureOn(string $feature): bool
    {
        $a = CaptainAccount::query()->first();

        return $a === null || self::features($a)[$feature];
    }

    /** @return array{editor: bool, publications: bool, matters: bool, copilot: bool, knowledge: bool, research: bool, triage: bool} */
    public static function features(CaptainAccount $a): array
    {
        $f = is_array($a->features) ? $a->features : [];
        $out = [];
        foreach (self::FEATURES as $k) {
            $out[$k] = ($f[$k] ?? true) !== false;
        }

        /** @var array{editor: bool, publications: bool, matters: bool, copilot: bool, knowledge: bool, research: bool, triage: bool} $out */
        return $out;
    }

    public static function monthStart(?string $month = null): Carbon
    {
        return $month !== null
            ? Carbon::createFromFormat('Y-m-d H:i:s', "$month-01 00:00:00", self::TZ)->utc()
            : Carbon::now(self::TZ)->startOfMonth()->utc();
    }

    /** @return Builder<CaptainUsage> */
    private static function monthQuery(string $tenantId, ?string $month)
    {
        $start = self::monthStart($month);
        $end = $start->copy()->setTimezone(self::TZ)->addMonth()->startOfMonth()->utc();

        return CaptainUsage::admin()->where('tenantId', $tenantId)->where('createdAt', '>=', $start)->where('createdAt', '<', $end);
    }

    /** Créditos gastos no mês. */
    public static function monthCredits(string $tenantId, ?string $month = null): float
    {
        return round((float) self::monthQuery($tenantId, $month)->sum('credits'), 3);
    }

    /** Respostas do mês que deram certo, sem as tarefas curtas do Leve (rota e título). */
    public static function monthActions(string $tenantId, ?string $month = null): int
    {
        return self::monthQuery($tenantId, $month)->where('status', 'OK')
            ->where(static fn ($q) => $q->whereNull('route')->orWhere('route', '!=', 'LIGHT'))->count();
    }

    /**
     * Saldo de créditos do mês: os do plano, ou o teto do escritório se for menor. `low` a partir de 20% do total;
     * `blocked` quando zerou.
     *
     * @return array{total: int, used: float, left: float, low: bool, blocked: bool}
     */
    public function balance(string $tenantId, ?CaptainAccount $a = null): array
    {
        $total = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['credits'];
        $limit = ($a ?? $this->account())->monthlyCreditLimit;
        if ($limit !== null) {
            $total = min($total, $limit);
        }
        $used = self::monthCredits($tenantId);
        $left = max(0.0, round($total - $used, 3));

        return ['total' => $total, 'used' => $used, 'left' => $left, 'low' => $left <= $total * OfficePolicy::LOW_CREDITS, 'blocked' => $left <= 0];
    }

    private static function blockedMessage(): string
    {
        return 'Os créditos do Assistente deste mês acabaram. Eles voltam no dia 1º do próximo mês.';
    }

    /** O que a tela do usuário precisa saber para mostrar os botões do Assistente e o saldo. */
    public function status(): array
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            return ['available' => false];
        }
        $a = $this->account();
        $allowed = $a->members === 'ALL' || Ctx::member()->isAdmin;
        $ready = $this->platform->readyFor($tenantId);
        $credits = $this->balance($tenantId, $a);

        return [
            'available' => true,
            'ready' => $ready,
            'canUse' => $allowed && ! $credits['blocked'],
            'features' => self::features($a),
            'credits' => $credits,
            'triagePaused' => $ready && $this->triagePaused($tenantId, $a),
            'reason' => ! $ready
                ? 'O Assistente está indisponível no momento. Tente mais tarde.'
                : (! $allowed ? 'Só os administradores do escritório usam o Assistente.' : ($credits['blocked'] ? self::blockedMessage() : null)),
        ];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $tenantId = Ctx::tenantId();
        $a = $this->account();
        $plan = $this->policy->forPlan(OfficePolicy::planOf($tenantId));

        return [
            'available' => $this->policy->availableFor($tenantId),
            'ready' => $this->platform->readyFor($tenantId),
            'features' => self::features($a),
            'members' => $a->members,
            'monthlyCreditLimit' => $a->monthlyCreditLimit,
            'triagePaused' => $this->triagePaused($tenantId, $a),
            'usage' => [
                'month' => Carbon::now(self::TZ)->format('Y-m'),
                'actions' => self::monthActions($tenantId),
                'planCredits' => $plan['credits'],
                ...$this->balance($tenantId, $a),
            ],
        ];
    }

    /** @param array<string, mixed> $input */
    public function save(array $input): array
    {
        $a = $this->account();
        $patch = [];
        if (isset($input['features'])) {
            $patch['features'] = [...self::features($a), ...array_intersect_key($input['features'], array_flip(self::FEATURES))];
        }
        if (isset($input['members'])) {
            $patch['members'] = $input['members'];
        }
        if (array_key_exists('monthlyCreditLimit', $input)) {
            $patch['monthlyCreditLimit'] = $input['monthlyCreditLimit'];
        }
        if ($patch !== []) {
            $a->update($patch);
            $this->audit->log(['action' => 'captain.account.update', 'entity' => 'CaptainAccount', 'entityId' => $a->id, 'after' => $patch]);
        }

        return $this->view();
    }

    /**
     * Quantas publicações a triagem automática ainda pode ler neste mês: o que sobra de {@see TRIAGE_SHARE} dos
     * créditos do mês (o resto fica para quem pergunta), dividido pelo mínimo cobrado por pergunta. O gasto de todo o
     * escritório conta, como contava na franquia em respostas.
     */
    public function triageRoom(CaptainAccount $a): int
    {
        return $this->triageRoomFor($a->tenantId, $a);
    }

    /** O mesmo, para um escritório fora do contexto atual (a varredura das publicações), com ou sem preferências salvas. */
    public function triageRoomFor(string $tenantId, ?CaptainAccount $a = null): int
    {
        $total = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['credits'];
        if ($a?->monthlyCreditLimit !== null) {
            $total = min($total, $a->monthlyCreditLimit);
        }
        $room = $total * self::TRIAGE_SHARE - self::monthCredits($tenantId);
        $each = max(0.001, $this->policy->credit()['minPerQuestion']);

        return max(0, (int) floor($room / $each));
    }

    /** A triagem automática das publicações está ligada nas preferências do escritório? */
    public static function triageOn(CaptainAccount $a): bool
    {
        $f = self::features($a);

        return $f['publications'] && $f['triage'];
    }

    /** O escritório usa a triagem automática, mas ela parou por falta de créditos até o mês seguinte? */
    private function triagePaused(string $tenantId, CaptainAccount $a): bool
    {
        return self::triageOn($a) && FeatureAccess::enabled('publications', $tenantId) && $this->triageRoom($a) < 1;
    }

    /**
     * Pode usar a funcionalidade agora? Lança o motivo quando não. `$credits = false` deixa passar sem saldo: a
     * continuação depois de "Pode fazer" não cobra de novo. `$system`: o Assistente trabalhando sozinho (a triagem
     * automática), sem pessoa: não confere quem usa e fica dentro de {@see triageRoom()}.
     */
    public function assertCanUse(string $feature, bool $credits = true, bool $system = false): CaptainAccount
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            throw Errors::rule('CAPTAIN_UNAVAILABLE', 'O Assistente não está disponível no plano do escritório.');
        }
        $a = $this->account();
        // O documento da base é lido no job, sem pessoa no contexto; quem o cadastra é sempre administrador.
        $job = $feature === 'knowledge' && Ctx::get()->member === null;
        if (! $system && ! $job && $a->members === 'ADMINS' && ! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Só os administradores do escritório usam o Assistente.');
        }
        if (! self::features($a)[$feature] || ($system && ! self::features($a)['triage'])) {
            throw Errors::rule('CAPTAIN_FEATURE_OFF', 'Esta funcionalidade do Assistente está desligada em Configurações › Assistente.');
        }
        if ($system) {
            if ($this->triageRoom($a) < 1) {
                throw Errors::planLimit('A triagem automática usou a parte dos créditos do mês reservada a ela.');
            }

            return $a;
        }
        if ($credits && $this->balance($tenantId, $a)['blocked']) {
            throw Errors::planLimit(self::blockedMessage());
        }

        return $a;
    }

    /**
     * O motor e a credencial do escritório do contexto: a assinatura do Claude pelo Claude Code CLI, se ele for o
     * escolhido (ou todos os escritórios) em Super Admin › Assistente, ou a Messages API com a chave da plataforma.
     *
     * @return array{0: OfficeLlm, 1: string|null, 2: bool} motor, credencial e se é a assinatura
     */
    private function engine(): array
    {
        if ($this->platform->usesSubscription(Ctx::tenantId())) {
            return [$this->cli, $this->platform->subscriptionToken(), true];
        }

        return [$this->llm, $this->platform->apiKey(), false];
    }

    /**
     * Executa uma ação do Assistente: saldo, chave da plataforma, motor na rota pedida e registro do uso com o custo real e
     * os créditos ({@see CHARGE_QUESTION}, {@see CHARGE_EXACT} ou {@see CHARGE_NONE}).
     *
     * Na rota Forte, uma falha do motor antes de qualquer texto chegar à pessoa passa a resposta para a Reserva (se
     * estiver ligada), que segue da última volta completa, sem repetir as consultas. A tentativa que falhou fica registrada
     * com o custo real, sem cobrar.
     *
     * Com `$onEvent`, a resposta chega em tempo real ({@see OfficeLlm::run()}); interrompida pela pessoa, é cobrada (os
     * tokens foram gastos) e volta com `stopped`.
     *
     * Uma ferramenta que altera dados pausa a execução: a resposta volta com `paused` e o que a tela precisa para
     * pedir a confirmação ({@see RunService}). O que foi gasto até ali já foi cobrado.
     *
     * @param  list<array{role: string, content: string|list<array<string, mixed>>}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, model: string, route: string, credits: float, stopped: bool, inputTokens: int, outputTokens: int, paused?: bool, transcript?: list<array<string, mixed>>, results?: list<array<string, mixed>>, pending?: list<array<string, mixed>>}
     */
    public function run(string $feature, string $task, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, string $route = OfficePolicy::STANDARD, string $charge = self::CHARGE_QUESTION, bool $automatic = false): array
    {
        $a = $this->assertCanUse($feature, $charge !== self::CHARGE_NONE, $automatic);
        [$llm, $key, $subscription] = $this->engine();
        $key ??= throw Errors::rule('CAPTAIN_NOT_READY', 'O Assistente está indisponível no momento. Tente mais tarde.');
        $emitted = false;
        $listener = $onEvent === null ? null : static function (string $type, array $data) use ($onEvent, &$emitted) {
            if ($type === 'text') {
                $emitted = true;
            }

            return $onEvent($type, $data);
        };
        $target = $this->policy->route($route) ?? $this->policy->route(OfficePolicy::STANDARD);
        try {
            $r = $llm->run($key, $target['model'], $system, $messages, $tools, $execute, $maxTokens, $listener, $target['effort']);
        } catch (OfficeLlmException $e) {
            $this->recordFailure($a, $feature, $task, $target['model'], $route, $e);
            // A assinatura falhou antes de qualquer texto: com a chave de API configurada, a resposta vai por ela.
            $apiKey = $subscription && ! $emitted ? $this->platform->apiKey() : null;
            if ($apiKey !== null) {
                Log::warning('Assistente: a assinatura do Claude falhou e a chave de API respondeu', ['mensagem' => $e->getMessage()]);
                try {
                    $r = $this->llm->run($apiKey, $target['model'], $system, $messages, $tools, $execute, $maxTokens, $listener, $target['effort']);
                    $subscription = false;
                    $this->subscriptionFailed($e);
                } catch (OfficeLlmException $again) {
                    $this->recordFailure($a, $feature, $task, $target['model'], $route, $again);
                    $this->subscriptionFailed($e, $again->kind !== 'AUTH');
                    $this->fail($again);
                }
            }
        }
        if (! isset($r) && isset($e)) {
            /** @var OfficeLlmException $e */
            $fallback = $route === OfficePolicy::STRONG ? $this->policy->route(OfficePolicy::FALLBACK) : null;
            if ($fallback === null || $emitted || ! in_array($e->kind, ['UPSTREAM', 'LIMIT'], true)) {
                $this->fail($e, $subscription);
            }
            Log::warning('Assistente: a rota Forte falhou e a Reserva respondeu', ['mensagem' => $e->getMessage()]);
            $route = OfficePolicy::FALLBACK;
            $target = $fallback;
            try {
                $r = $llm->run($key, $target['model'], $system, $e->transcript !== [] ? $e->transcript : $messages, $tools, $execute, $maxTokens, $listener, $target['effort']);
            } catch (OfficeLlmException $again) {
                $this->recordFailure($a, $feature, $task, $target['model'], $route, $again);
                $this->fail($again, $subscription);
            }
        }
        if (! isset($r)) {
            // Sem resposta e sem erro guardado não acontece: cada falha acima termina em fail().
            throw new \LogicException('Assistente: chamada ao modelo terminou sem resposta.');
        }
        $in = (int) $r['inputTokens'];
        $out = (int) $r['outputTokens'];
        $cacheRead = (int) ($r['cacheReadTokens'] ?? 0);
        $cacheWrite = (int) ($r['cacheWriteTokens'] ?? 0);
        $cost = $this->policy->cost($target['model'], $in, $out, $cacheRead, $cacheWrite, (int) ($r['cacheWrite1hTokens'] ?? 0));
        $credits = $charge === self::CHARGE_NONE ? 0.0 : $this->policy->credits($cost, $charge === self::CHARGE_QUESTION);
        $this->record($a, $feature, $task, $target['model'], $route, 'OK', $in, $out, $cacheRead, $cacheWrite, $cost, $credits);
        $this->platform->clearFailure($subscription);
        $result = [
            'text' => $r['text'], 'tools' => $r['tools'], 'model' => $target['model'], 'route' => $route, 'credits' => $credits,
            'stopped' => (bool) ($r['stopped'] ?? false), 'inputTokens' => $in, 'outputTokens' => $out,
        ];
        if (($r['paused'] ?? false) === true) {
            $result += [
                'paused' => true,
                'transcript' => $r['transcript'] ?? [],
                'results' => $r['results'] ?? [],
                'pending' => $r['pending'] ?? [],
            ];
        }

        return $result;
    }

    /**
     * Tarefa curta na rota Leve (a checagem da rota de uma pergunta, o título da conversa): o texto da resposta, ou null
     * se falhar. Faz parte de uma pergunta já liberada, então não confere o saldo; cobra o custo real, sem mínimo.
     */
    public function light(string $task, string $system, string $content, int $maxTokens = 1024): ?string
    {
        try {
            [$llm, $key] = $this->engine();
            $target = $this->policy->route(OfficePolicy::LIGHT);
            if ($key === null || $target === null) {
                return null;
            }
            $a = $this->account();
            try {
                $r = $llm->run($key, $target['model'], $system, [['role' => 'user', 'content' => $content]], [], null, $maxTokens, null, $target['effort']);
            } catch (OfficeLlmException $e) {
                $this->recordFailure($a, 'copilot', $task, $target['model'], OfficePolicy::LIGHT, $e);

                return null;
            }
            $cost = $this->policy->cost($target['model'], (int) $r['inputTokens'], (int) $r['outputTokens'], (int) ($r['cacheReadTokens'] ?? 0), (int) ($r['cacheWriteTokens'] ?? 0), (int) ($r['cacheWrite1hTokens'] ?? 0));
            $this->record($a, 'copilot', $task, $target['model'], OfficePolicy::LIGHT, 'OK', (int) $r['inputTokens'], (int) $r['outputTokens'], (int) ($r['cacheReadTokens'] ?? 0), (int) ($r['cacheWriteTokens'] ?? 0), $cost, $this->policy->credits($cost, false));

            return trim($r['text']);
        } catch (Throwable $e) {
            report($e);

            return null;
        }
    }

    /**
     * Token da assinatura recusado: fica registrado em Super Admin › Assistente › Configurações. `$keyWorks`: a chave de
     * API, se houver, não foi recusada também e responde no lugar da assinatura.
     */
    private function subscriptionFailed(OfficeLlmException $e, bool $keyWorks = true): void
    {
        if ($e->kind === 'AUTH') {
            Log::error('Assistente: a Anthropic recusou o token da assinatura do Claude', ['mensagem' => $e->getMessage()]);
            $this->refused($e, true, $keyWorks && $this->platform->apiKey() !== null);
        }
    }

    /**
     * Sem a chave, o Assistente para em todos os escritórios que dependem dela: os Super Admins recebem um e-mail por
     * ocorrência. Com `$reserve`, a chave de API responde no lugar da assinatura e nenhum escritório percebe.
     */
    private function refused(OfficeLlmException $e, bool $subscription = false, bool $reserve = false): void
    {
        if (! $this->platform->recordFailure($e->getMessage(), $subscription)) {
            return;
        }
        if ($reserve) {
            $this->lifecycle->notifySuperAdmins('ops.alert', 'Assistente: token da assinatura recusado — Orvya', 'Assistente respondendo pela chave de API',
                '<p>A Anthropic recusou o token da assinatura do Assistente. Até a troca, os escritórios da assinatura continuam atendidos pela chave de API, com custo por uso.</p>'
                .'<p>Motivo informado: '.MailTemplates::escapeHtml($e->getMessage()).'</p><p>Troque o token em Super Admin › Assistente › Configurações.</p>');

            return;
        }
        $this->lifecycle->notifySuperAdmins('ops.alert', 'Assistente parado: '.($subscription ? 'token recusado' : 'chave recusada').' — Orvya', 'Assistente indisponível para os escritórios',
            '<p>A Anthropic recusou '.($subscription ? 'o token da assinatura' : 'a chave de API').' do Assistente. Até a troca, os escritórios que dependem '.($subscription ? 'dele' : 'dela').' leem que o Assistente está indisponível no momento.</p>'
            .'<p>Motivo informado: '.MailTemplates::escapeHtml($e->getMessage()).'</p><p>Confira em Super Admin › Assistente › Configurações.</p>');
    }

    /**
     * Falha do motor como erro da API do Orvya, sem nome de fornecedor nem código técnico: o detalhe fica no registro do
     * uso. Chave (ou token da assinatura) recusada fica registrada para a plataforma.
     */
    private function fail(OfficeLlmException $e, bool $subscription = false): never
    {
        if ($subscription && $e->kind === 'AUTH') {
            $this->subscriptionFailed($e);
        } elseif ($e->kind === 'AUTH') {
            Log::error('Assistente: a Anthropic recusou a chave de API da plataforma', ['mensagem' => $e->getMessage()]);
            $this->refused($e);
        }
        throw match ($e->kind) {
            'AUTH' => Errors::upstream('O Assistente está indisponível no momento. Tente mais tarde.'),
            'LIMIT' => Errors::rateLimited('O Assistente está com pedidos demais agora. Tente de novo em alguns minutos.'),
            'REQUEST' => Errors::upstream('O Assistente não conseguiu atender a este pedido. Se continuar assim, fale com o suporte do Orvya.'),
            default => Errors::upstream($e->userMessage ?? 'O Assistente não conseguiu responder agora. Tente de novo.'),
        };
    }

    /** A tentativa que falhou, com o que ela gastou: sai do custo da plataforma, não dos créditos do escritório. */
    private function recordFailure(CaptainAccount $a, string $feature, string $task, string $model, string $route, OfficeLlmException $e): void
    {
        [$in, $out, $read, $write, $write1h] = array_map(static fn (string $k) => $e->usage[$k] ?? 0, ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'cacheWrite1hTokens']);
        $this->record($a, $feature, $task, $model, $route, 'FAILED', $in, $out, $read, $write, $this->policy->cost($model, $in, $out, $read, $write, $write1h), error: $e->getMessage());
    }

    private function record(CaptainAccount $a, string $feature, string $task, string $model, string $route, string $status, int $in = 0, int $out = 0, int $cacheRead = 0, int $cacheWrite = 0, float $cost = 0.0, float $credits = 0.0, ?string $error = null): void
    {
        CaptainUsage::query()->create([
            // Sem pessoa na triagem automática: o uso fica sem autor.
            'tenantId' => $a->tenantId, 'userId' => Ctx::get()->userId, 'feature' => self::FEATURE_KIND[$feature],
            'task' => mb_substr($task, 0, 60), 'model' => mb_substr($model, 0, 80), 'route' => OfficePolicy::ROUTE_CODE[$route] ?? null,
            'status' => $status, 'inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite,
            'costUsd' => number_format($cost, 6, '.', ''), 'credits' => number_format($credits, 3, '.', ''),
            'error' => $error !== null ? mb_substr($error, 0, 500) : null,
        ]);
    }

    /** Uso do mês do escritório: créditos por funcionalidade e por pessoa (com o número de respostas). */
    public function usage(?string $month): array
    {
        $start = self::monthStart($month);
        $end = $start->copy()->setTimezone(self::TZ)->addMonth()->startOfMonth()->utc();
        $base = CaptainUsage::query()->where('createdAt', '>=', $start)->where('createdAt', '<', $end);
        $byFeature = (clone $base)->where('status', 'OK')->selectRaw('feature, sum(credits) as c')->groupBy('feature')->pluck('c', 'feature')->all();
        $rows = (clone $base)->where('status', 'OK')->whereNotNull('userId')
            ->selectRaw('"userId", sum(credits) as c, count(*) filter (where route is null or route <> \'LIGHT\') as n')
            ->groupBy('userId')->orderByDesc('c')->limit(20)->get();
        $names = $rows->isNotEmpty() ? User::admin()->whereIn('id', $rows->pluck('userId')->all())->pluck('name', 'id')->all() : [];
        $failed = (clone $base)->where('status', 'FAILED')->count();

        return [
            'month' => $start->copy()->setTimezone(self::TZ)->format('Y-m'),
            'byFeature' => array_map(static fn ($c) => round((float) $c, 3), $byFeature),
            'byUser' => $rows->map(static fn ($r) => ['userId' => $r->userId, 'name' => $names[$r->userId] ?? 'Usuário', 'credits' => round((float) $r->c, 3), 'actions' => (int) $r->n])->values()->all(),
            'failed' => $failed,
        ];
    }
}
