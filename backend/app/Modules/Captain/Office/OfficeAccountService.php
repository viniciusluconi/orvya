<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\Membership;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use App\Modules\Captain\CaptainSettings;
use App\Modules\Captain\CliLogin;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Conta de IA do escritório (Configurações › Amicus): o provedor, a chave do Claude, a conexão com o ChatGPT, as
 * funcionalidades, quem pode usar, o teto do mês e o uso. Os segredos ficam cifrados e nunca saem do servidor.
 *
 * Toda ação passa por {@see run()}: confere a disponibilidade, a permissão, os tetos (franquia do plano no Amicus,
 * teto do escritório em todos), resolve a credencial (renovando o token do ChatGPT), chama o motor e registra o uso.
 * Chave recusada ou token revogado grava o erro na conta e avisa os administradores uma vez.
 */
class OfficeAccountService
{
    public const FEATURES = ['editor', 'publications', 'matters', 'copilot'];

    public const FEATURE_KIND = ['editor' => 'EDITOR', 'publications' => 'PUBLICATIONS', 'matters' => 'MATTERS', 'copilot' => 'COPILOT'];

    public const TZ = 'America/Sao_Paulo';

    public function __construct(
        private OfficePolicy $policy,
        private ChatGptOAuth $oauth,
        private OfficeLlm $llm,
        private CaptainSettings $platform,
        private AuditService $audit,
        private AlertsService $alerts,
    ) {}

    public function account(): CaptainAccount
    {
        $a = CaptainAccount::query()->first();
        if ($a) {
            return $a;
        }
        $providers = $this->policy->providers();
        $default = $providers['CAPTAIN'] ? 'CAPTAIN' : ($providers['CLAUDE'] ? 'CLAUDE' : 'CHATGPT');

        return CaptainAccount::query()->create(['tenantId' => Ctx::tenantId(), 'provider' => $default, 'features' => []]);
    }

    /** @return array{editor: bool, publications: bool, matters: bool, copilot: bool} */
    public static function features(CaptainAccount $a): array
    {
        $f = is_array($a->features) ? $a->features : [];
        $out = [];
        foreach (self::FEATURES as $k) {
            $out[$k] = ($f[$k] ?? true) !== false;
        }

        /** @var array{editor: bool, publications: bool, matters: bool, copilot: bool} $out */
        return $out;
    }

    public static function monthStart(?string $month = null): Carbon
    {
        return $month !== null
            ? Carbon::createFromFormat('Y-m-d H:i:s', "$month-01 00:00:00", self::TZ)->utc()
            : Carbon::now(self::TZ)->startOfMonth()->utc();
    }

    /** Ações do mês que deram certo, no total e só do Amicus (a IA do Orvya, que entra na fatura). */
    public static function monthActions(string $tenantId, ?string $month = null): array
    {
        $start = self::monthStart($month);
        $end = $start->copy()->setTimezone(self::TZ)->addMonth()->startOfMonth()->utc();
        $rows = CaptainUsage::admin()->where('tenantId', $tenantId)->where('status', 'OK')->where('createdAt', '>=', $start)->where('createdAt', '<', $end)
            ->selectRaw('provider, count(*) as n')->groupBy('provider')->pluck('n', 'provider')->all();

        return ['total' => (int) array_sum($rows), 'captain' => (int) ($rows['CAPTAIN'] ?? 0)];
    }

    private function providerReady(CaptainAccount $a): bool
    {
        return match ($a->provider) {
            'CAPTAIN' => $this->platform->ready($this->platform->officeProvider()),
            'CLAUDE' => $a->claudeKeyEnc !== null,
            'CHATGPT' => $a->chatgptAccessEnc !== null && (ChatGptOAuth::configured() || self::viaCodex($a)),
            default => false,
        };
    }

    /** O que a tela do usuário precisa saber para mostrar os botões do Amicus. */
    public function status(): array
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            return ['available' => false];
        }
        $a = $this->account();
        $member = Ctx::member();
        $canUse = $a->members === 'ALL' || $member->isAdmin;
        $ready = $this->providerReady($a) && $this->policy->providers()[$a->provider];

        return [
            'available' => true,
            'provider' => $a->provider,
            'ready' => $ready,
            'canUse' => $canUse,
            'features' => self::features($a),
            'reason' => ! $ready ? 'A conta de IA do escritório não está pronta. Um administrador revisa em Configurações › Amicus.' : (! $canUse ? 'Só os administradores do escritório usam o Amicus.' : null),
            'error' => $a->lastError,
        ];
    }

    /** @return array<string, mixed> */
    public function view(): array
    {
        $tenantId = Ctx::tenantId();
        $a = $this->account();
        $plan = $this->policy->forPlan(OfficePolicy::planOf($tenantId));
        $used = self::monthActions($tenantId);
        $connectedBy = $a->chatgptUserId ? User::admin()->where('id', $a->chatgptUserId)->value('name') : null;

        return [
            'available' => $this->policy->availableFor($tenantId),
            'providers' => $this->policy->providers(),
            'provider' => $a->provider,
            'model' => $a->model,
            'effort' => $a->effort,
            // Inteligência por conta: o Claude vai de low a max; o ChatGPT, até high. A do Amicus é a da plataforma.
            'efforts' => ['CLAUDE' => OfficePolicy::EFFORTS, 'CHATGPT' => OfficePolicy::CHATGPT_EFFORTS, 'CAPTAIN' => [$this->policy->effort()]],
            'defaultEffort' => OfficePolicy::DEFAULT_EFFORT,
            'models' => ['CLAUDE' => OfficePolicy::CLAUDE_MODELS, 'CHATGPT' => OfficePolicy::chatgptModels(), 'CAPTAIN' => [$this->policy->model()]],
            'features' => self::features($a),
            'members' => $a->members,
            'monthlyActionLimit' => $a->monthlyActionLimit,
            'ready' => $this->providerReady($a),
            'captainReady' => $this->platform->ready($this->platform->officeProvider()),
            'claude' => [
                'connected' => $a->claudeKeyEnc !== null,
                'last4' => $a->claudeKeyLast4,
                'checkedAt' => $a->claudeKeyCheckedAt?->toIso8601String(),
                // Como o Claude foi conectado: chave de API do Console ou token do Claude Code (claude setup-token).
                'kind' => $a->claudeKeyEnc === null ? null : (OfficeLlmClient::isClaudeCodeToken(Crypto::decrypt($a->claudeKeyEnc)) ? 'CLAUDE_CODE' : 'API_KEY'),
                'codeTokenAvailable' => (bool) config('orvya.captain.claude_code_token'),
                // Login pelo servidor (popup com o link do claude setup-token); sem ele, o token é colado.
                'serverLogin' => CliLogin::configured(),
            ],
            'chatgpt' => [
                'available' => ChatGptOAuth::configured(),
                'connected' => $a->chatgptAccessEnc !== null,
                // Conectado pelo "Continuar com ChatGPT" (OAUTH) ou pelo login do Codex CLI (CODEX).
                'via' => $a->chatgptAccessEnc === null ? null : (self::viaCodex($a) ? 'CODEX' : 'OAUTH'),
                'codexAvailable' => ChatGptOAuth::codexEnabled(),
                // Login pelo servidor (popup com o device code do codex login); sem ele, o auth.json é colado.
                'serverLogin' => CliLogin::configured(),
                'email' => $a->chatgptEmail,
                'plan' => $a->chatgptPlan,
                'connectedBy' => $connectedBy,
                'connectedAt' => $a->chatgptConnectedAt?->toIso8601String(),
            ],
            'usage' => [
                'month' => Carbon::now(self::TZ)->format('Y-m'),
                'actions' => $used['total'],
                'captainActions' => $used['captain'],
                'includedActions' => $plan['includedActions'],
                'extraActions' => max(0, $used['captain'] - $plan['includedActions']),
                'extraActionCents' => $this->policy->extraActionCents(),
            ],
            'lastError' => $a->lastError,
            'lastErrorAt' => $a->lastErrorAt?->toIso8601String(),
        ];
    }

    /** @param array<string, mixed> $input */
    public function save(array $input): array
    {
        $a = $this->account();
        $patch = [];
        if (isset($input['provider'])) {
            if (! $this->policy->providers()[$input['provider']]) {
                throw Errors::field('provider', 'Esta conta de IA não está liberada para o escritório.');
            }
            $patch['provider'] = $input['provider'];
            $patch['model'] = null;
            $patch['effort'] = null;
            $patch['lastError'] = null;
            $patch['lastErrorAt'] = null;
        }
        // Modelo e inteligência da conta própria em uso (Claude ou ChatGPT); os do Amicus são da plataforma.
        $provider = $patch['provider'] ?? $a->provider;
        if (array_key_exists('model', $input)) {
            $models = match ($provider) {
                'CLAUDE' => OfficePolicy::CLAUDE_MODELS,
                'CHATGPT' => OfficePolicy::chatgptModels(),
                default => [],
            };
            if ($input['model'] !== null && ! in_array($input['model'], $models, true)) {
                throw Errors::field('model', 'Modelo inválido.');
            }
            $patch['model'] = $models !== [] ? $input['model'] : null;
        }
        if (array_key_exists('effort', $input)) {
            if ($input['effort'] !== null && $provider === 'CHATGPT' && ! in_array($input['effort'], OfficePolicy::CHATGPT_EFFORTS, true)) {
                throw Errors::field('effort', 'O ChatGPT aceita inteligência baixa, média ou alta.');
            }
            $patch['effort'] = $provider === 'CAPTAIN' ? null : $input['effort'];
        }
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
            $this->audit->log(['action' => 'captain.account.update', 'entity' => 'CaptainAccount', 'entityId' => $a->id, 'after' => array_diff_key($patch, ['lastError' => 1, 'lastErrorAt' => 1])]);
        }

        return $this->view();
    }

    public function setClaudeKey(string $key): array
    {
        $token = OfficeLlmClient::isClaudeCodeToken($key);
        // Escritórios conectam o Claude só pela assinatura (token do Claude Code); a chave de API do Console fica para o Motor.
        if (! $token) {
            throw Errors::field('apiKey', 'Conecte o Claude pela sua assinatura (Conectar com o Claude). Chave de API do Console não é aceita no escritório.');
        }
        if (! config('orvya.captain.claude_code_token')) {
            throw Errors::field('apiKey', 'A conexão pelo token do Claude Code está desligada. Use uma chave de API do Console da Anthropic.');
        }
        if (! $this->llm->validateClaudeKey($key)) {
            throw Errors::field('apiKey', $token
                ? 'A Anthropic recusou este token. Gere outro com claude setup-token e cole de novo.'
                : 'A Anthropic recusou esta chave. Confira no Console da Anthropic e cole de novo.');
        }
        $a = $this->account();
        $a->update(['claudeKeyEnc' => Crypto::encrypt($key), 'claudeKeyLast4' => substr($key, -4), 'claudeKeyCheckedAt' => Carbon::now(), 'lastError' => null, 'lastErrorAt' => null]);
        $this->audit->log(['action' => 'captain.account.claudeKey', 'entity' => 'CaptainAccount', 'entityId' => $a->id, 'after' => ['last4' => substr($key, -4), 'kind' => $token ? 'CLAUDE_CODE' : 'API_KEY']]);

        return $this->view();
    }

    public function removeClaudeKey(): array
    {
        $a = $this->account();
        $a->update(['claudeKeyEnc' => null, 'claudeKeyLast4' => null, 'claudeKeyCheckedAt' => null]);
        $this->audit->log(['action' => 'captain.account.claudeKey.remove', 'entity' => 'CaptainAccount', 'entityId' => $a->id]);

        return $this->view();
    }

    public function chatgptStart(): array
    {
        if (! $this->policy->providers()['CHATGPT']) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'O ChatGPT não está liberado para o escritório.');
        }

        return $this->oauth->start(Ctx::tenantId(), Ctx::userId());
    }

    public function chatgptFinish(string $code, string $state): array
    {
        try {
            $t = $this->oauth->finish(Ctx::tenantId(), Ctx::userId(), $code, $state);
        } catch (OfficeLlmException $e) {
            throw Errors::rule('CAPTAIN_CHATGPT_FAILED', $e->getMessage());
        }

        return $this->saveChatgpt($t, 'captain.account.chatgpt.connect');
    }

    /** "Conectar com o Codex": o auth.json do `codex login` colado; a conta passa a usar o ChatGPT, como no OAuth. */
    public function chatgptCodex(string $auth): array
    {
        if (! $this->policy->providers()['CHATGPT']) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'O ChatGPT não está liberado para o escritório.');
        }
        if (! ChatGptOAuth::codexEnabled()) {
            throw Errors::rule('CAPTAIN_CHATGPT_UNAVAILABLE', 'A conexão pelo Codex está desligada.');
        }

        return $this->saveChatgpt($this->oauth->fromCodexAuth($auth), 'captain.account.chatgpt.codex');
    }

    /** Conexão do ChatGPT pelo login do Codex (o refresh token guardado leva a marca do Codex). */
    private static function viaCodex(CaptainAccount $a): bool
    {
        return $a->chatgptRefreshEnc !== null && str_starts_with(Crypto::decrypt($a->chatgptRefreshEnc), ChatGptOAuth::CODEX_REFRESH_PREFIX);
    }

    /** @param array{accessToken: string, refreshToken: ?string, expiresAt: int, accountId: ?string, email: ?string, plan: ?string} $t */
    private function saveChatgpt(array $t, string $action): array
    {
        $a = $this->account();
        $a->update([
            'chatgptAccessEnc' => Crypto::encrypt($t['accessToken']),
            'chatgptRefreshEnc' => $t['refreshToken'] !== null ? Crypto::encrypt($t['refreshToken']) : null,
            'chatgptExpiresAt' => Carbon::createFromTimestamp($t['expiresAt']),
            'chatgptAccountId' => $t['accountId'],
            'chatgptEmail' => $t['email'],
            'chatgptPlan' => $t['plan'],
            'chatgptUserId' => Ctx::userId(),
            'chatgptConnectedAt' => Carbon::now(),
            'provider' => 'CHATGPT',
            'model' => null,
            'lastError' => null,
            'lastErrorAt' => null,
        ]);
        $this->audit->log(['action' => $action, 'entity' => 'CaptainAccount', 'entityId' => $a->id, 'after' => ['plan' => $t['plan']]]);

        return $this->view();
    }

    public function chatgptDisconnect(): array
    {
        $a = $this->account();
        $a->update(['chatgptAccessEnc' => null, 'chatgptRefreshEnc' => null, 'chatgptExpiresAt' => null, 'chatgptAccountId' => null, 'chatgptEmail' => null, 'chatgptPlan' => null, 'chatgptUserId' => null, 'chatgptConnectedAt' => null]);
        $this->audit->log(['action' => 'captain.account.chatgpt.disconnect', 'entity' => 'CaptainAccount', 'entityId' => $a->id]);

        return $this->view();
    }

    /**
     * Credencial e modelo do provedor da conta. O token do ChatGPT é renovado quando falta menos de 2 min.
     *
     * @return array{credential: array<string, mixed>, model: string}
     */
    private function credential(CaptainAccount $a): array
    {
        if ($a->provider === 'CAPTAIN') {
            // O Amicus do escritório usa a conta escolhida no Motor (Super Admin): Anthropic (chave ou token) ou ChatGPT.
            if ($this->platform->officeProvider() === 'CHATGPT') {
                if (! $this->platform->chatgptConnected()) {
                    throw Errors::rule('CAPTAIN_NOT_READY', 'O Amicus está indisponível no momento. Tente mais tarde.');
                }

                return ['credential' => $this->platform->chatgptCredential($this->oauth), 'model' => (string) config('orvya.captain.chatgpt_model')];
            }
            $key = $this->platform->apiKey() ?? throw Errors::rule('CAPTAIN_NOT_READY', 'O Amicus está indisponível no momento. Tente mais tarde.');

            return ['credential' => ['provider' => 'CAPTAIN', 'apiKey' => $key], 'model' => $this->policy->model()];
        }
        if ($a->provider === 'CLAUDE') {
            $enc = $a->claudeKeyEnc ?? throw Errors::rule('CAPTAIN_NOT_READY', 'Cadastre a chave de API ou o token do Claude Code em Configurações › Amicus.');

            return ['credential' => ['provider' => 'CLAUDE', 'apiKey' => Crypto::decrypt($enc)], 'model' => $a->model ?? OfficePolicy::DEFAULT_MODEL];
        }
        if ($a->chatgptAccessEnc === null || ! (ChatGptOAuth::configured() || self::viaCodex($a))) {
            throw Errors::rule('CAPTAIN_NOT_READY', 'Conecte a conta do ChatGPT em Configurações › Amicus.');
        }
        $access = Crypto::decrypt($a->chatgptAccessEnc);
        if ($a->chatgptExpiresAt !== null && $a->chatgptExpiresAt->lt(Carbon::now()->addMinutes(2))) {
            if ($a->chatgptRefreshEnc === null) {
                throw new OfficeLlmException('AUTH', 'A conexão com o ChatGPT expirou. Reconecte em Configurações › Amicus.');
            }
            $t = $this->oauth->refresh(Crypto::decrypt($a->chatgptRefreshEnc));
            $access = $t['accessToken'];
            $a->update([
                'chatgptAccessEnc' => Crypto::encrypt($access),
                'chatgptRefreshEnc' => $t['refreshToken'] !== null ? Crypto::encrypt($t['refreshToken']) : $a->chatgptRefreshEnc,
                'chatgptExpiresAt' => Carbon::createFromTimestamp($t['expiresAt']),
                'chatgptAccountId' => $t['accountId'] ?? $a->chatgptAccountId,
            ]);
        }

        return ['credential' => ['provider' => 'CHATGPT', 'accessToken' => $access, 'accountId' => $a->chatgptAccountId], 'model' => in_array($a->model, OfficePolicy::chatgptModels(), true) ? $a->model : (string) config('orvya.captain.chatgpt_model')];
    }

    /** Pode usar a funcionalidade agora? Lança o motivo quando não. */
    public function assertCanUse(string $feature): CaptainAccount
    {
        $tenantId = Ctx::tenantId();
        if (! $this->policy->availableFor($tenantId)) {
            throw Errors::rule('CAPTAIN_UNAVAILABLE', 'O Amicus não está disponível no plano do escritório.');
        }
        $a = $this->account();
        if ($a->members === 'ADMINS' && ! Ctx::member()->isAdmin) {
            throw Errors::forbidden('Só os administradores do escritório usam o Amicus.');
        }
        if (! self::features($a)[$feature]) {
            throw Errors::rule('CAPTAIN_FEATURE_OFF', 'Esta funcionalidade do Amicus está desligada em Configurações › Amicus.');
        }
        if (! $this->policy->providers()[$a->provider]) {
            throw Errors::rule('CAPTAIN_PROVIDER_OFF', 'A conta de IA escolhida não está mais liberada. Um administrador escolhe outra em Configurações › Amicus.');
        }
        $used = self::monthActions($tenantId);
        if ($a->monthlyActionLimit !== null && $used['total'] >= $a->monthlyActionLimit) {
            throw Errors::planLimit("O escritório chegou ao teto de {$a->monthlyActionLimit} ações do Amicus neste mês.");
        }
        if ($a->provider === 'CAPTAIN' && $this->policy->extraActionCents() === 0) {
            $included = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['includedActions'];
            if ($used['captain'] >= $included) {
                throw Errors::planLimit("O plano inclui {$included} ações do Amicus por mês, e elas acabaram. Use a conta do ChatGPT ou do Claude, ou aguarde o próximo mês.");
            }
        }

        return $a;
    }

    /**
     * Executa uma ação do Amicus: tetos, credencial, motor e registro do uso.
     *
     * Com `$onEvent`, a resposta chega em tempo real ({@see OfficeLlm::run()}); interrompida pela pessoa, conta como
     * ação (os tokens foram gastos) e volta com `stopped`.
     *
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, provider: string, model: string, stopped: bool}
     */
    public function run(string $feature, string $task, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null): array
    {
        $a = $this->assertCanUse($feature);
        $model = $a->provider === 'CHATGPT' ? ($a->model ?? (string) config('orvya.captain.chatgpt_model')) : ($a->provider === 'CLAUDE' ? ($a->model ?? OfficePolicy::DEFAULT_MODEL) : $this->policy->model());
        try {
            $c = $this->credential($a);
            $model = $c['model'];
            // Inteligência: a da plataforma no Amicus, a escolhida pelo escritório no Claude e no ChatGPT (nula = padrão do modelo).
            $effort = match ($a->provider) {
                'CAPTAIN' => $this->policy->effort(),
                'CLAUDE', 'CHATGPT' => $a->effort,
                default => null,
            };
            $r = $this->llm->run($c['credential'], $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent, $effort);
        } catch (OfficeLlmException $e) {
            $this->record($a, $feature, $task, $model, 'FAILED', 0, 0, $e->getMessage());
            if ($e->kind === 'AUTH') {
                $this->accountFailed($a, $e->getMessage());
            }
            throw $e->kind === 'LIMIT' ? Errors::rateLimited($e->getMessage()) : Errors::upstream($e->getMessage());
        }
        $this->record($a, $feature, $task, $model, 'OK', $r['inputTokens'], $r['outputTokens']);
        if ($a->lastError !== null) {
            $a->update(['lastError' => null, 'lastErrorAt' => null]);
        }

        return ['text' => $r['text'], 'tools' => $r['tools'], 'provider' => $a->provider, 'model' => $model, 'stopped' => (bool) ($r['stopped'] ?? false)];
    }

    private function record(CaptainAccount $a, string $feature, string $task, string $model, string $status, int $in, int $out, ?string $error = null): void
    {
        CaptainUsage::query()->create([
            'tenantId' => $a->tenantId, 'userId' => Ctx::userId(), 'provider' => $a->provider, 'feature' => self::FEATURE_KIND[$feature],
            'task' => mb_substr($task, 0, 60), 'model' => mb_substr($model, 0, 80), 'status' => $status, 'inputTokens' => $in, 'outputTokens' => $out,
            'error' => $error !== null ? mb_substr($error, 0, 500) : null,
        ]);
    }

    /** Chave recusada ou token revogado: grava na conta e, na primeira vez, avisa os administradores. */
    private function accountFailed(CaptainAccount $a, string $message): void
    {
        $first = $a->lastError === null;
        $a->update(['lastError' => mb_substr($message, 0, 500), 'lastErrorAt' => Carbon::now()]);
        if (! $first) {
            return;
        }
        try {
            $admins = Membership::query()->where('isAdmin', true)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('userId')->all();
            $this->alerts->notify($admins, ['tenantId' => $a->tenantId, 'category' => 'INTEGRATION', 'title' => 'Reconecte ou revise a conta de IA do Amicus', 'body' => $message, 'link' => '/app/config/captain']);
        } catch (Throwable) {
            // O aviso é complementar: a tela já mostra o erro da conta.
        }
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
