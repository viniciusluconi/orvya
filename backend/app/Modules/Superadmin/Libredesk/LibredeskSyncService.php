<?php

namespace App\Modules\Superadmin\Libredesk;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Models\LibredeskAgent;
use App\Models\User;
use App\Modules\Subscription\TenantLifecycleService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Super Admins do Orvya como agentes do atende.orvya.net (Libredesk). O Orvya é a fonte da verdade:
 *
 * - Quem é SUPER_ADMIN, está ativo e tem "Acesso ao Libredesk" vira agente de lá, com a "Função Libredesk" escolhida
 *   (Agent quando não houver), o mesmo nome e o mesmo e-mail. Um agente que já exista com o e-mail é adotado.
 * - Quem deixa de cumprir isso (perdeu o acesso, o papel ou foi desativado) tem o agente desativado, nunca excluído:
 *   as conversas continuam com o histórico e o acesso volta sem duplicar o agente. Usuário excluído: o agente é
 *   desativado e o vínculo some.
 * - A senha é a mesma do Orvya: vai o hash que o Orvya guarda (argon2id, ou bcrypt de conta antiga), que o Libredesk
 *   do Orvya grava como está. Sem e-mail de boas-vindas. A senha só vai de novo quando muda no Orvya, conferida pela
 *   impressão digital em "LibredeskAgent". Trocar a senha no Libredesk vale até a próxima troca no Orvya. Conta sem
 *   hash utilizável recebe o e-mail de boas-vindas do Libredesk para definir a senha.
 * - As equipes e a disponibilidade são do Libredesk: a sincronização as preserva. A função e o nome são do Orvya: uma
 *   mudança feita lá volta para a do Orvya na próxima rodada.
 * - Só os agentes em "LibredeskAgent" são tocados, e nunca o dono da chave de API.
 *
 * Gatilhos: o job `libredesk.sync` logo depois de cada mudança na Equipe Superadmin (enqueue) e a reconciliação
 * `libredesk.reconcile` a cada 10 minutos, que corrige falhas e mudanças feitas por outros caminhos. Quando o Libredesk
 * recusa a chave (ou passa uma hora fora do ar), os Super Admins recebem um e-mail e a pendência fica no Painel até voltar.
 */
class LibredeskSyncService
{
    public const JOB = 'libredesk.sync';

    public const CRON = 'libredesk.reconcile';

    public const CRON_PATTERN = '*/10 * * * *';

    public const DEFAULT_ROLE = 'Agent';

    /** Situação da falha em GlobalSetting: `since` (primeira vista) e `alertedAt` (e-mail enviado). */
    public const ALERT_KEY = 'ops.alert.libredesk';

    /** Minutos fora do ar antes do e-mail. A chave recusada não se resolve sozinha e avisa na hora. */
    private const ALERT_AFTER_MINUTES = 60;

    private ?int $selfId = null;

    public function __construct(private JobsService $jobs, private AuditService $audit, private SettingsService $settings, private TenantLifecycleService $lifecycle) {}

    public function client(): ?LibredeskClient
    {
        return LibredeskClient::fromConfig();
    }

    public function configured(): bool
    {
        return $this->client() !== null;
    }

    public static function eligible(?User $user): bool
    {
        return $user !== null && $user->platformRole === 'SUPER_ADMIN' && $user->isActive && $user->libredeskAccess;
    }

    /** Depois de a senha mudar no Orvya: leva a nova ao Libredesk agora, sem esperar a reconciliação. */
    public static function passwordChanged(string $userId): void
    {
        try {
            if (User::admin()->where('id', $userId)->where('libredeskAccess', true)->exists()) {
                app(self::class)->enqueue($userId);
            }
        } catch (Throwable $e) {
            Log::warning('[Libredesk] Troca de senha não enfileirada: '.$e->getMessage());
        }
    }

    /** O hash de senha do usuário, se for um que o Libredesk confere (argon2id ou bcrypt). */
    public static function passwordHash(User $user): ?string
    {
        $hash = (string) $user->passwordHash;

        return preg_match('/^\$(argon2id\$v=19\$|2[aby]\$)/', $hash) === 1 ? $hash : null;
    }

    /** Depois do commit da mudança no painel. Nunca interrompe a operação: a reconciliação cobre a fila fora do ar. */
    public function enqueue(?string $userId = null): void
    {
        if (! $this->configured()) {
            return;
        }
        try {
            $this->jobs->enqueue(self::JOB, ['userId' => $userId], ['attempts' => 5, 'backoff' => ['type' => 'exponential', 'delay' => 10000]]);
        } catch (Throwable $e) {
            Log::warning('[Libredesk] Sincronização não enfileirada: '.$e->getMessage());
        }
    }

    /** Job `libredesk.sync`: um usuário, ou tudo quando não vier nenhum (exclusão de usuário). */
    public function run(?string $userId): void
    {
        $userId !== null && $userId !== '' ? $this->syncUser($userId) : $this->reconcile();
    }

    /**
     * Cron `libredesk.reconcile`: todos os elegíveis, todos os vinculados e os vínculos de usuários excluídos. Um erro
     * não para os demais; a próxima rodada tenta de novo. `synced` conta só quem teve resposta do Libredesk: o vínculo
     * que nunca ganhou agente não tem o que perguntar lá, e não prova que ele voltou.
     *
     * @return array{synced: int, failed: int}|array{skipped: true}
     */
    public function reconcile(): array
    {
        $client = $this->client();
        if (! $client) {
            $this->settings->get(self::ALERT_KEY) === null || $this->settings->remove(self::ALERT_KEY);

            return ['skipped' => true];
        }
        $refused = $down = null;
        $ids = User::admin()->where('platformRole', 'SUPER_ADMIN')->where('isActive', true)->where('libredeskAccess', true)->pluck('id')
            ->merge(LibredeskAgent::admin()->whereNotNull('userId')->pluck('userId'))
            ->unique()->values();
        $synced = 0;
        $failed = 0;
        foreach ($ids as $id) {
            try {
                $synced += $this->syncUser((string) $id, $client) ? 1 : 0;
            } catch (Throwable $e) {
                $failed++;
                $refused ??= self::failure($e, 'LIBREDESK_UNAUTHORIZED');
                $down ??= self::failure($e, 'LIBREDESK_UNAVAILABLE');
                Log::warning("[Libredesk] Usuário $id não sincronizado: ".$e->getMessage());
            }
        }
        foreach (LibredeskAgent::admin()->whereNull('userId')->get() as $orphan) {
            try {
                $synced += $this->retire($orphan, $client) ? 1 : 0;
            } catch (Throwable $e) {
                $failed++;
                $refused ??= self::failure($e, 'LIBREDESK_UNAUTHORIZED');
                $down ??= self::failure($e, 'LIBREDESK_UNAVAILABLE');
                Log::warning("[Libredesk] Agente {$orphan->agentId} de usuário excluído não desativado: ".$e->getMessage());
            }
        }

        // Com alguém sincronizado, o Libredesk está no ar: a falha é daquele usuário, e a Equipe a mostra na linha dele.
        $this->alert($refused ?? ($synced === 0 ? $down : null), $refused === null, $synced > 0, $down !== null);

        return ['synced' => $synced, 'failed' => $failed];
    }

    private static function failure(Throwable $e, string $code): ?string
    {
        return $e instanceof AppError && $e->errorCode === $code ? $e->getMessage() : null;
    }

    /** Um e-mail aos Super Admins por ocorrência, e outro na volta. */
    private function alert(?string $reason, bool $mayRecover, bool $working, bool $partial): void
    {
        $state = $this->settings->get(self::ALERT_KEY);
        $state = is_array($state) ? $state : null;
        if ($reason === null) {
            if ($state === null) {
                return;
            }
            if (! empty($state['alertedAt']) && $partial) {
                // Parte da Equipe ainda sem resposta: a pendência já avisada fica até a rodada em que todos respondem.
                return;
            }
            if (! empty($state['alertedAt']) && $working) {
                $this->lifecycle->notifySuperAdmins('ops.alert', 'Atendimento voltou a sincronizar — Orvya', 'Atendimento normalizado',
                    '<p>O Libredesk (atende.orvya.net) voltou a aceitar o Orvya. Os acessos e as senhas da Equipe Superadmin foram conferidos.</p>');
            }
            $this->settings->remove(self::ALERT_KEY);

            return;
        }
        $since = isset($state['since']) ? Carbon::parse($state['since']) : Carbon::now();
        $state ??= ['since' => $since->toIso8601String()];
        if (empty($state['alertedAt']) && (! $mayRecover || $since->lte(Carbon::now()->subMinutes(self::ALERT_AFTER_MINUTES)))) {
            $active = LibredeskAgent::admin()->where('enabled', true)->pluck('userId');
            $entitled = User::admin()->whereIn('id', $active->filter())->get()->filter(static fn (User $u) => self::eligible($u))->count();
            $kept = $active->count() - $entitled;
            $this->lifecycle->notifySuperAdmins('ops.alert', 'Atendimento sem sincronizar com a Equipe — Orvya', 'Atendimento sem sincronizar',
                '<p>Desde '.$since->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i').', o Orvya não consegue atualizar os agentes do Libredesk (atende.orvya.net).</p>'
                .'<p>Enquanto isso, quem perde o acesso de Super Admin continua ativo no atendimento, e a senha trocada no Orvya não chega lá.'
                .($kept === 0 ? '' : ($kept === 1 ? ' Há 1 pessoa nessa situação agora: desative o agente dela no Libredesk.' : " Há $kept pessoas nessa situação agora: desative os agentes delas no Libredesk.")).'</p>'
                .'<p>Motivo: '.MailTemplates::escapeHtml($reason).'</p>');
            $state['alertedAt'] = Carbon::now()->toIso8601String();
        }
        $this->settings->set(self::ALERT_KEY, $state);
    }

    /**
     * Deixa o agente do usuário como o Orvya manda. Erro passageiro sobe, para a fila tentar de novo. Devolve se o
     * Libredesk foi consultado.
     */
    public function syncUser(string $userId, ?LibredeskClient $client = null): bool
    {
        $client ??= $this->client();
        if (! $client) {
            return false;
        }

        // Um job e a reconciliação ao mesmo tempo criariam o agente duas vezes.
        return Cache::lock('libredesk:sync:'.$userId, 60)->block(30, function () use ($userId, $client): bool {
            $user = User::admin()->find($userId);
            $link = LibredeskAgent::admin()->where('userId', $userId)->first();
            if (self::eligible($user)) {
                $this->upsert($user, $link, $client);

                return true;
            }

            return $link !== null && $this->disable($link, $client);
        });
    }

    private function upsert(User $user, ?LibredeskAgent $link, LibredeskClient $client): void
    {
        $role = Js::truthy($user->libredeskRole) ? (string) $user->libredeskRole : self::DEFAULT_ROLE;
        $link ??= LibredeskAgent::admin()->create(['userId' => $user->id, 'email' => $user->email, 'role' => $role, 'enabled' => false]);
        [$first, $last] = self::splitName($user->name);
        $hash = self::passwordHash($user);
        $fingerprint = $hash !== null ? hash('sha256', $hash) : null;
        try {
            $agent = $link->agentId ? $client->agent($link->agentId) : null;
            $action = null;
            if (! $agent) {
                // Nunca criado, ou excluído no Libredesk: adota o agente que já tenha o e-mail, ou cria um.
                $agent = $this->findByEmail($client, $user->email);
                if ($agent && LibredeskAgent::admin()->where('agentId', $agent['id'])->where('id', '!=', $link->id)->exists()) {
                    throw Errors::conflict('LIBREDESK_EMAIL_LINKED', 'O agente do Libredesk com este e-mail já está vinculado a outro usuário do Orvya.');
                }
                $action = $agent ? 'adopt' : 'create';
            }
            if ($agent) {
                $this->assertNotSelf($client, (int) $agent['id']);
            }
            $password = $hash !== null && $fingerprint !== $link->passwordFingerprint ? ['password_hash' => $hash] : [];
            if (! $agent) {
                $agent = $client->createAgent([
                    'first_name' => $first, 'last_name' => $last, 'email' => $user->email, 'roles' => [$role], 'teams' => [],
                    'enabled' => true, 'availability_status' => 'offline', 'send_welcome_email' => $hash === null,
                ] + ($hash !== null ? ['password_hash' => $hash] : []));
                $password = $hash !== null ? ['password_hash' => $hash] : [];
            } elseif ($password || ! self::matches($agent, $first, $last, $user->email, $role, true)) {
                $agent = $client->updateAgent((int) $agent['id'], self::body($agent, [
                    'first_name' => $first, 'last_name' => $last, 'email' => $user->email, 'roles' => [$role], 'enabled' => true,
                ] + $password));
                $action ??= 'update';
            }
            $link->update(['agentId' => (int) $agent['id'], 'email' => $user->email, 'role' => $role, 'enabled' => true, 'syncedAt' => Carbon::now(), 'lastError' => null]
                + ($password ? ['passwordFingerprint' => $fingerprint] : []));
            if ($action !== null) {
                $this->audit->log(['action' => "libredesk.agent.$action", 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['agentId' => (int) $agent['id'], 'role' => $role, 'password' => (bool) $password]]);
            }
        } catch (Throwable $e) {
            $this->fail($link, $e);
        }
    }

    /** Devolve se o Libredesk foi consultado: sem agente criado, não há o que desativar lá. */
    private function disable(LibredeskAgent $link, LibredeskClient $client): bool
    {
        try {
            $agent = $link->agentId ? $client->agent($link->agentId) : null;
            if ($agent && ! empty($agent['enabled'])) {
                $this->assertNotSelf($client, (int) $agent['id']);
                $client->updateAgent((int) $agent['id'], self::body($agent, ['enabled' => false]));
                $this->audit->log(['action' => 'libredesk.agent.disable', 'entity' => 'User', 'entityId' => $link->userId, 'tenantId' => null, 'after' => ['agentId' => (int) $agent['id']]]);
            }
            $link->update(['enabled' => false, 'syncedAt' => Carbon::now(), 'lastError' => null]);

            return (bool) $link->agentId;
        } catch (Throwable $e) {
            $this->fail($link, $e);
        }
    }

    /** Vínculo de usuário excluído: desativa o agente e esquece o vínculo. */
    private function retire(LibredeskAgent $link, LibredeskClient $client): bool
    {
        $asked = $this->disable($link, $client);
        LibredeskAgent::admin()->where('id', $link->id)->delete();

        return $asked;
    }

    private function fail(LibredeskAgent $link, Throwable $e): never
    {
        $message = $e instanceof AppError ? $e->getMessage() : 'Falha inesperada ao falar com o Libredesk.';
        LibredeskAgent::admin()->where('id', $link->id)->update(['lastError' => mb_substr($message, 0, 500), 'syncedAt' => Carbon::now()]);
        throw $e;
    }

    private function assertNotSelf(LibredeskClient $client, int $agentId): void
    {
        $this->selfId ??= (int) ($client->self()['id'] ?? 0);
        if ($agentId === $this->selfId) {
            throw Errors::conflict('LIBREDESK_API_AGENT', 'Este e-mail é o do agente dono da chave de API do Libredesk, que o Orvya não altera. Use outro agente para a integração.');
        }
    }

    private function findByEmail(LibredeskClient $client, string $email): ?array
    {
        $email = mb_strtolower(trim($email));
        foreach ($client->agents() as $a) {
            if (mb_strtolower(trim((string) ($a['email'] ?? ''))) === $email) {
                return $client->agent((int) $a['id']);
            }
        }

        return null;
    }

    /**
     * Corpo completo do PUT a partir do agente atual: o que não muda (equipes, disponibilidade) vai como está.
     *
     * @param  array<string, mixed>  $changes
     */
    private static function body(array $agent, array $changes): array
    {
        return $changes + [
            'first_name' => (string) ($agent['first_name'] ?? ''),
            'last_name' => (string) ($agent['last_name'] ?? ''),
            'email' => (string) ($agent['email'] ?? ''),
            'roles' => array_values((array) ($agent['roles'] ?? [])),
            'teams' => array_values(array_filter(array_map(static fn ($t) => is_array($t) ? (string) ($t['name'] ?? '') : (string) $t, (array) ($agent['teams'] ?? [])))),
            'enabled' => (bool) ($agent['enabled'] ?? false),
            'availability_status' => (string) ($agent['availability_status'] ?? 'offline'),
        ];
    }

    private static function matches(array $agent, string $first, string $last, string $email, string $role, bool $enabled): bool
    {
        return (string) ($agent['first_name'] ?? '') === $first && (string) ($agent['last_name'] ?? '') === $last
            && mb_strtolower((string) ($agent['email'] ?? '')) === mb_strtolower($email)
            && array_values((array) ($agent['roles'] ?? [])) === [$role] && (bool) ($agent['enabled'] ?? false) === $enabled;
    }

    /** @return array{0: string, 1: string} primeiro nome e o resto, como o Libredesk guarda */
    public static function splitName(string $name): array
    {
        $parts = preg_split('/\s+/u', trim($name), 2) ?: [];

        return [$parts[0] ?? $name, $parts[1] ?? ''];
    }

    // ---------------------------------------------------------------- Equipe Superadmin

    /**
     * Situação do Libredesk de cada membro, para a Equipe Superadmin.
     *
     * @return array{access: bool, role: ?string, status: string, agentId: ?int, error: ?string, syncedAt: mixed}
     */
    public static function view(User $user, ?LibredeskAgent $link): array
    {
        $role = Js::truthy($user->libredeskRole) ? (string) $user->libredeskRole : null;
        $want = self::eligible($user);
        $status = match (true) {
            $link !== null && Js::truthy($link->lastError) => 'ERROR',
            $want => $link && $link->enabled && $link->agentId && $link->role === ($role ?? self::DEFAULT_ROLE) && mb_strtolower($link->email) === mb_strtolower($user->email) ? 'ACTIVE' : 'PENDING',
            $link !== null && $link->enabled => 'PENDING',
            $link !== null && $link->agentId !== null => 'DISABLED',
            default => 'OFF',
        };

        return ['access' => (bool) $user->libredeskAccess, 'role' => $role, 'status' => $status, 'agentId' => $link?->agentId, 'error' => $link?->lastError, 'syncedAt' => $link?->syncedAt];
    }

    /** @return array<string, LibredeskAgent> vínculos pelo id do usuário */
    public static function links(array $userIds): array
    {
        return LibredeskAgent::admin()->whereIn('userId', $userIds)->get()->keyBy('userId')->all();
    }

    /** Para o formulário: se a integração está ligada e as funções que existem no Libredesk. */
    public function options(): array
    {
        $client = $this->client();
        if (! $client) {
            return ['configured' => false, 'roles' => [], 'defaultRole' => self::DEFAULT_ROLE, 'error' => null];
        }
        try {
            return ['configured' => true, 'roles' => $client->roles(), 'defaultRole' => self::DEFAULT_ROLE, 'error' => null];
        } catch (AppError $e) {
            return ['configured' => true, 'roles' => [], 'defaultRole' => self::DEFAULT_ROLE, 'error' => $e->getMessage()];
        }
    }

    /**
     * "Acesso ao Libredesk" e "Função Libredesk" de um membro. Vale também para o administrador padrão e para a própria
     * conta: não muda nada no painel do Orvya. A função é conferida no Libredesk quando ele responde.
     */
    public function setAccess(string $userId, bool $access, ?string $role): void
    {
        if (! $this->configured()) {
            throw new AppError(503, 'LIBREDESK_NOT_CONFIGURED', 'A integração com o Libredesk não está configurada (LIBREDESK_URL e LIBREDESK_API_KEY).');
        }
        $user = User::admin()->find($userId);
        if (! $user || $user->platformRole === 'NONE') {
            throw Errors::notFound('Este usuário não possui papel de plataforma.');
        }
        if ($access && $user->platformRole !== 'SUPER_ADMIN') {
            throw Errors::rule('LIBREDESK_SUPER_ADMIN_ONLY', 'Só Super Admins podem ter acesso ao Libredesk.');
        }
        $role = Js::truthy($role) ? trim((string) $role) : null;
        if ($access && $role !== null) {
            $this->assertRoleExists($role);
        }
        Db::adminTx(function () use ($user, $access, $role) {
            $before = ['libredeskAccess' => (bool) $user->libredeskAccess, 'libredeskRole' => $user->libredeskRole];
            $user->update(['libredeskAccess' => $access, 'libredeskRole' => $access ? $role : $user->libredeskRole]);
            $this->audit->log(['action' => 'superadmin.libredesk', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'before' => $before, 'after' => ['libredeskAccess' => $access, 'libredeskRole' => $user->libredeskRole]]);
        });
        $this->enqueue($user->id);
    }

    /** A função escolhida existe no Libredesk? Sem resposta de lá, aceita: a sincronização aponta o erro depois. */
    public function assertRoleExists(string $role): void
    {
        try {
            $roles = $this->client()?->roles();
        } catch (AppError) {
            return;
        }
        if ($roles !== null && ! in_array($role, $roles, true)) {
            throw Errors::field('role', 'Esta função não existe no Libredesk.');
        }
    }
}
