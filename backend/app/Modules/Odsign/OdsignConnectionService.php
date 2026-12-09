<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Conexão da conta ODSign do escritório pelo OAuth 2.0 ("Conectar com ODSign"): access token de 1 h e refresh token
 * rotativo, cifrados com Crypto, a conta e o usuário que autorizou no ODSign (sempre um administrador de lá, que alcança
 * todos os envelopes da conta), o plano e a situação.
 *
 * Toda chamada à API passa por call(): o access token é renovado quando faltam menos de REFRESH_MARGIN_SECONDS, sob
 * trava por conexão (jobs e telas renovam ao mesmo tempo, e o refresh token só vale uma vez); um `401` força uma
 * renovação e uma nova tentativa. Situações: ACTIVE; RECONNECT_REQUIRED (renovação recusada ou conexão antiga por
 * token); ACCOUNT_INACTIVE (conta ou usuário parados no ODSign: os tokens ficam e a situação volta a ACTIVE na primeira
 * chamada que funcionar); REVOKED (desfeita no ODSign); DISCONNECTED (desconectada no Orvya). Os tokens nunca voltam para
 * a interface, nem para log ou auditoria; o `401` do ODSign nunca chega como `401` (encerraria a sessão do Orvya).
 */
class OdsignConnectionService
{
    /** Renova o access token quando faltam menos que isto para vencer. */
    public const REFRESH_MARGIN_SECONDS = 300;

    /** Plano relido ao abrir as configurações no máximo a cada 5 min; na conferência periódica, a cada hora. */
    public const PLAN_TTL_SECONDS = 300;

    public const PLAN_SYNC_SECONDS = 3600;

    /** Situações com credenciais (as chamadas ao ODSign valem). */
    public const LIVE = ['ACTIVE', 'ACCOUNT_INACTIVE'];

    public const STATUS_LABELS = [
        'ACTIVE' => 'Conectada',
        'RECONNECT_REQUIRED' => 'Reconexão necessária',
        'ACCOUNT_INACTIVE' => 'Conta parada no ODSign',
        'REVOKED' => 'Desconectada pelo ODSign',
        'DISCONNECTED' => 'Desconectada',
    ];

    public function __construct(private AuditService $audit, private JobsService $jobs, private OdsignPlatform $platform) {}

    public static function appUrl(?string $envelopeId = null): string
    {
        $base = (string) config('orvya.odsign.app_url');

        return $envelopeId ? "$base/envelopes/".rawurlencode($envelopeId) : $base;
    }

    public function connection(): ?OdsignConnection
    {
        return OdsignConnection::query()->first();
    }

    /** Conexão com credenciais do escritório atual, ou 409 com o caminho para conectar (ou reconectar). */
    public function require(): OdsignConnection
    {
        $c = $this->connection();
        if (! $c || $c->status === 'DISCONNECTED') {
            throw Errors::conflict('ODSIGN_NOT_CONNECTED', 'O escritório ainda não conectou uma conta ODSign. Um administrador conecta em Assinaturas eletrônicas, com o botão Conectar com ODSign.');
        }
        if (! in_array($c->status, self::LIVE, true) || ! $c->refreshTokenEnc) {
            throw self::reconnectError($c);
        }

        return $c;
    }

    private static function reconnectError(OdsignConnection $c): AppError
    {
        return Errors::conflict('ODSIGN_RECONNECT_REQUIRED', $c->status === 'REVOKED'
            ? 'A conexão foi desfeita no ODSign. Um administrador do escritório precisa conectar de novo com o botão Conectar com ODSign.'
            : 'A conexão com o ODSign precisa ser refeita. Um administrador do escritório reconecta com o botão Conectar com ODSign.');
    }

    /**
     * Chama o ODSign com um access token válido. `401`: uma renovação forçada e uma nova tentativa (o `401` do ODSign
     * chega antes de qualquer efeito, então repetir uma criação é seguro). Conta parada (`403` com `code`): situação
     * ACCOUNT_INACTIVE com a mensagem do ODSign, sem apagar os tokens. A primeira chamada que funciona volta a ACTIVE.
     *
     * @template T
     *
     * @param  callable(OdsignClient): T  $fn
     * @return T
     */
    public function call(OdsignConnection $connection, callable $fn): mixed
    {
        if (! in_array($connection->status, self::LIVE, true) || ! $connection->refreshTokenEnc) {
            throw self::reconnectError($connection);
        }
        $token = $this->accessToken($connection);
        try {
            try {
                $result = $fn(new OdsignClient($token));
            } catch (AppError $e) {
                if ($e->errorCode !== 'ODSIGN_UNAUTHORIZED') {
                    throw $e;
                }
                $retry = $this->accessToken($connection, $token);
                try {
                    $result = $fn(new OdsignClient($retry));
                } catch (AppError $again) {
                    if ($again->errorCode === 'ODSIGN_UNAUTHORIZED') {
                        $this->markReconnect($connection, 'O ODSign recusou o acesso da integração mesmo depois de renovar a autorização.');
                    }
                    throw $again;
                }
            }
        } catch (AppError $e) {
            if ($e->errorCode === 'ODSIGN_ACCOUNT_INACTIVE') {
                $this->setStatus($connection, 'ACCOUNT_INACTIVE', $e->getMessage());
            }
            throw $e;
        }
        if ($connection->status !== 'ACTIVE') {
            $this->setStatus($connection, 'ACTIVE', null);
        }

        return $result;
    }

    /**
     * Access token válido por mais de REFRESH_MARGIN_SECONDS, renovado sob trava. Com $failed (o token que o ODSign
     * acabou de recusar), renova à força, a não ser que outro processo já tenha trocado o token enquanto isso.
     */
    public function accessToken(OdsignConnection $connection, ?string $failed = null): string
    {
        $fresh = fn (OdsignConnection $c) => $c->accessTokenEnc && $c->accessTokenExpiresAt && $c->accessTokenExpiresAt->greaterThan(Carbon::now()->addSeconds(self::REFRESH_MARGIN_SECONDS));
        if ($failed === null && $fresh($connection)) {
            return Crypto::decrypt($connection->accessTokenEnc);
        }

        try {
            return $this->refreshLocked($connection, $failed, $fresh);
        } catch (LockTimeoutException) {
            throw OdsignClient::unavailable();
        }
    }

    /** @param \Closure(OdsignConnection): bool $fresh */
    private function refreshLocked(OdsignConnection $connection, ?string $failed, \Closure $fresh): string
    {
        return Cache::lock('odsign:refresh:'.$connection->id, 30)->block(20, function () use ($connection, $failed, $fresh) {
            // Relê depois da trava: outro processo pode ter renovado (e gastado o refresh token antigo).
            $row = OdsignConnection::query()->where('id', $connection->id)->first();
            if (! $row || ! in_array($row->status, self::LIVE, true) || ! $row->refreshTokenEnc) {
                throw self::reconnectError($row ?? $connection);
            }
            $current = $row->accessTokenEnc ? Crypto::decrypt($row->accessTokenEnc) : null;
            if ($current !== null && $fresh($row) && ($failed === null || ! Crypto::safeEqual($current, $failed))) {
                $this->copy($row, $connection);

                return $current;
            }
            $credentials = $this->platform->credentials() ?? throw new AppError(502, 'ODSIGN_OAUTH_UNAVAILABLE', 'O aplicativo Orvya no ODSign não está configurado. Fale com o suporte do Orvya.');
            try {
                $tokens = (new OdsignOAuthClient($credentials))->refresh(Crypto::decrypt($row->refreshTokenEnc));
            } catch (AppError $e) {
                if ($e->errorCode === 'ODSIGN_INVALID_GRANT') {
                    $this->markReconnect($row, $e->getMessage());
                    $this->copy($row, $connection);
                    throw self::reconnectError($row);
                }
                throw $e;
            }
            $now = Carbon::now();
            $row->update([
                'accessTokenEnc' => Crypto::encrypt($tokens['access_token']),
                'accessTokenExpiresAt' => $now->copy()->addSeconds(max(60, (int) ($tokens['expires_in'] ?? 3600))),
                'refreshTokenEnc' => Crypto::encrypt($tokens['refresh_token']),
                'scopes' => self::scopes($tokens['scope'] ?? null),
                'lastRefreshAt' => $now,
            ]);
            $this->copy($row, $connection);

            return $tokens['access_token'];
        });
    }

    /** Copia o estado relido para a instância em uso (o chamador segue com os mesmos dados do banco). */
    private function copy(OdsignConnection $from, OdsignConnection $to): void
    {
        if ($from !== $to) {
            $to->setRawAttributes($from->getAttributes(), true);
        }
    }

    /** @return list<string> */
    private static function scopes(mixed $scope): array
    {
        return is_string($scope) ? array_values(array_filter(explode(' ', $scope))) : [];
    }

    private function setStatus(OdsignConnection $connection, string $status, ?string $error): void
    {
        try {
            OdsignConnection::query()->where('id', $connection->id)->update(['status' => $status, 'lastError' => $error !== null ? mb_substr($error, 0, 500) : null, 'lastCheckedAt' => Carbon::now()]);
            $connection->status = $status;
            $connection->lastError = $error;
        } catch (Throwable $e) {
            Log::warning('[ODSign] Situação da conexão não gravada: '.$e->getMessage());
        }
    }

    /**
     * Renovação recusada (refresh token revogado, vencido ou repetido): a conexão pede reconexão, os tokens saem e os
     * administradores do escritório são avisados no sino (uma vez por situação).
     */
    public function markReconnect(OdsignConnection $connection, string $reason, string $status = 'RECONNECT_REQUIRED'): void
    {
        $was = $connection->status;
        try {
            OdsignConnection::query()->where('id', $connection->id)->update([
                'status' => $status, 'lastError' => mb_substr($reason, 0, 500), 'lastCheckedAt' => Carbon::now(),
                'accessTokenEnc' => null, 'accessTokenExpiresAt' => null, 'refreshTokenEnc' => null,
            ]);
            $connection->forceFill(['status' => $status, 'lastError' => $reason, 'accessTokenEnc' => null, 'accessTokenExpiresAt' => null, 'refreshTokenEnc' => null]);
        } catch (Throwable $e) {
            Log::warning('[ODSign] Reconexão necessária não gravada: '.$e->getMessage());

            return;
        }
        $this->audit->log(['action' => $status === 'REVOKED' ? 'odsign.connection.revoked' : 'odsign.connection.reconnect', 'entity' => 'OdsignConnection', 'entityId' => $connection->id, 'tenantId' => $connection->tenantId, 'after' => ['status' => $status]]);
        if ($was !== $status) {
            $this->notifyAdmins($connection->tenantId, $status === 'REVOKED' ? 'A conexão com o ODSign foi desfeita no ODSign' : 'Reconecte o ODSign',
                $status === 'REVOKED'
                    ? 'A conta ODSign desconectou o Orvya. Para voltar a enviar e acompanhar envelopes, conecte de novo com o botão Conectar com ODSign.'
                    : 'O ODSign não aceitou mais a autorização do escritório. Conecte de novo com o botão Conectar com ODSign; os envelopes e vínculos continuam no Orvya.');
        }
    }

    /** Aviso no sino aos administradores do escritório (categoria Documentos, preferência `odsign`). */
    public function notifyAdmins(string $tenantId, string $title, string $body): void
    {
        try {
            $admins = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isAdmin', true)->where('isCustomerPortal', false)->pluck('userId')->all();
            if ($admins) {
                app(AlertsService::class)->notify($admins, ['tenantId' => $tenantId, 'category' => 'DOCUMENT', 'title' => $title, 'body' => $body, 'link' => '/app/odsign/settings', 'prefKey' => 'odsign']);
            }
        } catch (Throwable $e) {
            Log::warning('[ODSign] Aviso de reconexão não criado: '.$e->getMessage());
        }
    }

    /**
     * Relê `GET /api/v1/account` (plano, limites, uso e formas) e guarda na conexão, se a leitura guardada tiver mais
     * de $maxAge segundos (0 = sempre). Falha só fica no log: os dados servem para mostrar e orientar.
     *
     * @return array<string, mixed>|null o plano guardado
     */
    public function refreshAccount(OdsignConnection $connection, int $maxAge = self::PLAN_TTL_SECONDS): ?array
    {
        $plan = is_array($connection->plan) ? $connection->plan : null;
        $fetched = isset($plan['fetchedAt']) && is_string($plan['fetchedAt']) ? Carbon::parse($plan['fetchedAt']) : null;
        if ($maxAge > 0 && $fetched && $fetched->greaterThan(Carbon::now()->subSeconds($maxAge))) {
            return $plan;
        }
        try {
            $account = $this->call($connection, static fn (OdsignClient $c) => $c->account());
        } catch (AppError $e) {
            Log::info('[ODSign] Conta não relida: '.$e->getMessage());

            return $plan;
        }
        $this->storeAccount($connection, $account);

        return is_array($connection->plan) ? $connection->plan : null;
    }

    /** Guarda a leitura da conta (sem os dados da pessoa que não interessam ao Orvya). */
    public function storeAccount(OdsignConnection $connection, array $account): void
    {
        $user = (array) ($account['user'] ?? []);
        $data = [
            'odsignAccountId' => isset($account['account']['id']) ? (string) $account['account']['id'] : $connection->odsignAccountId,
            'odsignAccountName' => $account['account']['name'] ?? $connection->odsignAccountName,
            'odsignUserName' => $user['name'] ?? $connection->odsignUserName,
            'odsignUserEmail' => $user['email'] ?? $connection->odsignUserEmail,
            'odsignUserRole' => $user['role'] ?? $connection->odsignUserRole,
            'plan' => self::plan($account),
        ];
        OdsignConnection::query()->where('id', $connection->id)->update($data);
        $connection->forceFill($data);
    }

    /** @return array<string, mixed> */
    private static function plan(array $account): array
    {
        return [
            'plan' => (array) ($account['plan'] ?? []),
            'usage' => (array) ($account['usage'] ?? []),
            'capabilities' => (array) ($account['capabilities'] ?? []),
            'features' => (array) ($account['features'] ?? []),
            'links' => (array) ($account['links'] ?? []),
            'fetchedAt' => Carbon::now()->toIso8601String(),
        ];
    }

    /**
     * Grava a conexão autorizada (volta do OAuth): tokens cifrados, conta, usuário e plano. Reaproveita a linha do
     * escritório (reconexão): o espelho, os vínculos, o arquivamento automático e a conferência ficam.
     *
     * @param  array<string, mixed>  $tokens  resposta do /oauth/token
     * @param  array<string, mixed>  $account  GET /api/v1/account
     */
    public function connect(array $tokens, array $account, string $userId): OdsignConnection
    {
        $now = Carbon::now();
        $data = [
            'accessTokenEnc' => Crypto::encrypt($tokens['access_token']),
            'accessTokenExpiresAt' => $now->copy()->addSeconds(max(60, (int) ($tokens['expires_in'] ?? 3600))),
            'refreshTokenEnc' => Crypto::encrypt($tokens['refresh_token']),
            'scopes' => self::scopes($tokens['scope'] ?? null),
            'odsignConnectionId' => isset($tokens['connection']['id']) ? (string) $tokens['connection']['id'] : null,
            'status' => 'ACTIVE', 'lastError' => null, 'lastCheckedAt' => $now, 'lastRefreshAt' => $now,
            'connectedById' => $userId, 'connectedAt' => $now,
        ];
        $current = $this->connection();
        if ($current) {
            $current->update($data);
        } else {
            $current = OdsignConnection::query()->create($data + ['tenantId' => Ctx::tenantId(), 'createdById' => $userId, 'autoArchive' => true]);
        }
        $this->storeAccount($current, $account);
        $this->audit->log(['action' => 'odsign.connection.connect', 'entity' => 'OdsignConnection', 'entityId' => $current->id, 'after' => [
            'odsignAccount' => $current->odsignAccountName, 'odsignUser' => $current->odsignUserEmail, 'plan' => $account['plan']['name'] ?? null, 'scopes' => $current->scopes,
        ]]);
        try {
            $this->jobs->enqueue('odsign.sync', ['full' => true], ['jobId' => 'odsign-sync-full-'.Ctx::tenantId().'-'.$now->getTimestamp(), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 30000]]);
        } catch (Throwable $e) {
            Log::warning('[ODSign] Importação inicial não enfileirada: '.$e->getMessage());
        }

        return $current;
    }

    /**
     * Situação da integração: todos os membros veem se está conectada e o plano; os administradores, os detalhes. Com
     * $refresh (ao abrir as configurações), o plano é relido no ODSign se a leitura tiver mais de PLAN_TTL_SECONDS.
     */
    public function status(bool $refresh = false): array
    {
        $c = $this->connection();
        $admin = Permissions::can(Ctx::member(), 'admin.access');
        if ($c && $refresh && in_array($c->status, self::LIVE, true) && $c->refreshTokenEnc) {
            $this->refreshAccount($c);
        }
        $plan = $c && is_array($c->plan) ? $c->plan : null;
        $connected = $c && in_array($c->status, self::LIVE, true) && (bool) $c->refreshTokenEnc;
        $base = [
            'connected' => $connected,
            'status' => $c && $c->status !== 'DISCONNECTED' ? $c->status : null,
            'statusLabel' => $c && $c->status !== 'DISCONNECTED' ? (self::STATUS_LABELS[$c->status] ?? $c->status) : null,
            'canManage' => $admin,
            'oauthAvailable' => $this->platform->configured(),
            'appUrl' => self::appUrl(),
            'autoArchive' => $c ? $c->autoArchive : true,
            'lastSyncAt' => $c?->lastSyncAt,
            'lastWebhookAt' => $c?->lastWebhookAt,
            'account' => $c && $c->odsignAccountName ? ['id' => $c->odsignAccountId, 'name' => $c->odsignAccountName] : null,
            'plan' => $plan ? ['fetchedAt' => $plan['fetchedAt'] ?? null] + $plan : null,
            'reason' => $c && ! $connected && $c->status !== 'DISCONNECTED' ? $c->lastError : null,
            // Conta criada junto com o cadastro do escritório: PENDING, EMAIL_TAKEN ou FAILED (null quando não houve).
            'provision' => OdsignProvisioningService::view($c),
        ];
        if (! $admin || ! $c) {
            return $base;
        }
        $by = $c->connectedById ? User::admin()->where('id', $c->connectedById)->first(['id', 'name']) : null;

        return $base + [
            'connectedAs' => $c->odsignUserName ? ['name' => $c->odsignUserName, 'email' => $c->odsignUserEmail, 'role' => $c->odsignUserRole, 'roleLabel' => OdsignCatalog::ODSIGN_ROLES[$c->odsignUserRole] ?? $c->odsignUserRole] : null,
            'connectedBy' => $by ? ['id' => $by->id, 'name' => $by->name] : null,
            'connectedAt' => $c->connectedAt,
            'lastWebhookEvent' => $c->lastWebhookEvent,
            'lastCheckedAt' => $c->lastCheckedAt,
            'lastError' => $c->lastError,
            'scopes' => $c->scopes,
            'updatedAt' => $c->updatedAt,
        ];
    }

    /** Preferências da conexão (arquivamento automático). @param array{autoArchive?: ?bool} $input */
    public function savePreferences(array $input): array
    {
        $c = $this->connection() ?? throw Errors::conflict('ODSIGN_NOT_CONNECTED', 'O escritório ainda não conectou uma conta ODSign.');
        if (array_key_exists('autoArchive', $input) && $input['autoArchive'] !== null) {
            $c->update(['autoArchive' => (bool) $input['autoArchive']]);
            $this->audit->log(['action' => 'odsign.connection.save', 'entity' => 'OdsignConnection', 'entityId' => $c->id, 'after' => ['autoArchive' => $c->autoArchive]]);
        }

        return $this->status();
    }

    /** "Atualizar dados": relê a conta no ODSign agora. */
    public function refreshNow(): array
    {
        $c = $this->require();
        $account = $this->call($c, static fn (OdsignClient $client) => $client->account());
        $this->storeAccount($c, $account);
        OdsignConnection::query()->where('id', $c->id)->update(['lastCheckedAt' => Carbon::now()]);

        return $this->status() + ['message' => 'Dados atualizados: conta '.($c->odsignAccountName ?? '').(isset($account['plan']['name']) ? ', plano '.$account['plan']['name'] : '').'.'];
    }

    /**
     * Desconecta: revoga no ODSign (/oauth/revoke; se o ODSign não responder, a desconexão segue) e apaga as
     * credenciais. A linha fica, com o espelho, os vínculos e as preferências, para a próxima conexão.
     */
    public function disconnect(): array
    {
        $c = $this->connection() ?? throw Errors::conflict('ODSIGN_NOT_CONNECTED', 'O escritório ainda não conectou uma conta ODSign.');
        $revoked = false;
        $credentials = $this->platform->credentials();
        if ($credentials && $c->refreshTokenEnc) {
            try {
                $revoked = (new OdsignOAuthClient($credentials))->revoke(Crypto::decrypt($c->refreshTokenEnc));
            } catch (Throwable $e) {
                Log::info('[ODSign] Revogação no ODSign não confirmada: '.$e->getMessage());
            }
        }
        $c->update([
            'status' => 'DISCONNECTED', 'accessTokenEnc' => null, 'accessTokenExpiresAt' => null, 'refreshTokenEnc' => null, 'scopes' => [],
            'odsignConnectionId' => null, 'lastError' => null,
        ]);
        $this->audit->log(['action' => 'odsign.connection.remove', 'entity' => 'OdsignConnection', 'entityId' => $c->id, 'before' => ['odsignAccount' => $c->odsignAccountName], 'after' => ['revokedOnOdsign' => $revoked]]);

        return $this->status() + ['revokedOnOdsign' => $revoked];
    }

    /** connection.revoked (evento do aplicativo): a conexão foi desfeita no ODSign. */
    public function revokedByOdsign(OdsignConnection $connection, ?string $reason): void
    {
        $this->markReconnect($connection, match ($reason) {
            'user' => 'Quem autorizou no ODSign deixou de ser administrador da conta de lá.',
            'reuse', 'code_reuse' => 'O ODSign desfez a conexão por segurança.',
            default => 'A conta ODSign desconectou o Orvya em Aplicativos conectados.',
        }, 'REVOKED');
        OdsignConnection::admin()->where('id', $connection->id)->update(['odsignConnectionId' => null]);
    }
}
