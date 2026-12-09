<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Models\OdsignConnection;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Conta ODSign criada junto com o cadastro do escritório (docs/modulos/odsign.md, "Conta criada no cadastro"): todo
 * escritório novo recebe uma conta no ODSign com os mesmos dados informados aqui e já abre a área de Assinaturas
 * eletrônicas pronta para enviar envelopes, sem a janela de consentimento. O caminho é só este: quem se cadastra
 * direto no ODSign continua só no ODSign, sem escritório no Orvya.
 *
 * - `prepare()` roda dentro da transação do cadastro e deixa a conexão em PENDING, para a tela já dizer que a conta
 *   está sendo preparada.
 * - `enqueue()` roda depois do commit e põe o job `odsign.provision` na fila (3 tentativas): o cadastro nunca falha
 *   porque o ODSign não respondeu.
 * - `run()` chama o `POST /oauth/provision` do ODSign, lê a conta com o access token devolvido e grava a conexão pelo
 *   mesmo `OdsignConnectionService::connect` do botão Conectar com ODSign.
 *
 * E-mail que já tem conta no ODSign: o ODSign recusa com 409 e o motivo. A conta que ninguém usou (um único usuário,
 * nenhum envelope) ele mesmo vincula sozinho; nas demais, a conexão fica em EMAIL_TAKEN e a tela pede um clique no
 * Conectar com ODSign, que abre o consentimento com o e-mail preenchido — é o dono da conta ODSign quem autoriza.
 */
class OdsignProvisioningService
{
    public const JOB = 'odsign.provision';

    /** Liga e desliga a criação automática pelo Orvya (o ODSign tem a dele, em `can_provision` do aplicativo). */
    public const SETTING_KEY = 'odsign.autoProvision';

    /** Tempo máximo que a tela espera pela conta nova antes de oferecer o Conectar com ODSign. */
    public const PENDING_MINUTES = 15;

    /** Texto da tela para cada motivo do 409 do ODSign. */
    public const REASONS = [
        'consent' => 'Você já tem uma conta no ODSign com este e-mail. Conecte-a para enviar envelopes pelo Orvya.',
        'role' => 'Este e-mail já pertence a uma conta do ODSign em que você não é administrador. Peça a um administrador de lá para conectar, ou conecte outra conta ODSign.',
        'plano' => 'A conta que já existe no ODSign com este e-mail está aguardando a contratação de um plano. Resolva no ODSign e conecte aqui.',
        'suspensa' => 'A conta que já existe no ODSign com este e-mail está suspensa. Resolva no ODSign e conecte aqui.',
        'bloqueado' => 'O usuário deste e-mail está bloqueado no ODSign. Resolva no ODSign e conecte aqui.',
        'celular' => 'A conta que já existe no ODSign com este e-mail precisa confirmar o celular. Resolva no ODSign e conecte aqui.',
        'conta' => 'Este e-mail já é de um usuário do ODSign que não pertence a nenhuma conta. Conecte uma conta ODSign para continuar.',
    ];

    public function __construct(
        private SettingsService $settings,
        private OdsignPlatform $platform,
        private OdsignConnectionService $connections,
        private JobsService $jobs,
        private AuditService $audit,
    ) {}

    public function enabled(): bool
    {
        return Js::truthy($this->settings->get(self::SETTING_KEY, true)) && $this->platform->configured();
    }

    /**
     * Dentro da transação do cadastro: marca a conexão do escritório novo como PENDING. Nunca interrompe o cadastro.
     * O escritório ainda não está no contexto, então a gravação usa o papel administrativo.
     */
    public function prepare(string $tenantId, string $userId): void
    {
        try {
            if (! $this->enabled() || ! FeatureAccess::enabled('odsign', $tenantId)) {
                return;
            }
            if (OdsignConnection::admin()->where('tenantId', $tenantId)->exists()) {
                return;
            }
            OdsignConnection::admin()->create([
                'tenantId' => $tenantId, 'status' => 'DISCONNECTED', 'provisionStatus' => 'PENDING',
                'createdById' => $userId, 'autoArchive' => true,
            ]);
        } catch (Throwable $e) {
            Log::warning('[ODSign] Conta do cadastro não pôde ser preparada: '.$e->getMessage());
        }
    }

    /** Depois do commit do cadastro: o job que fala com o ODSign. Nunca interrompe o cadastro. */
    public function enqueue(string $tenantId, string $userId): void
    {
        try {
            if (! OdsignConnection::admin()->where('tenantId', $tenantId)->where('provisionStatus', 'PENDING')->exists()) {
                return;
            }
            $this->jobs->enqueue(self::JOB, ['userId' => $userId, '__tenantId' => $tenantId], [
                'jobId' => 'odsign-provision-'.$tenantId, 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 30000],
            ]);
        } catch (Throwable $e) {
            Log::warning('[ODSign] Conta do cadastro não enfileirada: '.$e->getMessage());
        }
    }

    /**
     * Job `odsign.provision`, no contexto do escritório: cria (ou vincula) a conta no ODSign e grava a conexão. Erro
     * passageiro sobe, para a fila tentar de novo; o 409 do e-mail já cadastrado e a falta do aplicativo encerram. Na
     * última tentativa, o erro passageiro também encerra ($last), para a tela parar de esperar e oferecer o Conectar.
     */
    public function run(string $userId, bool $last = false): void
    {
        $connection = $this->connections->connection();
        if (! $connection || $connection->provisionStatus === 'DONE' || in_array($connection->status, OdsignConnectionService::LIVE, true)) {
            return;
        }
        $credentials = $this->platform->credentials();
        if (! $this->enabled() || ! $credentials) {
            $this->mark($connection, 'FAILED', null, 'O aplicativo do ODSign não está configurado no Orvya.');

            return;
        }
        $owner = User::admin()->where('id', $connection->createdById ?: $userId)->first(['id', 'name', 'email']);
        if (! $owner || ! Js::truthy($owner->email)) {
            $this->mark($connection, 'FAILED', null, 'O cadastro do escritório não trouxe um e-mail para criar a conta no ODSign.');

            return;
        }
        $tenantName = Tenant::admin()->where('id', Ctx::tenantId())->value('name');
        try {
            $tokens = (new OdsignOAuthClient($credentials))->provision([
                'email' => (string) $owner->email,
                'name' => (string) $owner->name,
                'company' => Js::truthy($tenantName) ? (string) $tenantName : null,
                'external_id' => Ctx::tenantId(),
            ]);
        } catch (AppError $e) {
            if ($e->errorCode === 'ODSIGN_ACCOUNT_EXISTS') {
                $reason = (string) ($e->details['reason'] ?? 'consent');
                $this->mark($connection, 'EMAIL_TAKEN', $reason, self::REASONS[$reason] ?? self::REASONS['consent']);
                $this->audit->log(['action' => 'odsign.provision.emailTaken', 'entity' => 'OdsignConnection', 'entityId' => $connection->id, 'after' => ['reason' => $reason]]);

                return;
            }
            if ($e->errorCode === 'ODSIGN_PROVISION_FORBIDDEN' || $e->errorCode === 'ODSIGN_INVALID_CLIENT') {
                $this->mark($connection, 'FAILED', null, $e->getMessage());

                return;
            }
            // Indisponível, limitado ou recusa inesperada: a fila tenta de novo, até acabarem as tentativas.
            $this->mark($connection, $last ? 'FAILED' : 'PENDING', null, $e->getMessage());
            throw $e;
        }
        $account = (new OdsignClient($tokens['access_token']))->account();
        $this->connections->connect($tokens, $account, (string) $owner->id);
        OdsignConnection::query()->where('id', $connection->id)->update([
            'provisionStatus' => 'DONE', 'provisionReason' => null, 'provisionedAt' => Carbon::now(),
        ]);
        $this->audit->log(['action' => 'odsign.provision.done', 'entity' => 'OdsignConnection', 'entityId' => $connection->id, 'after' => [
            'mode' => (string) ($tokens['provisioned'] ?? 'created'), 'odsignAccount' => $account['account']['name'] ?? null,
        ]]);
    }

    private function mark(OdsignConnection $connection, string $status, ?string $reason, ?string $error): void
    {
        OdsignConnection::query()->where('id', $connection->id)->update([
            'provisionStatus' => $status, 'provisionReason' => $reason, 'lastError' => $error,
            'provisionedAt' => $status === 'PENDING' ? null : Carbon::now(),
        ]);
    }

    /**
     * Situação da criação automática para a tela de Assinaturas eletrônicas, ou null quando não houve (conexão feita
     * pelo botão Conectar com ODSign).
     *
     * @return array{status: string, reason: ?string, message: ?string}|null
     */
    public static function view(?OdsignConnection $connection): ?array
    {
        if (! $connection || ! $connection->provisionStatus || $connection->provisionStatus === 'DONE') {
            return null;
        }
        $status = (string) $connection->provisionStatus;
        // Esperando há muito tempo (a fila não rodou): a tela para de esperar e oferece o Conectar com ODSign.
        if ($status === 'PENDING' && $connection->createdAt->lt(Carbon::now()->subMinutes(self::PENDING_MINUTES))) {
            $status = 'FAILED';
        }

        return [
            'status' => $status,
            'reason' => $connection->provisionReason,
            'message' => match ($status) {
                'PENDING' => 'Estamos preparando a conta de assinaturas eletrônicas do escritório. Em instantes a área abre pronta para enviar envelopes.',
                'EMAIL_TAKEN' => self::REASONS[(string) $connection->provisionReason] ?? self::REASONS['consent'],
                default => 'Não foi possível criar a conta de assinaturas do escritório automaticamente. Conecte uma conta ODSign para continuar.',
            },
        ];
    }
}
