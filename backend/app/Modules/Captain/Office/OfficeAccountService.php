<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\User;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\Tools\RunService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Preferências do Captain no escritório (Configurações › Captain): as funcionalidades ligadas, quem pode usar e o teto
 * mensal de respostas. A credencial é uma só, da plataforma, e nunca passa por aqui.
 *
 * Toda ação passa por {@see run()}: confere a disponibilidade, a permissão e os tetos (franquia do plano e teto do
 * escritório), chama o motor e registra o uso. Chave recusada fica registrada em {@see CaptainSettings}, que é onde
 * alguém pode trocá-la.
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

    /** Parte da franquia do plano que a triagem automática pode usar: o resto fica para quem pergunta. */
    public const TRIAGE_SHARE = 0.8;

    public function __construct(
        private OfficePolicy $policy,
        private OfficeLlm $llm,
        private CaptainSettings $platform,
        private AuditService $audit,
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

    /** Respostas do mês que deram certo (é o que a franquia do plano conta e a fatura cobra). */
    public static function monthActions(string $tenantId, ?string $month = null): int
    {
        $start = self::monthStart($month);
        $end = $start->copy()->setTimezone(self::TZ)->addMonth()->startOfMonth()->utc();

        return CaptainUsage::admin()->where('tenantId', $tenantId)->where('status', 'OK')
            ->where('createdAt', '>=', $start)->where('createdAt', '<', $end)->count();
    }

    /** O que a tela do usuário precisa saber para mostrar os botões do Captain. */
    public function status(): array
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            return ['available' => false];
        }
        $a = $this->account();
        $canUse = $a->members === 'ALL' || Ctx::member()->isAdmin;
        $ready = $this->platform->ready();

        return [
            'available' => true,
            'ready' => $ready,
            'canUse' => $canUse,
            'features' => self::features($a),
            'reason' => ! $ready
                ? 'O Captain está indisponível no momento. Tente mais tarde.'
                : (! $canUse ? 'Só os administradores do escritório usam o Captain.' : null),
        ];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $tenantId = Ctx::tenantId();
        $a = $this->account();
        $plan = $this->policy->forPlan(OfficePolicy::planOf($tenantId));
        $used = self::monthActions($tenantId);

        return [
            'available' => $this->policy->availableFor($tenantId),
            'ready' => $this->platform->ready(),
            'features' => self::features($a),
            'members' => $a->members,
            'monthlyActionLimit' => $a->monthlyActionLimit,
            'usage' => [
                'month' => Carbon::now(self::TZ)->format('Y-m'),
                'actions' => $used,
                'includedActions' => $plan['includedActions'],
                'extraActions' => max(0, $used - $plan['includedActions']),
                'extraActionCents' => $this->policy->extraActionCents(),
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
        if (array_key_exists('monthlyActionLimit', $input)) {
            $patch['monthlyActionLimit'] = $input['monthlyActionLimit'];
        }
        if ($patch !== []) {
            $a->update($patch);
            $this->audit->log(['action' => 'captain.account.update', 'entity' => 'CaptainAccount', 'entityId' => $a->id, 'after' => $patch]);
        }

        return $this->view();
    }

    /**
     * Quantas respostas a triagem automática ainda pode usar neste mês: até {@see TRIAGE_SHARE} da franquia do plano,
     * dentro do teto do escritório, e nunca resposta extra cobrada.
     */
    public function triageRoom(CaptainAccount $a): int
    {
        $tenantId = $a->tenantId;
        $used = self::monthActions($tenantId);
        $cap = (int) floor($this->policy->forPlan(OfficePolicy::planOf($tenantId))['includedActions'] * self::TRIAGE_SHARE);
        if ($a->monthlyActionLimit !== null) {
            $cap = min($cap, $a->monthlyActionLimit);
        }

        return max(0, $cap - $used);
    }

    /**
     * Pode usar a funcionalidade agora? Lança o motivo quando não. `$system`: o Captain trabalhando sozinho (a triagem
     * automática), sem pessoa: não confere quem usa e fica dentro de {@see triageRoom()}.
     */
    public function assertCanUse(string $feature, bool $system = false): CaptainAccount
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            throw Errors::rule('CAPTAIN_UNAVAILABLE', 'O Captain não está disponível no plano do escritório.');
        }
        $a = $this->account();
        if (! $system && $a->members === 'ADMINS' && ! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Só os administradores do escritório usam o Captain.');
        }
        if (! self::features($a)[$feature] || ($system && ! self::features($a)['triage'])) {
            throw Errors::rule('CAPTAIN_FEATURE_OFF', 'Esta funcionalidade do Captain está desligada em Configurações › Captain.');
        }
        if ($system) {
            if ($this->triageRoom($a) < 1) {
                throw Errors::planLimit('A triagem automática usou a parte da franquia do mês reservada a ela.');
            }

            return $a;
        }
        $used = self::monthActions($tenantId);
        if ($a->monthlyActionLimit !== null && $used >= $a->monthlyActionLimit) {
            throw Errors::planLimit("O escritório chegou ao teto de {$a->monthlyActionLimit} respostas do Captain neste mês.");
        }
        if ($this->policy->extraActionCents() === 0) {
            $included = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['includedActions'];
            if ($used >= $included) {
                throw Errors::planLimit("O plano inclui {$included} respostas do Captain por mês, e elas acabaram. Aguarde o próximo mês ou mude de plano.");
            }
        }

        return $a;
    }

    /**
     * Executa uma ação do Captain: tetos, chave da plataforma, motor e registro do uso.
     *
     * Com `$onEvent`, a resposta chega em tempo real ({@see OfficeLlm::run()}); interrompida pela pessoa, conta como
     * ação (os tokens foram gastos) e volta com `stopped`.
     *
     * Uma ferramenta que altera dados pausa a execução: a resposta volta com `paused` e o que a tela precisa para
     * pedir a confirmação ({@see RunService}). A ação já foi contada: os tokens foram gastos.
     *
     * @param  list<array{role: string, content: string|list<array<string, mixed>>}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, model: string, stopped: bool, inputTokens: int, outputTokens: int, paused?: bool, transcript?: list<array<string, mixed>>, results?: list<array<string, mixed>>, pending?: list<array<string, mixed>>}
     */
    public function run(string $feature, string $task, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, bool $automatic = false): array
    {
        $a = $this->assertCanUse($feature, $automatic);
        $model = $this->policy->model();
        try {
            $key = $this->platform->apiKey() ?? throw Errors::rule('CAPTAIN_NOT_READY', 'O Captain está indisponível no momento. Tente mais tarde.');
            $r = $this->llm->run($key, $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent, $this->policy->effort());
        } catch (OfficeLlmException $e) {
            $this->record($a, $feature, $task, $model, 'FAILED', 0, 0, error: $e->getMessage());
            if ($e->kind === 'AUTH') {
                Log::error('Captain: a Anthropic recusou a chave de API da plataforma', ['mensagem' => $e->getMessage()]);
                $this->platform->recordFailure($e->getMessage());
                throw Errors::upstream('O Captain está indisponível no momento. Tente mais tarde.');
            }
            throw $e->kind === 'LIMIT' ? Errors::rateLimited($e->getMessage()) : Errors::upstream($e->getMessage());
        }
        $this->record($a, $feature, $task, $model, 'OK', $r['inputTokens'], $r['outputTokens'], (int) ($r['cacheReadTokens'] ?? 0), (int) ($r['cacheWriteTokens'] ?? 0));
        $this->platform->clearFailure();
        $out = [
            'text' => $r['text'], 'tools' => $r['tools'], 'model' => $model, 'stopped' => (bool) ($r['stopped'] ?? false),
            'inputTokens' => (int) $r['inputTokens'], 'outputTokens' => (int) $r['outputTokens'],
        ];
        if (($r['paused'] ?? false) === true) {
            $out += [
                'paused' => true,
                'transcript' => $r['transcript'] ?? [],
                'results' => $r['results'] ?? [],
                'pending' => $r['pending'] ?? [],
            ];
        }

        return $out;
    }

    private function record(CaptainAccount $a, string $feature, string $task, string $model, string $status, int $in, int $out, int $cacheRead = 0, int $cacheWrite = 0, ?string $error = null): void
    {
        CaptainUsage::query()->create([
            // Sem pessoa na triagem automática: o uso fica sem autor.
            'tenantId' => $a->tenantId, 'userId' => Ctx::get()->userId, 'feature' => self::FEATURE_KIND[$feature],
            'task' => mb_substr($task, 0, 60), 'model' => mb_substr($model, 0, 80), 'status' => $status, 'inputTokens' => $in, 'outputTokens' => $out,
            'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite,
            'error' => $error !== null ? mb_substr($error, 0, 500) : null,
        ]);
    }

    /** Uso do mês do escritório, por funcionalidade e por pessoa. */
    public function usage(?string $month): array
    {
        $start = self::monthStart($month);
        $end = $start->copy()->setTimezone(self::TZ)->addMonth()->startOfMonth()->utc();
        $base = CaptainUsage::query()->where('createdAt', '>=', $start)->where('createdAt', '<', $end);
        $byFeature = (clone $base)->where('status', 'OK')->selectRaw('feature, count(*) as n')->groupBy('feature')->pluck('n', 'feature')->all();
        $byUser = (clone $base)->where('status', 'OK')->whereNotNull('userId')->selectRaw('"userId", count(*) as n')->groupBy('userId')->orderByDesc('n')->limit(20)->pluck('n', 'userId')->all();
        $names = $byUser !== [] ? User::admin()->whereIn('id', array_keys($byUser))->pluck('name', 'id')->all() : [];
        $failed = (clone $base)->where('status', 'FAILED')->count();

        return [
            'month' => $start->copy()->setTimezone(self::TZ)->format('Y-m'),
            'byFeature' => array_map('intval', $byFeature),
            'byUser' => array_map(static fn ($id, $n) => ['userId' => $id, 'name' => $names[$id] ?? 'Usuário', 'actions' => (int) $n], array_keys($byUser), array_values($byUser)),
            'failed' => $failed,
        ];
    }
}
