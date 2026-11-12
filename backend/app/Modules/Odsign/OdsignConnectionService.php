<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Core\Support\Crypto;
use App\Models\OdsignConnection;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Conexão da conta ODSign do escritório: token da API, segredo e URL do webhook, situação e arquivamento automático.
 *
 * O token age no ODSign com o perfil de quem o criou: de administrador, alcança todos os envelopes da conta; de
 * remetente, só os que essa pessoa enviou. Os segredos nunca voltam para a interface (só os 4 últimos caracteres).
 */
class OdsignConnectionService
{
    public function __construct(private AuditService $audit, private JobsService $jobs) {}

    public static function webhookUrl(string $tenantId, string $token): string
    {
        return config('orvya.app_url').'/api/v1/webhooks/odsign/tenant/'.$tenantId.'/'.$token;
    }

    public static function appUrl(?string $envelopeId = null): string
    {
        $base = (string) config('orvya.odsign.app_url');

        return $envelopeId ? "$base/envelopes/".rawurlencode($envelopeId) : $base;
    }

    public function connection(): ?OdsignConnection
    {
        return OdsignConnection::query()->first();
    }

    /** Conexão do escritório atual, ou 409 com o caminho para conectar. */
    public function require(): OdsignConnection
    {
        return $this->connection() ?? throw Errors::conflict('ODSIGN_NOT_CONNECTED', 'O escritório ainda não conectou uma conta ODSign. Um administrador conecta em ODSign › Configurações.');
    }

    public static function clientFor(OdsignConnection $connection): OdsignClient
    {
        return new OdsignClient(Crypto::decrypt($connection->apiTokenEnc));
    }

    /**
     * Chama o ODSign e registra a situação do token: `401` marca a conexão como inválida (todas as chamadas vão falhar
     * até um novo token), e a primeira chamada bem-sucedida depois disso volta a marcá-la como ativa.
     *
     * @template T
     *
     * @param  callable(OdsignClient): T  $fn
     * @return T
     */
    public function call(OdsignConnection $connection, callable $fn): mixed
    {
        try {
            $result = $fn(self::clientFor($connection));
        } catch (AppError $e) {
            if ($e->errorCode === 'ODSIGN_UNAUTHORIZED') {
                $this->markInvalid($connection, $e->getMessage());
            }
            throw $e;
        }
        if ($connection->status !== 'ACTIVE') {
            OdsignConnection::admin()->where('id', $connection->id)->update(['status' => 'ACTIVE', 'lastError' => null, 'lastCheckedAt' => Carbon::now()]);
            $connection->status = 'ACTIVE';
            $connection->lastError = null;
        }

        return $result;
    }

    private function markInvalid(OdsignConnection $connection, string $message): void
    {
        try {
            OdsignConnection::admin()->where('id', $connection->id)->update(['status' => 'INVALID', 'lastError' => $message, 'lastCheckedAt' => Carbon::now()]);
            $connection->status = 'INVALID';
            $connection->lastError = $message;
        } catch (Throwable $e) {
            Log::warning('[ODSign] Não foi possível marcar a conexão como inválida: '.$e->getMessage());
        }
    }

    /** Situação da integração: todos os membros veem se está conectada; os administradores, os detalhes. */
    public function status(): array
    {
        $c = $this->connection();
        $admin = Permissions::can(Ctx::member(), 'admin.access');
        $base = [
            'connected' => (bool) $c,
            'status' => $c?->status,
            'canManage' => $admin,
            'appUrl' => self::appUrl(),
            'autoArchive' => $c ? $c->autoArchive : true,
            'lastSyncAt' => $c?->lastSyncAt,
            'lastWebhookAt' => $c?->lastWebhookAt,
            'webhookSecretConfigured' => $c ? $c->webhookSecretEnc !== null : false,
        ];
        if (! $admin || ! $c) {
            return $base;
        }

        return $base + [
            'tokenLast4' => $c->apiTokenLast4,
            'webhookUrl' => self::webhookUrl($c->tenantId, Crypto::decrypt($c->webhookTokenEnc)),
            'lastWebhookEvent' => $c->lastWebhookEvent,
            'lastCheckedAt' => $c->lastCheckedAt,
            'lastError' => $c->lastError,
            'accountTotal' => $c->accountTotal,
            'connectedAt' => $c->createdAt,
            'updatedAt' => $c->updatedAt,
        ];
    }

    /** Confere o token no ODSign (`GET /envelopes?per_page=1`) e devolve quantos envelopes ele alcança. */
    private function check(string $token): int
    {
        try {
            $page = (new OdsignClient($token))->listEnvelopes(['per_page' => 1]);
        } catch (AppError $e) {
            if ($e->errorCode === 'ODSIGN_UNAUTHORIZED') {
                throw Errors::field('apiToken', 'O ODSign não aceitou este token: confira se ele foi copiado inteiro e se não foi revogado.');
            }
            throw $e;
        }

        return (int) ($page['meta']['total'] ?? count($page['data']));
    }

    /**
     * Conecta ou atualiza a conta. Um token novo é conferido no ODSign antes de ser gravado; na primeira conexão (ou
     * com outro token), a importação dos envelopes da conta entra na fila.
     *
     * @param  array{apiToken?: ?string, webhookSecret?: ?string, clearWebhookSecret?: bool, autoArchive?: bool}  $input
     */
    public function save(array $input): array
    {
        $current = $this->connection();
        $token = $input['apiToken'] ?? null;
        if (! $current && $token === null) {
            throw Errors::field('apiToken', 'Informe o token da API do ODSign.');
        }
        $now = Carbon::now();
        $data = [];
        if ($token !== null) {
            $data += [
                'apiTokenEnc' => Crypto::encrypt($token), 'apiTokenLast4' => mb_substr($token, -4), 'status' => 'ACTIVE',
                'accountTotal' => $this->check($token), 'lastCheckedAt' => $now, 'lastError' => null,
            ];
        }
        if (($input['webhookSecret'] ?? null) !== null) {
            $data['webhookSecretEnc'] = Crypto::encrypt($input['webhookSecret']);
        } elseif (! empty($input['clearWebhookSecret'])) {
            $data['webhookSecretEnc'] = null;
        }
        if (array_key_exists('autoArchive', $input) && $input['autoArchive'] !== null) {
            $data['autoArchive'] = (bool) $input['autoArchive'];
        }
        if ($current) {
            if ($data !== []) {
                $current->update($data);
            }
        } else {
            $webhookToken = Crypto::token(24);
            $current = OdsignConnection::query()->create($data + [
                'tenantId' => Ctx::tenantId(), 'webhookTokenEnc' => Crypto::encrypt($webhookToken), 'webhookTokenHash' => Crypto::sha256($webhookToken),
                'createdById' => Ctx::userId(), 'autoArchive' => $data['autoArchive'] ?? true,
            ]);
        }
        $this->audit->log(['action' => 'odsign.connection.save', 'entity' => 'OdsignConnection', 'entityId' => $current->id, 'after' => [
            'token' => $token !== null ? 'alterado' : 'mantido', 'tokenLast4' => $current->apiTokenLast4,
            'webhookSecret' => array_key_exists('webhookSecretEnc', $data) ? ($data['webhookSecretEnc'] ? 'alterado' : 'removido') : 'mantido',
            'autoArchive' => $current->autoArchive,
        ]]);
        if ($token !== null) {
            try {
                $this->jobs->enqueue('odsign.sync', ['full' => true], ['jobId' => 'odsign-sync-full-'.Ctx::tenantId().'-'.$now->getTimestamp(), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 30000]]);
            } catch (Throwable $e) {
                Log::warning('[ODSign] Importação inicial não enfileirada: '.$e->getMessage());
            }
        }

        return $this->status();
    }

    /** Confere o token atual no ODSign e atualiza a situação. */
    public function test(): array
    {
        $c = $this->require();
        $total = $this->call($c, static fn (OdsignClient $client) => (int) ($client->listEnvelopes(['per_page' => 1])['meta']['total'] ?? 0));
        $c->update(['accountTotal' => $total, 'lastCheckedAt' => Carbon::now(), 'status' => 'ACTIVE', 'lastError' => null]);

        return $this->status() + ['message' => $total === 1 ? 'Conexão confirmada: o token alcança 1 envelope.' : "Conexão confirmada: o token alcança $total envelopes."];
    }

    /** Gera outra URL de webhook: a anterior deixa de funcionar na hora (atualize o cadastro no ODSign). */
    public function rotateWebhookUrl(): array
    {
        $c = $this->require();
        $token = Crypto::token(24);
        $c->update(['webhookTokenEnc' => Crypto::encrypt($token), 'webhookTokenHash' => Crypto::sha256($token)]);
        $this->audit->log(['action' => 'odsign.connection.webhookUrl', 'entity' => 'OdsignConnection', 'entityId' => $c->id]);

        return $this->status();
    }

    /** Desconecta a conta. Os envelopes espelhados e os vínculos ficam, para consulta; novas ações exigem reconectar. */
    public function disconnect(): void
    {
        $c = $this->require();
        $c->delete();
        $this->audit->log(['action' => 'odsign.connection.remove', 'entity' => 'OdsignConnection', 'entityId' => $c->id, 'before' => ['tokenLast4' => $c->apiTokenLast4]]);
    }
}
