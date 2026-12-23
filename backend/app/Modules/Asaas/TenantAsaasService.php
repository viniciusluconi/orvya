<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\Membership;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Models\ProviderStatementLine;
use App\Models\WebhookEvent;
use App\Modules\Alerts\AlertsService;
use App\Modules\Billing\BillingService;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Efi\EfiService;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Throwable;

/** A2: cobrança dos escritórios aos seus clientes pelo provedor da conta (Asaas ou Efí; doc 06 §A.11), sempre sob RLS do escritório. */
class TenantAsaasService
{
    private const DEFAULT_SETTINGS = ['finePct' => 2, 'interestPct' => 1, 'discount' => null, 'instructions' => null, 'notifyPayer' => false, 'registerFees' => true];

    private const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED'];

    /** Pagamento recebido e contestado no cartão: a baixa fica até o provedor estornar. */
    private const CONTESTED = ['CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];

    private const DEAD = ['CANCELED', 'DELETED', 'REFUNDED'];

    /** Eventos que mudam o estado local da cobrança e por isso definem a ordem dos seguintes. */
    private const STATE_EVENTS = ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_REFUNDED', 'PAYMENT_RECEIVED_IN_CASH_UNDONE',
        'PAYMENT_RESTORED', 'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'];

    /** Certificado da API Pix da Efí e a marca do extrato, que saem com a credencial. */
    private const NO_CERTIFICATE = ['chargeCertificateEnc' => null, 'chargeCertificateExpiresAt' => null, 'chargeCertificateFingerprint' => null, 'statementSyncedAt' => null];

    /** Marca das tarifas antigas no número do documento (`asaas-fee:<cobrança>`), que aparecia na tela. */
    public const OLD_FEE_CODE = 'asaas-fee:';

    /** Formato de timestamp(3) ao gravar por query builder, sem perder os milissegundos. */
    private const STAMP = 'Y-m-d H:i:s.v';

    public function __construct(
        private AsaasService $asaas,
        private ChargeProviderRegistry $charges,
        private WebhooksService $webhooks,
        private AuditService $audit,
        private AlertsService $alerts,
        private ProviderChargeMirrorService $mirror,
    ) {}

    private function efi(): EfiService
    {
        return app(EfiService::class);
    }

    private static function todaySP(): string
    {
        return substr(Js::isoFromMs(Js::now() - 3 * 3600000), 0, 10);
    }

    private static function isoOf(?Carbon $d): ?string
    {
        return $d?->copy()->utc()->format('Y-m-d');
    }

    private static function dateOf(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T00:00:00Z")->utc();
    }

    /** Mensagem do erro e o `code` de AppError, quando houver. */
    private static function codeOf(Throwable $e): ?string
    {
        return $e instanceof AppError ? $e->errorCode : null;
    }

    /** @return array<string, mixed> */
    private static function settingsOf(FinancialAccount $a, ?array $extra = null): array
    {
        return array_merge(self::DEFAULT_SETTINGS, (array) ($a->chargeSettings ?? []), $extra ?? []);
    }

    private static function isPaid(?string $status): bool
    {
        return in_array($status, self::PAID, true);
    }

    private static function isContested(?string $status): bool
    {
        return in_array($status, self::CONTESTED, true);
    }

    private static function isDead(?string $status): bool
    {
        return in_array($status, self::DEAD, true);
    }

    // ------------------------------------------------------------------ credenciamento

    private function account(string $id): FinancialAccount
    {
        $a = FinancialAccount::query()->where('id', $id)->first();
        if (! $a) {
            throw Errors::notFound('Conta não encontrada.');
        }

        return $a;
    }

    /** @return array<string, mixed> */
    public function view(string $id): array
    {
        $a = $this->account($id);
        $platform = $this->asaas->platformConfig();
        $provider = $a->chargeEnabled || Js::truthy($a->chargeProvider) ? ChargeProviderRegistry::providerOf($a) : null;
        $efi = $provider === 'EFI';
        $prefix = match ($a->chargeEnvironment) {
            'PRODUCTION' => '$aact_prod_',
            'SANDBOX' => '$aact_hmlg_',
            default => '',
        };
        $keyMasked = ! Js::truthy($a->chargeKeyLast4) ? null : ($efi ? "Client_Id ••••••••{$a->chargeKeyLast4}" : "{$prefix}••••••••{$a->chargeKeyLast4}");
        $capabilities = null;
        if ($a->chargeEnabled) {
            try {
                $capabilities = $this->charges->forAccount($a)->capabilities;
            } catch (Throwable) {
                $capabilities = null;
            }
        }

        return [
            'accountId' => $a->id,
            'accountName' => $a->name,
            'provider' => $provider,
            'enabled' => $a->chargeEnabled,
            'environment' => $a->chargeEnvironment,
            'keyMasked' => $keyMasked,
            'walletId' => $a->chargeWalletId,
            'status' => $a->chargeStatus,
            // Efí: a URL vai em cada cobrança e contém o token; aqui só o prefixo.
            'webhookUrl' => $efi ? $this->efi()->notificationUrl($a->tenantId, '').'…' : $this->asaas->webhookUrlForTenant($a->tenantId),
            'webhookId' => $a->chargeWebhookId,
            'lastEventAt' => $a->chargeLastEventAt,
            'credentialedAt' => $a->chargeCredentialedAt,
            'lastCheckAt' => $a->chargeLastCheckAt,
            'settings' => self::settingsOf($a),
            'capabilities' => $capabilities,
            // Ordenações aceitas pela listagem: a tela só ordena por emissão quando a API publicada já a conhece.
            'listSorts' => Schemas::CHARGE_LIST_SORTS,
            // Vínculo das cobranças com o cadastro de contatos (Vincular contato e a aba Cobranças do contato).
            'contactLinks' => true,
            'providers' => Schemas::CHARGE_PROVIDERS,
            'simulatedAvailable' => $platform['mode'] === 'SIMULATED' || config('orvya.node_env') !== 'production',
            'platformMode' => $platform['mode'],
        ];
    }

    private function gatewayForInput(array $input): object
    {
        if ($input['environment'] === 'SIMULATED') {
            $platform = $this->asaas->platformConfig();
            if ($platform['mode'] !== 'SIMULATED' && config('orvya.node_env') === 'production') {
                throw Errors::rule('SIMULATED_NOT_ALLOWED', 'O modo simulado só está disponível quando a plataforma está em demonstração.');
            }

            return $this->charges->simulatedFor($input['provider'], 'test');
        }
        if ($input['provider'] === 'EFI') {
            return $this->efi()->gatewayForCredentials(['clientId' => $input['clientId'], 'clientSecret' => $input['clientSecret']], $input['environment']);
        }
        AsaasClient::checkKeyEnvironment($input['apiKey'], $input['environment']);

        return $this->asaas->gatewayForKey($input['apiKey'], $input['environment']);
    }

    /** @return array<string, mixed> */
    public function test(string $id, array $input): array
    {
        $this->account($id);
        $gw = $this->gatewayForInput($input);
        try {
            $r = $gw->test();

            return ['ok' => true, 'walletId' => $r['walletId'] ?? null, 'balance' => $r['balance'] ?? null];
        } catch (Throwable $e) {
            return ['ok' => false, 'error' => $e->getMessage(), 'code' => self::codeOf($e) ?? "{$input['provider']}_ERROR"];
        }
    }

    /** @return array<string, mixed> */
    public function connect(string $id, array $input): array
    {
        $a = $this->account($id);
        if ($a->chargeEnabled && ChargeProviderRegistry::providerOf($a) !== $input['provider']) {
            $label = Schemas::CHARGE_PROVIDER_LABEL[ChargeProviderRegistry::providerOf($a)] ?? null;
            throw Errors::conflict('CHARGE_PROVIDER_IN_USE', "Esta conta está credenciada no $label. Remova o credenciamento atual antes de trocar de provedor.");
        }
        $gw0 = $this->gatewayForInput($input);
        try {
            $walletId = $gw0->test()['walletId'] ?? null;
        } catch (Throwable $e) {
            throw Errors::rule(self::codeOf($e) ?? "{$input['provider']}_TEST_FAILED", 'Não foi possível conectar ao '.Schemas::CHARGE_PROVIDER_LABEL[$input['provider']].': '.$e->getMessage());
        }

        return $input['provider'] === 'EFI' ? $this->connectEfi($a, $input, $gw0, $walletId) : $this->connectAsaas($a, $input, $gw0, $walletId);
    }

    /** @return array<string, mixed> */
    private function connectAsaas(FinancialAccount $a, array $input, object $gw0, ?string $walletId): array
    {
        $tenantId = Ctx::tenantId();
        $simulated = $input['environment'] === 'SIMULATED';
        $gw = $simulated ? $this->asaas->simulatedForAccount($a->id) : $gw0;
        if ($simulated) {
            $walletId = $gw->test()['walletId'] ?? null;
        } else {
            $this->requireUnusedCredential($a, $input, $walletId);
        }
        $token = $this->asaas->newWebhookToken();
        $webhookId = null;
        $status = 'ACTIVE';
        try {
            $webhookId = $this->registerWebhook($gw, $tenantId, $token);
        } catch (Throwable $e) {
            Log::warning("[TenantAsaas] Falha ao registrar webhook da conta {$a->id}: {$e->getMessage()}");
            $status = 'WEBHOOK_PENDING';
        }
        $settings = self::settingsOf($a, $input['settings'] ?? null);
        $before = ['chargeEnabled' => $a->chargeEnabled, 'chargeEnvironment' => $a->chargeEnvironment, 'chargeKeyLast4' => $a->chargeKeyLast4];
        FinancialAccount::query()->where('id', $a->id)->update([
            'chargeProvider' => 'ASAAS',
            'chargeEnabled' => true,
            'chargeEnvironment' => $input['environment'],
            'chargeCredentialsEnc' => $simulated ? null : $this->asaas->encryptAccountKey($a->id, $tenantId, $input['apiKey']),
            'chargeKeyLast4' => $simulated ? null : mb_substr($input['apiKey'], -4),
            'chargeWalletId' => $walletId,
            'chargeStatus' => $status,
            'chargeWebhookId' => $webhookId,
            'chargeWebhookTokenHash' => Crypto::sha256($token),
            'chargeCredentialedAt' => Carbon::now(),
            'chargeLastCheckAt' => Carbon::now(),
            'chargeSettings' => $settings,
        ]);
        if ($webhookId !== $a->chargeWebhookId) {
            $this->handOverWebhook($a);
        }
        $this->forgetForeignCustomers($a, $gw);
        $this->clearProviderCache($a->id);
        $this->audit->log([
            'action' => 'financial.account.asaas.credential',
            'entity' => 'FinancialAccount',
            'entityId' => $a->id,
            'before' => $before,
            'after' => ['chargeEnabled' => true, 'chargeEnvironment' => $input['environment'], 'apiKey' => $simulated ? null : '[REDACTED]', 'walletId' => $walletId, 'status' => $status],
        ]);
        $view = $this->view($a->id);

        return array_merge($view, ['webhook' => ['status' => $status] + ($status === 'WEBHOOK_PENDING' ? ['manualSetup' => ['url' => $view['webhookUrl'], 'token' => $token]] : [])]);
    }

    /** Cadastra (ou atualiza) no provedor o webhook deste escritório, com o token da conta; devolve o id dele. */
    private function registerWebhook(object $gw, string $tenantId, string $token): ?string
    {
        return $gw->saveWebhook([
            'name' => $this->webhookName($gw, $tenantId),
            'url' => $this->asaas->webhookUrlForTenant($tenantId),
            'email' => null,
            'enabled' => true,
            'interrupted' => false,
            'apiVersion' => 3,
            'authToken' => $token,
            'sendType' => 'SEQUENTIALLY',
            'events' => AsaasService::TENANT_WEBHOOK_EVENTS,
        ])['id'] ?? null;
    }

    /** Regrava o webhook com um token novo da conta. Se não der, ela fica pendente e sem token, até a próxima verificação. */
    private function renewWebhook(FinancialAccount $a): string
    {
        $token = $this->asaas->newWebhookToken();
        try {
            $webhook = ['chargeWebhookId' => $this->registerWebhook($this->charges->forAccount($a), $a->tenantId, $token), 'chargeWebhookTokenHash' => Crypto::sha256($token), 'chargeStatus' => 'ACTIVE'];
        } catch (Throwable $e) {
            Log::warning("[TenantAsaas] Falha ao regravar o webhook da conta {$a->id}: {$e->getMessage()}");
            $webhook = ['chargeWebhookId' => null, 'chargeWebhookTokenHash' => null, 'chargeStatus' => 'WEBHOOK_PENDING'];
        }
        FinancialAccount::query()->where('id', $a->id)->update($webhook + ['chargeLastCheckAt' => Carbon::now()]);

        return $webhook['chargeStatus'];
    }

    /**
     * Até 12/2026 a mesma conta do Asaas podia ser credenciada em duas contas financeiras, com um webhook só e o token da
     * última. Quando uma delas o larga, ele passa para a que fica. Falso quando nenhuma outra o usa ou não deu para passar.
     */
    private function handOverWebhook(FinancialAccount $a): bool
    {
        $heir = ! Js::truthy($a->chargeWebhookId) ? null
            : FinancialAccount::query()->where('id', '!=', $a->id)->where('chargeEnabled', true)->where('chargeWebhookId', $a->chargeWebhookId)->orderByDesc('chargeCredentialedAt')->first();

        return $heir && $this->renewWebhook($heir) === 'ACTIVE';
    }

    /**
     * O webhook é um só por conta do Asaas e leva o token da conta financeira: credenciar a mesma conta em outra tiraria os
     * avisos (e as baixas) da primeira, sem nenhum sinal na tela.
     */
    private function requireUnusedCredential(FinancialAccount $a, array $input, ?string $walletId): void
    {
        $others = FinancialAccount::query()->where('id', '!=', $a->id)->where('chargeEnabled', true)->where('chargeEnvironment', $input['environment'])
            ->where(static fn ($q) => $q->where('chargeProvider', 'ASAAS')->orWhereNull('chargeProvider'))->get();
        foreach ($others as $other) {
            $same = Js::truthy($walletId) && $other->chargeWalletId === $walletId;
            if (! $same && Js::truthy($other->chargeCredentialsEnc)) {
                try {
                    $same = hash_equals($this->asaas->decryptAccountKey($other->id, $other->tenantId, $other->chargeCredentialsEnc), $input['apiKey']);
                } catch (Throwable) {
                    $same = false;
                }
            }
            if ($same) {
                throw Errors::conflict('CHARGE_CREDENTIAL_IN_USE', "Esta conta do Asaas já está credenciada em {$other->name}. Remova o credenciamento de lá antes de usá-la aqui ou informe a chave de outra conta.");
            }
        }
    }

    /**
     * Nome do webhook deste escritório: o do já cadastrado para o endereço dele ou "Orvya". Se "Orvya" for de outro
     * escritório com a mesma conta do Asaas, leva um sufixo, porque gravar com o mesmo nome trocaria o endereço do outro.
     */
    private function webhookName(object $gw, string $tenantId): string
    {
        $taken = false;
        foreach ($gw->listWebhooks() as $h) {
            $url = rtrim((string) ($h['url'] ?? ''), '/');
            if (Js::truthy($h['name'] ?? null) && str_ends_with($url, "/webhooks/asaas/tenant/$tenantId")) {
                return $h['name'];
            }
            $taken = $taken || (($h['name'] ?? null) === 'Orvya' && str_contains($url, '/webhooks/asaas/tenant/'));
        }

        return $taken ? 'Orvya '.substr($tenantId, -6) : 'Orvya';
    }

    /**
     * Clientes gravados com a credencial de outra conta ou ambiente não existem nesta: o vínculo sai e a próxima cobrança
     * cadastra o contato de novo. Se o provedor reconhece algum dos mais recentes, a conta é a mesma e todos ficam.
     */
    private function forgetForeignCustomers(FinancialAccount $a, object $gw): void
    {
        $links = static fn () => ProviderCustomerLink::query()->where('accountId', $a->id)->where('provider', 'ASAAS');
        $simulated = ($gw->mode ?? null) === 'SIMULATED';
        $links()->where('externalCustomerId', $simulated ? 'not like' : 'like', 'sim\_%')->delete();
        $recent = $links()->orderByDesc('createdAt')->limit(3)->pluck('externalCustomerId');
        if ($simulated || $recent->isEmpty()) {
            return;
        }
        try {
            foreach ($recent as $id) {
                if ($gw->getCustomer($id) !== null) {
                    return;
                }
            }
        } catch (Throwable $e) {
            // Sem resposta não dá para concluir que a conta mudou: a emissão confere o cliente de novo.
            Log::warning("[TenantAsaas] Clientes da conta {$a->id} não conferidos no credenciamento: {$e->getMessage()}");

            return;
        }
        $links()->delete();
    }

    /** Nomes de clientes e listas da aba Cobranças em cache são da credencial anterior. */
    private function clearProviderCache(string $accountId): void
    {
        Redis::connection()->del("asaas:customers:$accountId");
        app(TenantChargeCache::class)->invalidate($accountId);
    }

    /**
     * Efí: não há webhook por conta; cada cobrança leva a URL de notificação com um token da conta. Recredenciar
     * mantém o token, inclusive depois de remover, para que as notificações das cobranças já emitidas continuem chegando.
     *
     * @return array<string, mixed>
     */
    private function connectEfi(FinancialAccount $a, array $input, object $gw, ?string $walletId): array
    {
        $tenantId = Ctx::tenantId();
        $simulated = $input['environment'] === 'SIMULATED';
        $previous = $this->storedEfiCredentials($a);
        $token = $previous['notificationToken'] ?? $this->asaas->newWebhookToken();
        $changed = $a->chargeEnabled && ! $this->sameEfiAccount($a, $previous, $input, $gw);
        $settings = self::settingsOf($a, $input['settings'] ?? null);
        $before = ['chargeProvider' => $a->chargeProvider, 'chargeEnabled' => $a->chargeEnabled, 'chargeEnvironment' => $a->chargeEnvironment, 'chargeKeyLast4' => $a->chargeKeyLast4];
        $credentials = $simulated ? ['notificationToken' => $token] : ['clientId' => $input['clientId'], 'clientSecret' => $input['clientSecret'], 'notificationToken' => $token];
        FinancialAccount::query()->where('id', $a->id)->update([
            'chargeProvider' => 'EFI',
            'chargeEnabled' => true,
            'chargeEnvironment' => $input['environment'],
            'chargeCredentialsEnc' => $this->efi()->seal($a->id, $tenantId, $credentials),
            'chargeKeyLast4' => $simulated ? null : mb_substr($input['clientId'], -4),
            'chargeWalletId' => $walletId,
            'chargeStatus' => 'ACTIVE',
            'chargeWebhookId' => null,
            'chargeWebhookTokenHash' => Crypto::sha256($token),
            'chargeCredentialedAt' => Carbon::now(),
            'chargeLastCheckAt' => Carbon::now(),
            'chargeSettings' => $settings,
        ] + ($changed ? self::NO_CERTIFICATE : []));
        if ($changed) {
            // Espelho, extrato e certificado são da conta ou do ambiente anterior: somados aos novos, dariam cobrança de teste como real.
            $this->clearProviderCopies($a);
        }
        $this->audit->log([
            'action' => 'financial.account.efi.credential',
            'entity' => 'FinancialAccount',
            'entityId' => $a->id,
            'before' => $before,
            'after' => ['chargeProvider' => 'EFI', 'chargeEnabled' => true, 'chargeEnvironment' => $input['environment'], 'clientId' => $simulated ? null : '••••'.mb_substr($input['clientId'], -4), 'clientSecret' => $simulated ? null : '[REDACTED]'],
        ]);
        // Espelho das cobranças: carga completa em segundo plano (inclui as emitidas no painel/app da Efí).
        $this->mirror->enqueueFull(['id' => $a->id, 'tenantId' => $tenantId]);

        return array_merge($this->view($a->id), ['webhook' => ['status' => 'ACTIVE']]);
    }

    /** @return array{clientId?: string, clientSecret?: string, notificationToken?: string} */
    private function storedEfiCredentials(FinancialAccount $a): array
    {
        if (! Js::truthy($a->chargeCredentialsEnc)) {
            return [];
        }
        try {
            return $this->efi()->credentialsOf($a);
        } catch (Throwable) {
            return [];
        }
    }

    /**
     * A credencial nova é da mesma conta Efí? O ambiente e o Client_Id respondem; com outro Client_Id (aplicação nova na
     * mesma conta), vale a Efí reconhecer alguma das cobranças mais recentes do espelho.
     *
     * @param  array<string, mixed>  $previous
     */
    private function sameEfiAccount(FinancialAccount $a, array $previous, array $input, object $gw): bool
    {
        if ($a->chargeEnvironment !== $input['environment']) {
            return false;
        }
        if (($previous['clientId'] ?? null) === ($input['clientId'] ?? null)) {
            return true;
        }
        foreach (ProviderCharge::query()->where('accountId', $a->id)->orderByDesc('providerCreatedAt')->limit(3)->pluck('externalId') as $id) {
            if ($gw->getPayment($id) !== null) {
                return true;
            }
        }

        return false;
    }

    /** Cópias locais do provedor (espelho, extrato e caches) não valem para a credencial de outra conta. */
    private function clearProviderCopies(FinancialAccount $a): void
    {
        $this->mirror->clear($a);
        ProviderStatementLine::query()->where('accountId', $a->id)->delete();
        $this->clearProviderCache($a->id);
    }

    private function auditPrefix(FinancialAccount $a): string
    {
        return 'financial.account.'.strtolower(ChargeProviderRegistry::providerOf($a));
    }

    /** @return array<string, mixed> */
    public function updateSettings(string $id, array $settings): array
    {
        $a = $this->account($id);
        $before = $a->chargeSettings;
        FinancialAccount::query()->where('id', $id)->update(['chargeSettings' => $settings]);
        $this->audit->log(['action' => $this->auditPrefix($a).'.settings', 'entity' => 'FinancialAccount', 'entityId' => $id, 'before' => $before, 'after' => $settings]);

        return $this->view($id);
    }

    /** @return array<string, mixed> */
    public function verifyWebhook(string $id): array
    {
        $a = $this->account($id);
        if (! $a->chargeEnabled) {
            throw Errors::rule('ACCOUNT_NOT_CREDENTIALED', 'Credencie esta conta para emitir boletos nas configurações de contas.');
        }
        $gw = $this->charges->forAccount($a);
        // Sem webhook por conta (Efí): a notificação acompanha cada cobrança.
        if (! Js::truthy($gw->capabilities['webhookAutoSetup'] ?? null)) {
            return ['status' => $a->chargeStatus ?? 'ACTIVE', 'notApplicable' => true];
        }
        if (! Js::truthy($a->chargeWebhookTokenHash)) {
            return ['status' => $this->renewWebhook($a)];
        }
        ['status' => $status, 'id' => $webhookId] = $this->webhookSituation($a, $gw);
        FinancialAccount::query()->where('id', $id)->update(['chargeStatus' => $status, 'chargeWebhookId' => $webhookId ?? $a->chargeWebhookId, 'chargeLastCheckAt' => Carbon::now()]);

        return ['status' => $status];
    }

    /**
     * Situação do webhook no provedor. Vale o endereço, e não o nome: um webhook "Orvya" apontado para outro lugar, ou
     * desligado, não traz nenhuma baixa. O token não dá para conferir (o provedor não o devolve).
     *
     * @return array{status: string, id: ?string}
     */
    private function webhookSituation(FinancialAccount $a, object $gw): array
    {
        $url = $this->asaas->webhookUrlForTenant($a->tenantId);
        $found = null;
        foreach ($gw->listWebhooks() as $h) {
            if (rtrim((string) ($h['url'] ?? ''), '/') === $url && ($h['enabled'] ?? true) !== false) {
                $found = $h;
                break;
            }
        }

        return ['status' => $found ? (Js::truthy($found['interrupted'] ?? null) ? 'ERROR' : 'ACTIVE') : 'WEBHOOK_PENDING', 'id' => $found['id'] ?? null];
    }

    /** Apaga o webhook da conta, salvo se outro escritório com a mesma conta do Asaas o regravou para si. */
    private function deleteOwnWebhook(FinancialAccount $a): void
    {
        $gw = $this->charges->forAccount($a);
        foreach ($gw->listWebhooks() as $h) {
            if (($h['id'] ?? null) === $a->chargeWebhookId && ! str_ends_with(rtrim((string) ($h['url'] ?? ''), '/'), "/webhooks/asaas/tenant/{$a->tenantId}")) {
                return;
            }
        }
        $gw->deleteWebhook($a->chargeWebhookId);
    }

    public function disconnect(string $id): void
    {
        $a = $this->account($id);
        if ($a->chargeEnabled && Js::truthy($a->chargeWebhookId) && ! $this->handOverWebhook($a)) {
            try {
                $this->deleteOwnWebhook($a);
            } catch (Throwable) {
                // melhor esforço
            }
        }
        // Da Efí fica só o token de notificação (cifrado): ele está nos boletos já emitidos, que voltam a avisar se a conta
        // for credenciada de novo.
        $token = ! $a->chargeEnabled || ChargeProviderRegistry::providerOf($a) === 'EFI' ? ($this->storedEfiCredentials($a)['notificationToken'] ?? null) : null;
        FinancialAccount::query()->where('id', $id)->update([
            'chargeProvider' => null, 'chargeEnabled' => false, 'chargeCredentialsEnc' => $token === null ? null : $this->efi()->seal($a->id, $a->tenantId, ['notificationToken' => $token]),
            'chargeKeyLast4' => null, 'chargeWebhookId' => null, 'chargeWebhookTokenHash' => null, 'chargeStatus' => null, 'chargeWalletId' => null, 'chargeEnvironment' => null,
        ] + self::NO_CERTIFICATE);
        $this->clearProviderCopies($a);
        $this->audit->log(['action' => $this->auditPrefix($a).'.remove', 'entity' => 'FinancialAccount', 'entityId' => $id, 'before' => ['chargeProvider' => $a->chargeProvider, 'chargeEnabled' => $a->chargeEnabled, 'chargeEnvironment' => $a->chargeEnvironment]]);
    }

    /**
     * Mantém as chaves ativas (o Asaas desabilita chaves sem uso por 3 meses).
     *
     * @return array{checked: int, ok: int}
     */
    public function keepalive(): array
    {
        $accounts = FinancialAccount::admin()->where('chargeEnabled', true)->whereNotNull('chargeCredentialsEnc')
            ->where(static fn ($q) => $q->where('chargeProvider', 'ASAAS')->orWhereNull('chargeProvider'))
            ->whereIn('tenantId', static fn ($live) => $live->select('id')->from('Tenant')->whereNull('deletedAt')->whereNull('purgedAt'))->get();
        $ok = 0;
        foreach ($accounts as $a) {
            try {
                $gw = $this->asaas->forAccount($a);
                $gw->test();
                // A chave voltou a responder: o erro anterior sai, se o webhook também estiver em ordem.
                $back = $a->chargeStatus === 'ERROR' ? ['chargeStatus' => $this->webhookSituation($a, $gw)['status']] : [];
                FinancialAccount::admin()->where('id', $a->id)->update($back + ['chargeLastCheckAt' => Carbon::now()]);
                $ok++;
            } catch (Throwable $e) {
                // Provedor fora do ar ou no limite de requisições não é erro da credencial.
                $passing = $e instanceof AppError && ($e->status >= 500 || $e->status === 429);
                FinancialAccount::admin()->where('id', $a->id)->update(($passing ? [] : ['chargeStatus' => 'ERROR']) + ['chargeLastCheckAt' => Carbon::now()]);
                Log::warning("[TenantAsaas] keepalive falhou para a conta {$a->id}: {$e->getMessage()}");
            }
        }
        $platform = $this->asaas->platformConfig();
        if ($platform['mode'] !== 'SIMULATED') {
            // Como no original, só a chamada test() é protegida: platform() sem credencial propaga BILLING_DISCONNECTED.
            $gateway = $this->asaas->platform();
            try {
                $gateway->test();
            } catch (Throwable) {
                // melhor esforço
            }
        }

        return ['checked' => $accounts->count(), 'ok' => $ok];
    }

    // ------------------------------------------------------------------ emissão de cobrança

    /** @return array{kind: string, entry: ?FinancialEntry, bill: ?Bill, contact: ?Contact, account: ?FinancialAccount} */
    private function target(string $kind, string $id): array
    {
        if ($kind === 'entry') {
            $entry = FinancialEntry::query()->with(['counterpart', 'account'])->where('id', $id)->whereNull('deletedAt')->first();
            if (! $entry) {
                throw Errors::notFound('Lançamento não encontrado.');
            }
            if (Js::truthy($entry->billId)) {
                return $this->target('bill', $entry->billId);
            }

            return ['kind' => $kind, 'entry' => $entry, 'bill' => null, 'contact' => $entry->counterpart, 'account' => $entry->account];
        }
        $bill = Bill::query()->with('client')->where('id', $id)->first();
        if (! $bill) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        $entry = Js::truthy($bill->entryId) ? FinancialEntry::query()->with(['counterpart', 'account'])->where('id', $bill->entryId)->first() : null;
        $account = $entry?->account
            ?? FinancialAccount::query()->where('chargeEnabled', true)->where('isActive', true)->orderByDesc('isDefault')->first()
            ?? FinancialAccount::query()->where('isDefault', true)->first();

        return ['kind' => $kind, 'entry' => $entry, 'bill' => $bill, 'contact' => $bill->client, 'account' => $account];
    }

    private static function sourceOf(array $t): FinancialEntry|Bill|null
    {
        return $t['kind'] === 'bill' ? $t['bill'] : $t['entry'];
    }

    /** @return array<string, mixed> */
    private function chargeView(array $t): array
    {
        $src = self::sourceOf($t);
        $entry = $t['entry'];
        $isBill = $t['kind'] === 'bill';

        return [
            'entryId' => $entry?->id,
            'billId' => $t['bill']?->id,
            'accountId' => $t['account']?->id,
            'chargeExternalId' => $src?->chargeExternalId,
            'status' => $src?->chargeStatus,
            'billingType' => $entry?->chargeBillingType,
            'value' => (string) ($isBill ? $t['bill']->netValue : $entry->value),
            'dueDate' => self::isoOf($isBill ? $t['bill']->dueDate : $entry->dueDate),
            'invoiceUrl' => $src?->chargeUrl,
            'bankSlipUrl' => $src?->boletoUrl,
            'identificationField' => $src?->identificationField,
            'pix' => Js::truthy($src?->pixPayload) ? ['payload' => $src->pixPayload, 'expiresAt' => $entry?->pixExpiresAt] : null,
            'simulated' => $t['account']?->chargeEnvironment === 'SIMULATED',
            'environment' => $t['account']?->chargeEnvironment,
        ];
    }

    /** @return array<string, mixed> */
    public function getCharge(string $kind, string $id): array
    {
        $t = $this->target($kind, $id);
        if (! Js::truthy(self::sourceOf($t)?->chargeExternalId)) {
            throw Errors::notFound('Nenhuma cobrança emitida.');
        }

        return $this->chargeView($t);
    }

    /** @return array<string, mixed> */
    public function charge(string $kind, string $id, array $input): array
    {
        $target = $this->target($kind, $id);
        $targetId = $target['bill']?->id ?? $target['entry']->id;
        $key = 'lock:charge:'.Ctx::tenantId().":$targetId";
        $token = bin2hex(random_bytes(24));
        if (! Redis::connection()->set($key, $token, 'EX', 300, 'NX')) {
            throw Errors::conflict('CHARGE_IN_PROGRESS', 'A cobrança já está sendo emitida. Aguarde e atualize a página.');
        }
        try {
            return $this->issueCharge($target['kind'], $targetId, $input);
        } finally {
            // Redis fora: o lock expira no TTL; a falha ao soltar não pode mascarar a cobrança já emitida.
            try {
                // O phpredis aplica OPT_PREFIX às chaves do EVAL.
                Redis::connection()->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $key, $token);
            } catch (Throwable) {
                // expira no TTL
            }
        }
    }

    public function requireDocument(Contact $contact): string
    {
        $docs = (array) ($contact->documents ?? []);
        $doc = Validators::cleanCpfCnpj(Js::truthy($docs['cnpj'] ?? null) ? $docs['cnpj'] : (Js::truthy($docs['cpf'] ?? null) ? $docs['cpf'] : ''));
        if (! Js::truthy($doc) || ! Validators::isValidCpfCnpj($doc)) {
            throw Errors::rule('CONTACT_MISSING_DOCUMENT', "Informe o CPF/CNPJ de {$contact->name} para emitir a cobrança.", ['contactId' => $contact->id, 'contactName' => $contact->name]);
        }

        return $doc;
    }

    /**
     * Pagador da cobrança a partir do contato (provedores sem cadastro de clientes recebem estes dados em cada cobrança).
     *
     * @return array<string, mixed>
     */
    public function payerOf(Contact $contact): array
    {
        $document = $this->requireDocument($contact);
        $phone = $contact->phones[0]['number'] ?? null;
        $addr = $contact->addresses[0] ?? null;

        return [
            'name' => $contact->name,
            'document' => $document,
            'email' => $contact->emails[0]['address'] ?? null,
            'phone' => Js::truthy($phone) ? Validators::onlyDigits($phone) : null,
            'address' => Js::truthy($addr) ? ['street' => $addr['street'] ?? null, 'number' => $addr['number'] ?? null, 'complement' => $addr['complement'] ?? null, 'district' => $addr['district'] ?? null, 'zipCode' => $addr['zipCode'] ?? null, 'city' => $addr['city'] ?? null, 'state' => $addr['state'] ?? null] : null,
        ];
    }

    /**
     * Cliente da cobrança: o vínculo no provedor (Asaas) ou, sem cadastro de clientes (Efí), o documento do pagador.
     *
     * @return array{customer: string, payer: array<string, mixed>}
     */
    public function customerFor(FinancialAccount $account, object $gw, Contact $contact): array
    {
        $payer = $this->payerOf($contact);

        return ['customer' => Js::truthy($gw->capabilities['customers'] ?? null) ? $this->ensureCustomer($account, $contact) : $payer['document'], 'payer' => $payer];
    }

    /**
     * Cliente do contato no provedor desta conta (CPF/CNPJ obrigatório). O vínculo é reaproveitado com o cadastro atual do
     * contato, porque o boleto e a nota saem com os dados do cliente do provedor; se ele não existe mais ali (chave de outra
     * conta ou ambiente, cliente excluído no provedor), outro é cadastrado.
     */
    public function ensureCustomer(FinancialAccount $account, Contact $contact): string
    {
        $doc = $this->requireDocument($contact);
        $provider = ChargeProviderRegistry::providerOf($account);
        $gw = $this->charges->forAccount($account);
        $settings = self::settingsOf($account);
        $phone = $contact->phones[0]['number'] ?? null;
        $addr = $contact->addresses[0] ?? null;
        $data = [
            'name' => $contact->name,
            'cpfCnpj' => $doc,
            'email' => $contact->emails[0]['address'] ?? null,
            'mobilePhone' => Js::truthy($phone) ? Validators::onlyDigits($phone) : null,
            'postalCode' => Js::truthy($addr['zipCode'] ?? null) ? Validators::onlyDigits($addr['zipCode']) : null,
            'address' => $addr['street'] ?? null,
            'addressNumber' => $addr['number'] ?? null,
            'complement' => $addr['complement'] ?? null,
            'province' => $addr['district'] ?? null,
            'notificationDisabled' => ! Js::truthy($settings['notifyPayer'] ?? null),
        ];
        $link = ProviderCustomerLink::query()->where('accountId', $account->id)->where('provider', $provider)->where('contactId', $contact->id)->first();
        if ($link && $this->refreshCustomer($gw, $link->externalCustomerId, $data)) {
            return $link->externalCustomerId;
        }
        $customer = $gw->createCustomer($data + ['externalReference' => $contact->id]);
        $saved = ProviderCustomerLink::upsertOne(
            ['accountId' => $account->id, 'provider' => $provider, 'contactId' => $contact->id],
            ['tenantId' => Ctx::tenantId(), 'externalCustomerId' => $customer['id']],
            $link ? ['externalCustomerId' => $customer['id']] : [],
        );

        return $saved->externalCustomerId;
    }

    /**
     * Leva o cadastro do contato ao cliente do provedor; falso quando ele não existe nesta conta. Só vão os campos
     * preenchidos: o que falta no Orvya não apaga o que foi digitado no provedor. Outra falha interrompe a emissão, para o
     * boleto não sair com o dado antigo.
     *
     * @param  array<string, mixed>  $data
     */
    private function refreshCustomer(object $gw, string $id, array $data): bool
    {
        if (! AsaasService::sameEnvironment($gw, $id)) {
            return false;
        }
        if ($data['address'] !== null) {
            $data['complement'] ??= '';
        }
        try {
            $customer = $gw->updateCustomer($id, array_filter($data, static fn ($v) => $v !== null));
        } catch (AppError $e) {
            if ($e->status === 404 || $e->errorCode === 'ASAAS_invalid_customer') {
                return false;
            }
            throw $e;
        }

        return ! Js::truthy($customer['deleted'] ?? null);
    }

    /** @return array<string, mixed> */
    private function issueCharge(string $kind, string $id, array $input): array
    {
        $t = $this->target($kind, $id);
        $tenantId = Ctx::tenantId();
        if ($t['kind'] === 'entry') {
            if ($t['entry']->direction !== 'IN') {
                throw Errors::rule('CHARGE_INVALID_ENTRY', 'Somente lançamentos de entrada podem gerar boleto/PIX.');
            }
            if ($t['entry']->settled) {
                throw Errors::conflict('ENTRY_ALREADY_SETTLED', 'Este lançamento já foi recebido.');
            }
        } elseif (! in_array($t['bill']->status, ['OPEN', 'OVERDUE'], true)) {
            throw Errors::conflict('BILL_NOT_OPEN', 'Somente faturas em aberto podem gerar cobrança.');
        }
        $src = $kind === 'bill' ? $t['bill'] : $t['entry'];
        if (Js::truthy($src->chargeExternalId) && ! self::isDead($src->chargeStatus)) {
            throw Errors::conflict('CHARGE_ALREADY_EXISTS', 'Já existe uma cobrança emitida para este registro.');
        }
        $account = $t['account'];
        if (! $account || ! $account->chargeEnabled) {
            throw Errors::rule('ACCOUNT_NOT_CREDENTIALED', 'Credencie esta conta para emitir boletos nas configurações de contas.');
        }
        if (! $account->isActive) {
            throw Errors::field('accountId', 'Conta inativa');
        }
        $contact = $t['contact'];
        if (! $contact) {
            throw Errors::rule('CONTACT_MISSING', 'Informe o cliente do lançamento para emitir a cobrança.');
        }
        $settings = self::settingsOf($account);
        $this->requireDocument($contact);
        $baseDue = self::isoOf($kind === 'bill' ? $t['bill']->dueDate : $t['entry']->dueDate);
        $today = self::todaySP();
        $inputDue = $input['dueDate'] ?? null;
        if (Js::truthy($inputDue) && strcmp($inputDue, $today) < 0) {
            throw Errors::rule('DUE_DATE_PAST', 'A data de vencimento deve ser hoje ou futura.');
        }
        $dueDate = $inputDue ?? (strcmp($baseDue, $today) < 0 ? $today : $baseDue);
        $gw = $this->charges->forAccount($account);
        ['customer' => $customer, 'payer' => $payer] = $this->customerFor($account, $gw, $contact);
        $value = Js::number($kind === 'bill' ? $t['bill']->netValue : $t['entry']->value);
        $parts = array_values(array_filter([$kind === 'bill' ? "Fatura nº {$t['bill']->number}" : $t['entry']->description, $settings['instructions'] ?? null], Js::truthy(...)));
        $description = mb_substr(implode(' — ', $parts), 0, 500);
        // Uma emissão anterior pode ter sido aceita pelo Asaas sem chegar ao commit local (queda do banco ou do
        // processo), e uma cancelada pode ter sido restaurada no painel. O Asaas não deduplica externalReference: adota a
        // cobrança viva em vez de emitir uma segunda.
        $externalReference = "$kind:$id";
        $orphan = $this->liveCharge($gw, $externalReference, ['value' => $value, 'dueDate' => $dueDate, 'billingType' => $input['billingType']]);
        $discount = $settings['discount'] ?? null;
        if (! $orphan) {
            self::requireTerms($gw, $settings, $value);
        }
        $payment = $orphan ?? $gw->createPayment([
            'customer' => $customer,
            'payer' => $payer,
            'billingType' => $input['billingType'],
            'value' => $value,
            'dueDate' => $dueDate,
            'description' => $description,
            'externalReference' => $externalReference,
            'fine' => ['value' => $settings['finePct']],
            'interest' => ['value' => $settings['interestPct']],
        ] + (Js::truthy($discount) ? ['discount' => ['value' => $discount['value'] ?? null, 'dueDateLimitDays' => $discount['dueDateLimitDays'] ?? null, 'type' => $discount['type'] ?? null]] : []));
        // O pagamento já existe no provedor. Falhas nos dados auxiliares não podem permitir uma segunda emissão.
        ['pixExpiresAt' => $expires] = $slip = self::slipOf($gw, (string) $payment['id'], $input['billingType']);
        $billingType = $orphan['billingType'] ?? $input['billingType'];
        $common = [
            'chargeProvider' => ChargeProviderRegistry::providerOf($account),
            'chargeExternalId' => $payment['id'],
            'chargeStatus' => $payment['status'] ?? 'PENDING',
            'chargeUrl' => $payment['invoiceUrl'] ?? null,
            'boletoUrl' => $payment['bankSlipUrl'] ?? null,
            'identificationField' => $slip['identificationField'],
            'pixPayload' => $slip['pixPayload'],
            // Eventos da cobrança anterior (cancelada) não ordenam os da nova.
            'chargeLastEventAt' => null,
        ];
        $saved = Db::tx(function () use ($t, $tenantId, $common, $billingType, $expires, $kind, $id, $payment, $value, $dueDate, $orphan) {
            if (! $this->stillIssuable($t, $tenantId)) {
                return false;
            }
            if ($t['entry']) {
                FinancialEntry::query()->where('id', $t['entry']->id)->where('tenantId', $tenantId)->update($common + ['chargeBillingType' => $billingType, 'pixExpiresAt' => $expires]);
            }
            if ($t['bill']) {
                Bill::query()->where('id', $t['bill']->id)->where('tenantId', $tenantId)->update($common);
            }
            $this->audit->log(['action' => 'financial.charge.create', 'entity' => $kind === 'bill' ? 'Bill' : 'FinancialEntry', 'entityId' => $id, 'after' => ['chargeExternalId' => $payment['id'], 'billingType' => $billingType, 'value' => $value, 'dueDate' => $dueDate] + ($orphan ? ['adoptedOrphan' => true] : [])], 'pgsql');

            return true;
        });
        if (! $saved) {
            $this->withdrawIssued($gw, (string) $payment['id'], $externalReference);
        }
        if ($orphan && ($orphan['status'] ?? null) !== 'PENDING') {
            // Paga ou vencida antes de chegar aqui: o aviso do provedor foi ignorado porque o registro ainda não tinha a cobrança.
            $this->ingestRemoteState($account, $gw->provider, $orphan, ['eventId' => 'adopt_'.$orphan['id'].'_'.($orphan['status'] ?? '')]);
        }
        // O boleto vai sozinho para os documentos do cliente (e do processo do lançamento).
        app(ChargeSlipArchive::class)->schedule($account, $payment + ['billingType' => $input['billingType'], 'externalReference' => $externalReference], $contact->id, $t['entry']?->matterId, self::slipLabel($t['bill'], $t['entry']));

        // `dueDate` é o do registro; o da cobrança difere quando ele já venceu (o provedor não aceita data passada).
        return $this->chargeView($this->target($kind, $id)) + ['chargeDueDate' => substr((string) ($payment['dueDate'] ?? $dueDate), 0, 10)]
            + (Js::truthy($payment['notice'] ?? null) ? ['notice' => $payment['notice']] : []);
    }

    /**
     * Padrões da conta que o boleto não levaria como estão: juros acima do teto da Efí, que ela cortaria, e desconto que
     * zera a cobrança. Os dois podem ter sido salvos antes de a tela recusá-los.
     *
     * @param  array<string, mixed>  $settings
     */
    private static function requireTerms(object $gw, array $settings, int|float $value): void
    {
        if ($gw->provider === 'EFI' && Js::number($settings['interestPct'] ?? 0) > Schemas::EFI_MAX_INTEREST_PCT) {
            throw Errors::rule('CHARGE_INTEREST_LIMIT', 'Os juros padrão desta conta passam de 9,9% ao mês, o máximo nas cobranças da Efí. Ajuste os padrões de cobrança da conta e emita de novo.');
        }
        $discount = $settings['discount'] ?? null;
        if (Js::truthy($discount) && (($discount['type'] ?? null) === 'FIXED' ? Money::toCents($discount['value'] ?? 0) >= Money::toCents($value) : Js::number($discount['value'] ?? 0) >= 100)) {
            throw Errors::rule('CHARGE_DISCOUNT_LIMIT', 'O desconto padrão desta conta é igual ou maior que o valor da cobrança. Ajuste os padrões de cobrança da conta e emita de novo.');
        }
    }

    /**
     * Cobrança já viva no provedor para o mesmo registro. A paga vale como está (falta só a baixa); a que tem outro valor,
     * vencimento ou forma sai, para o cliente não receber um boleto diferente do que a tela confirma.
     *
     * @param  array{value: float|int, dueDate: string, billingType: string}  $wanted
     * @return array<string, mixed>|null
     */
    private function liveCharge(object $gw, string $externalReference, array $wanted): ?array
    {
        $live = array_values(array_filter($gw->listPayments(['externalReference' => $externalReference]), static fn ($p) => ($p['externalReference'] ?? null) === $externalReference && ! Js::truthy($p['deleted'] ?? null) && ! self::isDead($p['status'] ?? '')));
        foreach ($live as $p) {
            if (self::isPaid($p['status'] ?? null)) {
                return $p;
            }
        }
        $adopted = null;
        foreach ($live as $p) {
            $same = Money::toCents($p['value'] ?? null) === Money::toCents($wanted['value']) && substr((string) ($p['dueDate'] ?? ''), 0, 10) === $wanted['dueDate'] && ($p['billingType'] ?? null) === $wanted['billingType'];
            if ($same && $adopted === null) {
                $adopted = $p;
            } else {
                $gw->deletePayment($p['id']);
            }
        }

        return $adopted;
    }

    /**
     * A emissão leva segundos no provedor. Com o registro travado, confere que ele continua como estava: em aberto, com o
     * mesmo valor e vencimento e sem outra cobrança.
     */
    private function stillIssuable(array $t, string $tenantId): bool
    {
        $now = [];
        foreach (['entry' => 'FinancialEntry', 'bill' => 'Bill'] as $key => $table) {
            if ($t[$key]) {
                Db::app()->select("SELECT id FROM \"$table\" WHERE id = ? AND \"tenantId\" = ? FOR UPDATE", [$t[$key]->id, $tenantId]);
                $now[$key] = $t[$key]->fresh();
                if (! $now[$key] || $now[$key]->chargeExternalId !== $t[$key]->chargeExternalId || self::isoOf($now[$key]->dueDate) !== self::isoOf($t[$key]->dueDate)) {
                    return false;
                }
            }
        }
        if ($t['kind'] === 'bill') {
            return in_array($now['bill']->status, ['OPEN', 'OVERDUE'], true) && Money::toCents($now['bill']->netValue) === Money::toCents($t['bill']->netValue);
        }

        return ! $now['entry']->deletedAt && ! $now['entry']->settled && $now['entry']->accountId === $t['entry']->accountId && Money::toCents($now['entry']->value) === Money::toCents($t['entry']->value);
    }

    /** O registro mudou durante a emissão: a cobrança recém-criada sai do provedor, em vez de ficar viva sem dono. */
    private function withdrawIssued(object $gw, string $paymentId, string $externalReference): never
    {
        try {
            $gw->deletePayment($paymentId);
        } catch (Throwable $e) {
            Log::error("[TenantAsaas] Cobrança $paymentId ($externalReference) ficou viva no provedor depois de o registro mudar: {$e->getMessage()}");
            throw Errors::conflict('CHARGE_TARGET_CHANGED', 'O registro mudou enquanto a cobrança era emitida, e não foi possível cancelá-la no provedor. Cancele-a em Cobranças antes de emitir outra.');
        }
        throw Errors::conflict('CHARGE_TARGET_CHANGED', 'O registro mudou enquanto a cobrança era emitida, por isso ela foi cancelada. Atualize a página e confira antes de emitir de novo.');
    }

    /**
     * Linha digitável e PIX atuais da cobrança: os dois mudam com o vencimento e com o valor. O que o provedor não
     * entregar fica vazio, para o cliente não pagar pelos anteriores.
     *
     * @return array{identificationField: ?string, pixPayload: ?string, pixExpiresAt: ?string}
     */
    public static function slipOf(object $gw, string $id, ?string $billingType): array
    {
        $idf = $billingType !== 'PIX' ? self::quiet(static fn () => $gw->identificationField($id)) : null;
        $pix = $billingType !== 'BOLETO' || Js::truthy($gw->capabilities['pixOnBoleto'] ?? null) ? self::quiet(static fn () => $gw->pixQrCode($id)) : null;

        return [
            'identificationField' => $idf['identificationField'] ?? null,
            'pixPayload' => $pix['payload'] ?? null,
            'pixExpiresAt' => Js::truthy($pix['expirationDate'] ?? null) ? Carbon::parse(str_replace(' ', 'T', $pix['expirationDate']).'-03:00')->utc()->format(self::STAMP) : null,
        ];
    }

    /**
     * Grava no lançamento e na fatura a linha digitável e o PIX da cobrança alterada no provedor. A linha traz o
     * vencimento e o valor: se ela mudou, o boleto guardado nos documentos é trocado pelo atual.
     *
     * @param  array<string, mixed>  $p
     */
    private function refreshSlip(string $tenantId, ?string $accountId, array $p): void
    {
        $account = FinancialAccount::query()->where('id', $accountId)->where('tenantId', $tenantId)->first();
        $gw = $account ? self::quiet(fn () => $this->charges->forAccount($account)) : null;
        if (! $gw) {
            return;
        }
        $slip = self::slipOf($gw, (string) $p['id'], $p['billingType'] ?? null);
        $entry = static fn () => FinancialEntry::query()->where('chargeExternalId', $p['id'])->where('tenantId', $tenantId);
        $bill = static fn () => Bill::query()->where('chargeExternalId', $p['id'])->where('tenantId', $tenantId);
        $before = $entry()->value('identificationField') ?? $bill()->value('identificationField');
        $entry()->update($slip);
        $bill()->update(array_diff_key($slip, ['pixExpiresAt' => true]));
        if ($before !== null && $slip['identificationField'] !== $before) {
            app(ChargeSlipArchive::class)->replace($account->id, $p);
        }
    }

    /** `.catch(() => null)`. */
    private static function quiet(callable $fn): mixed
    {
        try {
            return $fn();
        } catch (Throwable) {
            return null;
        }
    }

    public function cancelCharge(string $kind, string $id): void
    {
        $t = $this->target($kind, $id);
        $src = self::sourceOf($t);
        if (! Js::truthy($src?->chargeExternalId) || self::isDead($src->chargeStatus)) {
            throw Errors::notFound('Nenhuma cobrança ativa.');
        }
        if (self::isPaid($src->chargeStatus) || self::isContested($src->chargeStatus)) {
            throw Errors::conflict('CHARGE_ALREADY_PAID', 'A cobrança já foi paga e não pode ser cancelada.');
        }
        if (! $t['account']?->chargeEnabled) {
            throw Errors::rule('ACCOUNT_NOT_CREDENTIALED', 'Esta conta está sem credencial de cobrança, e a cobrança pode continuar valendo no provedor. Credencie-a de novo nas configurações de contas e repita o cancelamento.');
        }
        $tenantId = Ctx::tenantId();
        $found = $this->withdrawFromProvider($t['account'], $src, $tenantId);
        Db::tx(function () use ($t, $tenantId, $src, $kind, $id, $found) {
            if ($t['entry']) {
                FinancialEntry::query()->where('id', $t['entry']->id)->where('tenantId', $tenantId)->where('chargeExternalId', $src->chargeExternalId)->update(['chargeStatus' => 'CANCELED']);
            }
            if ($t['bill']) {
                Bill::query()->where('id', $t['bill']->id)->where('tenantId', $tenantId)->update(['chargeStatus' => 'CANCELED']);
            }
            $this->audit->log(['action' => 'financial.charge.cancel', 'entity' => $kind === 'bill' ? 'Bill' : 'FinancialEntry', 'entityId' => $id, 'before' => ['chargeExternalId' => $src->chargeExternalId]] + ($found ? [] : ['after' => ['notFoundAtProvider' => true]]), 'pgsql');
        });
        app(ChargeSlipArchive::class)->cancel([$src->chargeExternalId]);
    }

    /**
     * Cancela a cobrança no provedor; falso quando ela não existe na conta credenciada hoje. Nesse caso o cancelamento não
     * prova nada: ela pode ter sido emitida com outra credencial e continuar valendo. A primeira tentativa diz isso e para;
     * repetida, libera o registro, porque daqui não há mais como cancelar. Cobrança de teste, sem valor real, sai direto.
     */
    private function withdrawFromProvider(FinancialAccount $account, FinancialEntry|Bill $src, string $tenantId): bool
    {
        $id = $src->chargeExternalId;
        $gw = $this->charges->forAccount($account);
        $simulated = str_starts_with($id, 'sim_');
        if (($src->chargeProvider ?? 'ASAAS') === ChargeProviderRegistry::providerOf($account) && $simulated === (($gw->mode ?? null) === 'SIMULATED')) {
            $remote = $gw->getPayment($id);
            if ($remote !== null) {
                if (! Js::truthy($remote['deleted'] ?? null)) {
                    $gw->deletePayment($id);
                }

                return true;
            }
        }
        $test = $simulated || str_contains((string) parse_url((string) ($src->chargeUrl ?? $src->boletoUrl), PHP_URL_HOST), 'sandbox');
        $warned = "charge:cancel-unknown:$tenantId:$id";
        if (! $test && ! Redis::connection()->get($warned)) {
            Redis::connection()->setex($warned, 7 * 86400, '1');
            throw Errors::conflict('CHARGE_NOT_FOUND_AT_PROVIDER', 'Esta cobrança não existe na conta de cobrança credenciada hoje: ela foi emitida com outra credencial e pode continuar valendo. Cancele-a no painel da conta em que foi emitida e repita o cancelamento aqui para liberar o registro.');
        }

        return false;
    }

    /**
     * Vincula a um lançamento de entrada uma cobrança emitida fora do Orvya (painel/app da Efí): grava a referência e a
     * URL de notificação no provedor e os dados da cobrança no lançamento. Se a cobrança já mudou de situação (paga,
     * vencida), o estado atual passa pelo pipeline de webhooks e dá a baixa como numa cobrança emitida aqui.
     *
     * @return array<string, mixed>
     */
    public function adoptCharge(string $entryId, FinancialAccount $account, object $gw, array $p): array
    {
        if (! ChargeGatewayUtils::hasMirror($gw)) {
            throw new AppError(422, 'CHARGE_UNSUPPORTED', 'O vínculo de cobranças não está disponível neste provedor.');
        }
        $t = $this->target('entry', $entryId);
        if ($t['kind'] !== 'entry' || ! $t['entry']) {
            throw Errors::rule('CHARGE_INVALID_ENTRY', 'Lançamentos de fatura recebem a cobrança pela própria fatura.');
        }
        $entry = $t['entry'];
        if ($entry->direction !== 'IN') {
            throw Errors::rule('CHARGE_INVALID_ENTRY', 'Somente lançamentos de entrada podem receber uma cobrança.');
        }
        if ($entry->settled) {
            throw Errors::conflict('ENTRY_ALREADY_SETTLED', 'Este lançamento já foi recebido.');
        }
        if ($entry->accountId !== $account->id) {
            throw Errors::field('entryId', 'O lançamento precisa ser da mesma conta da cobrança.');
        }
        if (Js::truthy($entry->chargeExternalId) && ! self::isDead($entry->chargeStatus)) {
            throw Errors::conflict('CHARGE_ALREADY_EXISTS', 'Já existe uma cobrança emitida para este lançamento.');
        }
        if (Money::toCents($entry->value) !== Money::toCents($p['value'] ?? null)) {
            throw Errors::field('entryId', 'O valor do lançamento ('.Money::formatBRL(Js::number($entry->value)).') é diferente do valor da cobrança ('.Money::formatBRL(Js::number($p['value'] ?? null)).').');
        }
        $ref = "entry:{$entry->id}";
        $gw->linkReference($p['id'], $ref);
        $idf = self::quiet(static fn () => $gw->identificationField($p['id']));
        $pix = self::quiet(static fn () => $gw->pixQrCode($p['id']));
        $tenantId = Ctx::tenantId();
        $provider = ChargeProviderRegistry::providerOf($account);
        Db::tx(function () use ($entry, $tenantId, $provider, $p, $idf, $pix) {
            // Baixado, excluído ou com outra cobrança desde a leitura: o vínculo não vale mais.
            $linked = FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->whereNull('deletedAt')->where('settled', false)->where('value', $entry->value)->whereRaw('"chargeExternalId" IS NOT DISTINCT FROM ?', [$entry->chargeExternalId])->update([
                'chargeProvider' => $provider,
                'chargeExternalId' => $p['id'],
                'chargeStatus' => $p['status'] ?? 'PENDING',
                'chargeBillingType' => $p['billingType'] ?? null,
                'chargeUrl' => $p['invoiceUrl'] ?? null,
                'boletoUrl' => $p['bankSlipUrl'] ?? null,
                'identificationField' => $idf['identificationField'] ?? null,
                'pixPayload' => $pix['payload'] ?? null,
                'chargeLastEventAt' => null,
            ]);
            if (! $linked) {
                throw Errors::conflict('CHARGE_TARGET_CHANGED', 'O lançamento mudou enquanto a cobrança era vinculada. Atualize a página e confira.');
            }
            $this->audit->log(['action' => 'financial.charge.link', 'entity' => 'FinancialEntry', 'entityId' => $entry->id, 'after' => ['chargeExternalId' => $p['id'], 'provider' => $provider, 'status' => $p['status'] ?? null]], 'pgsql');
        });
        $linked = array_merge($p, ['externalReference' => $ref]);
        $this->mirror->upsert($account, [$linked]);
        if (($p['status'] ?? null) !== 'PENDING') {
            $this->ingestRemoteState($account, $gw->provider, $linked, ['eventId' => 'link_'.$p['id'].'_'.($p['status'] ?? '')]);
        }

        return $this->chargeView($this->target('entry', $entry->id));
    }

    /**
     * Simula pagamento/vencimento (somente contas SANDBOX ou SIMULATED) pelo mesmo pipeline de webhook.
     *
     * @return array<string, mixed>
     */
    public function simulate(string $kind, string $id, string $event): array
    {
        $t = $this->target($kind, $id);
        $src = self::sourceOf($t);
        if (! Js::truthy($src?->chargeExternalId)) {
            throw Errors::notFound('Nenhuma cobrança emitida.');
        }
        $account = $t['account'];
        if (! in_array($account->chargeEnvironment ?? '', ['SANDBOX', 'SIMULATED'], true)) {
            throw Errors::conflict('NOT_SANDBOX', 'Simulação disponível somente em contas Sandbox ou simuladas.');
        }
        $gw = $this->charges->forAccount($account);
        if (ChargeGatewayUtils::isSimulatable($gw)) {
            $payment = $gw->simulate($src->chargeExternalId, $event)['payment'];
            $this->webhooks->ingest(
                ['scope' => 'TENANT', 'provider' => "{$gw->provider}_SIMULATED", 'tenantId' => Ctx::tenantId(), 'accountId' => $account->id, 'payload' => self::simulatedPayload($event, $payment)],
                ['inline' => 'await'],
            );
        } elseif ($event === 'PAYMENT_OVERDUE') {
            if (! Js::truthy($gw->capabilities['sandboxOverdue'] ?? null)) {
                throw Errors::rule('CHARGE_UNSUPPORTED', 'A simulação de vencimento não está disponível neste provedor.');
            }
            $gw->sandboxOverdue($src->chargeExternalId);
        } else {
            $gw->sandboxConfirm($src->chargeExternalId);
            // Sem webhook por conta (Efí), aplica já o estado do provedor; a notificação posterior é idempotente.
            if (! Js::truthy($gw->capabilities['webhookAutoSetup'] ?? null)) {
                $p = $gw->getPayment($src->chargeExternalId);
                if ($p) {
                    $this->ingestRemoteState($account, $gw->provider, $p, ['eventId' => "sbx_{$p['id']}_".($p['status'] ?? '')]);
                }
            }
        }
        $this->audit->log(['action' => 'financial.charge.simulate', 'entity' => $kind === 'bill' ? 'Bill' : 'FinancialEntry', 'entityId' => $id, 'after' => ['event' => $event]]);

        return $this->chargeView($this->target($kind, $id));
    }

    /**
     * Leva ao pipeline de webhooks o estado atual de uma cobrança consultado no provedor (notificação da Efí,
     * homologação), como evento sintético no formato do Asaas. `eventId` deduplica as entregas repetidas.
     *
     * @param  mixed  $account  id e tenantId (Model, array ou objeto)
     * @param  array{eventId: string, eventAt?: ?string, source?: string}  $opts
     * @return array{duplicate: bool, id: ?string}
     */
    public function ingestRemoteState(mixed $account, string $provider, array $p, array $opts): array
    {
        $event = Js::truthy($p['deleted'] ?? null) ? 'PAYMENT_DELETED' : BillingUtil::eventForStatus($p['status'] ?? null);
        $payload = array_merge(self::simulatedPayload($event, $p), ['id' => $opts['eventId']], Js::truthy($opts['eventAt'] ?? null) ? ['dateCreated' => $opts['eventAt']] : []);

        return $this->webhooks->ingest(
            ['scope' => 'TENANT', 'provider' => ($opts['source'] ?? null) === 'RECONCILE' ? "{$provider}_RECONCILE" : $provider, 'tenantId' => data_get($account, 'tenantId'), 'accountId' => data_get($account, 'id'), 'payload' => $payload],
            ['inline' => 'await'],
        );
    }

    // ------------------------------------------------------------------ webhook do escritório (A.11.5)

    /** @return string PROCESSED | IGNORED | IGNORED_STALE */
    public function handleEvent(WebhookEvent $evt): string
    {
        $tenantId = $evt->tenantId;

        return Ctx::runAsTenant($tenantId, function () use ($evt, $tenantId) {
            $afterCommit = [];
            $result = Db::tx(function () use ($evt, $tenantId, &$afterCommit) {
                return $this->applyEvent($evt, $tenantId, $afterCommit);
            });
            foreach ($afterCommit as $notify) {
                $notify();
            }

            return $result;
        });
    }

    /** @param list<callable> $afterCommit */
    private function applyEvent(WebhookEvent $evt, string $tenantId, array &$afterCommit): string
    {
        $payload = (array) $evt->payload;
        $p = $payload['payment'] ?? null;
        if (! is_array($p) || ! Js::truthy($p['id'] ?? null)) {
            return 'IGNORED';
        }
        $paymentId = $p['id'];
        $event = self::eventOf($evt->eventType, $p['status'] ?? null);
        $paidEvent = in_array($event, ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'], true);
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["asaas:tenant:$tenantId:payment:$paymentId"]);
        $ref = (string) ($p['externalReference'] ?? '');
        $entryId = str_starts_with($ref, 'entry:') ? substr($ref, 6) : null;
        $billId = str_starts_with($ref, 'bill:') ? substr($ref, 5) : null;
        $bill = $billId !== null ? Bill::query()->where('id', $billId)->first() : Bill::query()->where('chargeExternalId', $paymentId)->first();
        $entry = $entryId !== null
            ? FinancialEntry::query()->where('id', $entryId)->first()
            : (Js::truthy($bill?->entryId) ? FinancialEntry::query()->where('id', $bill->entryId)->first() : FinancialEntry::query()->where('chargeExternalId', $paymentId)->first());
        if (! $bill && Js::truthy($entry?->billId)) {
            $bill = Bill::query()->where('id', $entry->billId)->first();
        }
        if (! $entry && ! $bill) {
            // Cobrança avulsa do Orvya: não há registro a baixar, só o aviso. O registro de origem que não existe mais é outro caso.
            if (str_starts_with($ref, 'charge:')) {
                if ($event === 'PAYMENT_DELETED') {
                    $afterCommit[] = static fn () => app(ChargeSlipArchive::class)->cancel([$paymentId]);
                } elseif ($event === 'PAYMENT_RESTORED') {
                    $afterCommit[] = static fn () => app(ChargeSlipArchive::class)->restore((string) $evt->accountId, $p);
                }

                return $this->noticeLoose($event, $tenantId, $evt->accountId, $p, $afterCommit) ? 'PROCESSED' : 'IGNORED';
            }
            if ($paidEvent && preg_match('/^(entry|bill):/', $ref)) {
                $this->noticePaid($tenantId, $evt->accountId, $p, null, null, $afterCommit);
            }

            return 'IGNORED';
        }
        if ($entry) {
            Db::app()->select('SELECT id FROM "FinancialEntry" WHERE id = ? AND "tenantId" = ? FOR UPDATE', [$entry->id, $tenantId]);
            $entry = FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->first();
        }
        if ($bill) {
            Db::app()->select('SELECT id FROM "Bill" WHERE id = ? AND "tenantId" = ? FOR UPDATE', [$bill->id, $tenantId]);
            $bill = Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->first();
        }
        if (! $entry && ! $bill) {
            return 'IGNORED';
        }
        // externalReference ajuda a localizar; a identidade do pagamento e a conta autenticada são obrigatórias.
        $foreign = ($entry && ($entry->chargeExternalId !== $paymentId || (Js::truthy($evt->accountId) && $entry->accountId !== $evt->accountId))) || ($bill && $bill->chargeExternalId !== $paymentId);
        if ($foreign || $entry?->deletedAt || $bill?->status === 'CANCELED') {
            // Sem baixa, porque o registro não é mais desta cobrança; mas o dinheiro entrou, e alguém precisa saber.
            if ($paidEvent) {
                $this->noticePaid($tenantId, $evt->accountId, $p, $bill, $entry, $afterCommit);
            }

            return 'IGNORED';
        }
        if (Js::truthy($evt->accountId)) {
            FinancialAccount::query()->where('id', $evt->accountId)->update(['chargeLastEventAt' => Carbon::now()]);
        }
        $current = $bill?->chargeStatus ?? $entry?->chargeStatus;
        // Um pagamento integralmente estornado não volta a outro estado por reentrega,
        // inclusive eventos com o mesmo timestamp ou dados legados sem marca de evento.
        if ($current === 'REFUNDED' && $event !== 'PAYMENT_REFUNDED') {
            return 'IGNORED_STALE';
        }
        $paidDate = substr((string) ($p['clientPaymentDate'] ?? $p['paymentDate'] ?? $p['confirmedDate'] ?? self::todaySP()), 0, 10);
        // Guarda de ordem (doc 06 §A.6.4): retentativas do Asaas e da fila entregam eventos atrasados. Um evento
        // anterior ao último que mudou o estado não o desfaz (ex.: recebimento depois do estorno). Só eventos de
        // estado aplicados avançam a marca: visualizações e PAYMENT_UPDATED não tornam obsoleto um pagamento atrasado.
        $evtAt = $evt->eventCreatedAt ?? $evt->receivedAt;
        $evtMs = $evtAt->getTimestampMs();
        $marks = array_values(array_filter([$entry?->chargeLastEventAt?->getTimestampMs(), $bill?->chargeLastEventAt?->getTimestampMs()], static fn ($m) => $m !== null));
        $lastAt = $marks !== [] ? max($marks) : null;
        if ((in_array($event, self::STATE_EVENTS, true) || $event === 'PAYMENT_UPDATED') && $lastAt !== null && $evtMs < $lastAt) {
            return 'IGNORED_STALE';
        }
        $mark = $lastAt === null || $evtMs > $lastAt ? ['chargeLastEventAt' => $evtAt->copy()->utc()->format(self::STAMP)] : [];
        // Chave ausente no payload não altera a coluna, como `undefined` no Prisma.
        $statusField = array_key_exists('status', $p) ? ['chargeStatus' => $p['status']] : [];

        if ($event === 'PAYMENT_CREATED' || $event === 'PAYMENT_UPDATED') {
            // Na contestada, a atualização só vale quando diz que o pagamento foi mantido.
            $open = Js::truthy($current) && ! self::isPaid($current) && (! self::isContested($current) || self::isPaid($p['status'] ?? null));
            if ($event === 'PAYMENT_UPDATED' && $open && ! Js::truthy($p['deleted'] ?? null)) {
                $this->applyUpdate($p, $statusField, $current, $bill, $entry, $tenantId, $evt->accountId, $afterCommit);
            }

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_RESTORED') {
            if (self::isDead($current)) {
                $status = Js::truthy($p['status'] ?? null) && ! self::isDead($p['status']) ? $p['status'] : 'PENDING';
                if ($entry) {
                    FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update(['chargeStatus' => $status] + $mark);
                }
                if ($bill) {
                    Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update(['chargeStatus' => $status] + ($status === 'OVERDUE' && $bill->status === 'OPEN' ? ['status' => 'OVERDUE'] : []) + $mark);
                }
                // O boleto guardado ficou com a marca de cancelado: o atual entra de novo.
                $afterCommit[] = static function () use ($evt, $p, $bill, $entry) {
                    $account = FinancialAccount::query()->where('id', $entry->accountId ?? $evt->accountId)->first();
                    if ($account) {
                        app(ChargeSlipArchive::class)->schedule($account, $p, $bill->clientId ?? $entry->counterpartId, $entry?->matterId, self::slipLabel($bill, $entry), 'charge-slip-'.Str::uuid());
                    }
                };
            }

            return 'PROCESSED';
        }

        if (in_array($event, ['PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL'], true)) {
            $status = ['chargeStatus' => substr($event, strlen('PAYMENT_'))] + $mark;
            if ($entry) {
                FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update($status);
            }
            if ($bill) {
                Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update($status);
            }
            $this->noticeFinance($tenantId, [
                'title' => 'Pagamento contestado: '.$this->payerName($evt->accountId, $p, $bill, $entry).self::amount($p['value'] ?? null),
                'body' => 'O cliente contestou o pagamento no cartão. A baixa continua até a decisão; se a contestação for aceita, o valor é estornado e o registro volta a ficar em aberto. Confira o prazo de resposta no painel do provedor de cobrança.',
                'link' => self::recordLink($bill, $entry), 'prefKey' => 'financial', 'dedupeKey' => "charge-contested:$paymentId",
            ], $afterCommit);

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_PARTIALLY_REFUNDED') {
            $refunded = self::refundedCents($p);
            $this->audit->log(['action' => 'financial.charge.partialRefund', 'entity' => $bill ? 'Bill' : 'FinancialEntry', 'entityId' => $bill->id ?? $entry->id, 'after' => ['chargeExternalId' => $paymentId, 'refundedValue' => Money::fromCents($refunded)]], 'pgsql');
            $this->noticeFinance($tenantId, [
                'title' => 'Estorno parcial: '.$this->payerName($evt->accountId, $p, $bill, $entry).self::amount($refunded > 0 ? $refunded / 100 : null),
                'body' => 'Parte do pagamento foi devolvida ao cliente pelo provedor de cobrança. O registro continua recebido pelo valor cheio: se for o caso, lance a devolução como saída.',
                'link' => self::recordLink($bill, $entry), 'prefKey' => 'financial', 'dedupeKey' => "charge-refund:$paymentId:$refunded",
            ], $afterCommit);

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_RECEIVED' || $event === 'PAYMENT_CONFIRMED') {
            $contested = self::isContested($current);
            if ((self::isPaid($current) || $contested) && ($entry ? $entry->settled : true) && (! $bill || $bill->status === 'PAID')) {
                // REV-007 (defeito herdado do original): já baixado, um status de precedência maior (CONFIRMED → RECEIVED,
                // no cartão ou na Efí) só atualiza `chargeStatus`, sem repetir baixa, tarifa nem alerta. Sem isso o status
                // ficava CONFIRMED para sempre e a conciliação diária o "corrigia" em toda execução, sem convergir.
                $target = $p['status'] ?? null;
                if (is_string($target) && ($contested || (BillingUtil::PRECEDENCE[$target] ?? -1) > (BillingUtil::PRECEDENCE[$current] ?? -1))) {
                    if ($entry) {
                        FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update(['chargeStatus' => $target] + $mark);
                    }
                    if ($bill) {
                        Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update(['chargeStatus' => $target] + $mark);
                    }
                }

                return 'PROCESSED';
            }
            $value = Js::number(self::paidValue($p) ?? 0);
            $net = array_key_exists('netValue', $p) && $p['netValue'] !== null ? Js::number($p['netValue']) : $value;
            if ($entry) {
                FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update(['settled' => true, 'settledAt' => self::dateOf($paidDate), 'chargePaidValue' => number_format((float) $value, 2, '.', ''), 'chargeNetValue' => number_format((float) $net, 2, '.', '')] + $statusField + $mark);
            }
            if ($bill) {
                Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update(['status' => 'PAID', 'paidAt' => self::dateOf($paidDate)] + $statusField + $mark);
                BillingService::receiveHonoraries($tenantId, $bill->id, $bill->taxes);
                Expense::query()->where('tenantId', $tenantId)->where('billId', $bill->id)->update(['status' => 'REIMBURSED']);
            }
            $account = $entry ? FinancialAccount::query()->where('id', $entry->accountId)->where('tenantId', $tenantId)->first() : null;
            $settings = $account ? self::settingsOf($account) : self::DEFAULT_SETTINGS;
            $fee = Money::round(($value - $net) * 100) / 100;
            if ($entry && Js::truthy($settings['registerFees'] ?? null) && $fee > 0) {
                // Uma tarifa por pagamento, mesmo que a pessoa a edite ou exclua: o id sai da cobrança. As gravadas antes traziam
                // um código no número do documento.
                $feeId = self::feeId($tenantId, (string) $paymentId);
                $already = FinancialEntry::query()->where('tenantId', $tenantId)->where(static fn ($q) => $q->where('id', $feeId)->orWhere('documentNumber', self::OLD_FEE_CODE.$paymentId))->exists();
                if (! $already) {
                    $label = Schemas::CHARGE_PROVIDER_LABEL[ChargeProviderRegistry::providerOf($account)] ?? 'do provedor';
                    FinancialEntry::query()->create([
                        'id' => $feeId,
                        'tenantId' => $tenantId,
                        'direction' => 'OUT',
                        'kind' => 'STANDALONE',
                        'settled' => true,
                        'settledAt' => self::dateOf($paidDate),
                        'dueDate' => self::dateOf($paidDate),
                        'description' => mb_substr("Tarifa $label — {$entry->description}", 0, 200),
                        'value' => number_format($fee, 2, '.', ''),
                        'categoryId' => self::feeCategory($tenantId),
                        'accountId' => $entry->accountId,
                        'createdById' => $entry->createdById,
                    ]);
                }
            }
            $this->noticeFinance($tenantId, [
                'title' => 'Boleto pago: '.$this->payerName($evt->accountId, $p, $bill, $entry).self::amount($value),
                'link' => self::recordLink($bill, $entry), 'prefKey' => 'billPaid',
            ], $afterCommit);

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_OVERDUE') {
            if (self::isPaid($current) || self::isContested($current)) {
                return 'IGNORED_STALE';
            }
            if ($entry) {
                FinancialEntry::query()->where('id', $entry->id)->update(['chargeStatus' => 'OVERDUE'] + $mark);
            }
            if ($bill) {
                Bill::query()->where('id', $bill->id)->update(['chargeStatus' => 'OVERDUE'] + ($bill->status === 'OPEN' ? ['status' => 'OVERDUE'] : []) + $mark);
            }

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_DELETED') {
            if (self::isPaid($current) || self::isContested($current)) {
                return 'IGNORED_STALE';
            }
            if ($entry) {
                FinancialEntry::query()->where('id', $entry->id)->update(['chargeStatus' => 'CANCELED'] + $mark);
            }
            if ($bill) {
                Bill::query()->where('id', $bill->id)->update(['chargeStatus' => 'CANCELED'] + $mark);
            }
            $afterCommit[] = static fn () => app(ChargeSlipArchive::class)->cancel([$paymentId]);

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_REFUNDED' || $event === 'PAYMENT_RECEIVED_IN_CASH_UNDONE') {
            $reopenStatus = static fn (Carbon $d) => strcmp(self::isoOf($d), self::todaySP()) < 0 ? 'OVERDUE' : 'OPEN';
            $refundStatus = $event === 'PAYMENT_REFUNDED' ? ['chargeStatus' => 'REFUNDED'] : $statusField;
            if ($entry) {
                FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update(['settled' => false, 'settledAt' => null] + $refundStatus + $mark);
            }
            if ($bill) {
                Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update(['status' => $reopenStatus($bill->dueDate), 'paidAt' => null] + $refundStatus + $mark);
                Honorary::query()->where('tenantId', $tenantId)->where('billId', $bill->id)->update(['status' => 'BILLED', 'receivedValue' => null]);
                Expense::query()->where('tenantId', $tenantId)->where('billId', $bill->id)->update(['status' => 'BILLED']);
            }
            if ($event === 'PAYMENT_REFUNDED') {
                $this->noticeFinance($tenantId, [
                    'title' => 'Pagamento estornado: '.$this->payerName($evt->accountId, $p, $bill, $entry).self::amount($p['value'] ?? null),
                    'body' => 'O pagamento foi devolvido ao cliente pelo provedor de cobrança. '.($bill ? 'A fatura' : 'O lançamento').' voltou a ficar em aberto.',
                    'link' => self::recordLink($bill, $entry), 'prefKey' => 'financial', 'dedupeKey' => "charge-refund:total:$paymentId",
                ], $afterCommit);
            }

            return 'PROCESSED';
        }

        if ($event === 'PAYMENT_BANK_SLIP_VIEWED' || $event === 'PAYMENT_CHECKOUT_VIEWED') {
            // Cobrança já paga ou cancelada: a visualização não interessa mais a ninguém.
            if ((Js::truthy($current) && (self::isPaid($current) || self::isContested($current) || $current === 'CANCELED')) || $bill?->status === 'PAID') {
                return 'IGNORED_STALE';
            }
            $this->noticeViewed($tenantId, (string) $paymentId, $p['value'] ?? null, $bill, $entry, $afterCommit);

            return 'PROCESSED';
        }

        return 'IGNORED';
    }

    /**
     * Evento a aplicar: a recuperada por negativação é um recebimento, a negativação pedida só muda a situação, e a
     * contestação que chega como atualização (evento perdido, conciliação) é tratada como contestação.
     */
    private static function eventOf(string $event, mixed $status): string
    {
        if ($event === 'PAYMENT_DUNNING_RECEIVED' || ($event === 'PAYMENT_UPDATED' && $status === 'DUNNING_RECEIVED')) {
            return 'PAYMENT_RECEIVED';
        }
        if ($event === 'PAYMENT_DUNNING_REQUESTED') {
            return 'PAYMENT_UPDATED';
        }

        return $event === 'PAYMENT_UPDATED' && self::isContested(is_string($status) ? $status : null) ? "PAYMENT_$status" : $event;
    }

    /**
     * Cobrança em aberto alterada no provedor: situação e links vão para o lançamento e para a fatura. O vencimento só
     * acompanha quando foi prorrogado lá (difere do original, ou a vencida voltou a aguardar pagamento): o boleto de um
     * registro já vencido nasce com a data de hoje, e o vencimento do registro continua o combinado. O valor não muda aqui;
     * quando difere, o financeiro é avisado.
     *
     * @param  array<string, mixed>  $p
     * @param  array<string, mixed>  $statusField
     * @param  list<callable>  $afterCommit
     */
    private function applyUpdate(array $p, array $statusField, string $current, ?Bill $bill, ?FinancialEntry $entry, string $tenantId, ?string $accountId, array &$afterCommit): void
    {
        $due = preg_match('/^\d{4}-\d{2}-\d{2}/', (string) ($p['dueDate'] ?? ''), $m) ? $m[0] : null;
        $status = $p['status'] ?? null;
        $extended = $due !== null && ((Js::truthy($p['originalDueDate'] ?? null) && substr((string) $p['originalDueDate'], 0, 10) !== $due) || ($current === 'OVERDUE' && $status === 'PENDING'));
        $links = static fn (FinancialEntry|Bill $row) => ['chargeUrl' => $p['invoiceUrl'] ?? $row->chargeUrl, 'boletoUrl' => $p['bankSlipUrl'] ?? $row->boletoUrl];
        if ($entry) {
            // Na série mensal, a data do lançamento é a âncora dos meses seguintes: fica.
            $move = $extended && ! $entry->recurringMonthly ? ['dueDate' => self::dateOf($due)] : [];
            FinancialEntry::query()->where('id', $entry->id)->where('tenantId', $tenantId)->update($statusField + $links($entry) + $move);
        }
        if ($bill) {
            $reopened = $status === 'PENDING' && $bill->status === 'OVERDUE' && strcmp($due ?? '', self::todaySP()) >= 0 ? ['status' => 'OPEN'] : [];
            Bill::query()->where('id', $bill->id)->where('tenantId', $tenantId)->update($statusField + $links($bill) + ($extended ? ['dueDate' => self::dateOf($due)] : []) + $reopened);
        }
        $local = $bill ? $bill->netValue : $entry->value;
        $repriced = isset($p['value']) && Money::toCents($p['value']) !== Money::toCents($local);
        if ($repriced || ($extended && $due !== self::isoOf(($entry ?? $bill)->dueDate))) {
            $afterCommit[] = fn () => $this->refreshSlip($tenantId, $accountId ?? $entry?->accountId, $p);
        }
        if ($repriced) {
            $this->noticeFinance($tenantId, [
                'title' => 'Valor da cobrança alterado no provedor: '.$this->payerName(null, $p, $bill, $entry).self::amount($p['value']),
                'body' => ($bill ? 'A fatura' : 'O lançamento').' continua com '.Money::formatBRL(Js::number($local)).'. O cliente vai pagar o valor da cobrança.',
                'link' => self::recordLink($bill, $entry), 'prefKey' => 'financial', 'dedupeKey' => "charge-value:{$p['id']}:".Money::toCents($p['value']),
            ], $afterCommit);
        }
    }

    /**
     * Aviso de pagamento que não dá baixa no registro (`unsettledReason`). Confirmação e recebimento são dois eventos do mesmo
     * pagamento: um aviso só (`dedupeKey`).
     *
     * @param  array<string, mixed>  $p
     * @param  list<callable>  $afterCommit
     */
    private function noticePaid(string $tenantId, ?string $accountId, array $p, ?Bill $bill, ?FinancialEntry $entry, array &$afterCommit): void
    {
        $reason = self::unsettledReason($p, $accountId, $bill, $entry);
        if ($reason === null) {
            return;
        }
        $name = $this->payerName($accountId, $p, $bill, $entry);
        $this->noticeFinance($tenantId, [
            'title' => "Boleto pago sem baixa: $name".self::amount(self::paidValue($p)),
            'body' => $reason,
            'link' => $bill || ($entry && ! $entry->deletedAt) ? self::recordLink($bill, $entry) : self::chargesLink($name),
            'prefKey' => 'billPaid',
            'dedupeKey' => "charge-paid:{$p['id']}",
        ], $afterCommit);
    }

    /** Por que o pagamento não deu baixa e o que fazer; nulo quando a baixa deste mesmo pagamento já está no registro. @param array<string, mixed> $p */
    private static function unsettledReason(array $p, ?string $accountId, ?Bill $bill, ?FinancialEntry $entry): ?string
    {
        $record = $bill ?? $entry;
        $same = $record?->chargeExternalId === $p['id'];
        if (! $record || $entry?->deletedAt || $bill?->status === 'CANCELED' || (! $same && Js::truthy($record->chargeExternalId))) {
            return 'O registro deste boleto foi cancelado, excluído ou tem outra cobrança, por isso não houve baixa. Confira se o cliente foi cobrado de novo antes de lançar o recebimento.';
        }
        if ($bill ? $bill->status === 'PAID' : $entry->settled) {
            return $same && (self::isPaid($record->chargeStatus) || self::isContested($record->chargeStatus)) ? null
                : ($bill ? 'A fatura já estava paga' : 'O lançamento já estava recebido').', por isso não houve outra baixa. Confira se o cliente pagou duas vezes.';
        }
        if ($entry && Js::truthy($accountId) && $entry->accountId !== $accountId) {
            // A conferência das cobranças consulta cada conta credenciada e dá a baixa pela conta do registro, se o vencimento
            // ainda estiver no período dela.
            $due = substr((string) ($p['dueDate'] ?? self::isoOf($record->dueDate)), 0, 10);
            $inReach = strcmp($due, BillingUtil::addDaysIso(self::todaySP(), -ReconcileService::CHARGE_DAYS + 1)) >= 0;

            return $same && $entry->account?->chargeEnabled && $inReach
                ? 'O pagamento chegou por outra conta financeira, credenciada na mesma conta do provedor. A baixa sai na conferência automática da madrugada. Para as próximas saírem na hora, remova o credenciamento repetido.'
                : 'O pagamento chegou por uma conta financeira diferente da conta deste registro, por isso não houve baixa. Confira o recebimento no provedor de cobrança e dê a baixa no Financeiro.';
        }

        return 'A emissão deste boleto não chegou a ser gravada no Orvya, por isso não houve baixa. Emita o boleto de novo '.($bill ? 'na fatura' : 'no lançamento').': o pagamento é reconhecido e a baixa é dada, sem gerar outra cobrança.';
    }

    /**
     * Cobrança avulsa: sem registro no Financeiro que mude de situação, o aviso é o único sinal do pagamento, da contestação
     * e do estorno. Falso quando o evento não pede aviso.
     *
     * @param  array<string, mixed>  $p
     * @param  list<callable>  $afterCommit
     */
    private function noticeLoose(string $event, string $tenantId, ?string $accountId, array $p, array &$afterCommit): bool
    {
        $cents = self::refundedCents($p);
        $ifEntered = 'Se este recebimento foi lançado no Financeiro, registre a devolução como saída.';
        [$title, $value, $body, $key] = match ($event) {
            'PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED' => ['Boleto pago', self::paidValue($p), null, 'charge-paid'],
            'PAYMENT_CHARGEBACK_REQUESTED', 'PAYMENT_CHARGEBACK_DISPUTE', 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL' => ['Pagamento contestado', $p['value'] ?? null, 'O cliente contestou o pagamento no cartão. Se a contestação for aceita, o valor é estornado. Confira o prazo de resposta no painel do provedor de cobrança.', 'charge-contested'],
            'PAYMENT_PARTIALLY_REFUNDED' => ['Estorno parcial', $cents > 0 ? $cents / 100 : null, "Parte do pagamento foi devolvida ao cliente pelo provedor de cobrança. $ifEntered", "charge-refund:$cents"],
            'PAYMENT_REFUNDED' => ['Pagamento estornado', $p['value'] ?? null, "O pagamento foi devolvido ao cliente pelo provedor de cobrança. $ifEntered", 'charge-refund:total'],
            default => [null, null, null, null],
        };
        if ($title === null) {
            return false;
        }
        $name = $this->payerName($accountId, $p, null, null);
        $this->noticeFinance($tenantId, [
            'title' => "$title: $name".self::amount($value), 'body' => $body, 'link' => self::chargesLink($name),
            'prefKey' => $key === 'charge-paid' ? 'billPaid' : 'financial', 'dedupeKey' => "$key:{$p['id']}",
        ], $afterCommit);

        return true;
    }

    /**
     * Aviso a quem cuida do financeiro.
     *
     * @param  array<string, mixed>  $alert
     * @param  list<callable>  $afterCommit
     */
    private function noticeFinance(string $tenantId, array $alert, array &$afterCommit): void
    {
        $fin = Membership::query()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('canAccessFinancial', true)->where('isCustomerPortal', false)->pluck('userId')->all();
        $this->alerts->notifyInTransaction($fin, $alert + ['tenantId' => $tenantId, 'category' => 'FINANCIAL'], 'pgsql', $afterCommit);
    }

    /** Cliente do registro; na avulsa, o contato do cliente do provedor ou o pagador que veio na cobrança. */
    private function payerName(?string $accountId, array $p, ?Bill $bill, ?FinancialEntry $entry): string
    {
        $contactId = $bill?->clientId ?? $entry?->counterpartId;
        if (! Js::truthy($contactId) && $accountId !== null && Js::truthy($p['customer'] ?? null)) {
            $contactId = ProviderCustomerLink::query()->where('accountId', $accountId)->where('externalCustomerId', (string) $p['customer'])->orderBy('createdAt')->value('contactId');
        }
        $name = Js::truthy($contactId) ? Contact::query()->where('id', $contactId)->value('name') : null;

        return (string) ($name ?? $p['payer']['name'] ?? 'cliente');
    }

    /** O que o cliente pagou, com juros, multa ou desconto. O Asaas troca o próprio `value`; a Efí o mantém e informa o pago à parte. */
    private static function paidValue(array $p): mixed
    {
        return $p['paidValue'] ?? $p['value'] ?? null;
    }

    /** " — R$ 10,00" no fim do título, quando há valor. */
    private static function amount(mixed $value): string
    {
        return $value === null ? '' : ' — '.Money::formatBRL(Js::number($value));
    }

    /** Id do lançamento da tarifa de uma cobrança (os demais são cuid, que começam por "c"). */
    public static function feeId(string $tenantId, string $paymentId): string
    {
        return 'fee'.substr(hash('sha256', "$tenantId:$paymentId"), 0, 29);
    }

    /**
     * Categoria das tarifas: "Tarifas Bancárias" ou, se foi renomeada ou desativada, a da última tarifa lançada. Sem
     * nenhuma das duas ela é criada, em vez de a tarifa cair em uma categoria qualquer.
     */
    private static function feeCategory(string $tenantId): string
    {
        $open = static fn () => FinancialCategory::query()->where('tenantId', $tenantId)->where('allowsEntries', true)->where('status', 'ACTIVE');
        // A tarifa antiga não tem id próprio e pode já ter perdido o código (orvya:tarifas-sem-codigo): vale também a descrição dela.
        $last = FinancialEntry::query()->where('tenantId', $tenantId)->where('direction', 'OUT')->where(static function ($q) {
            $q->where('id', 'like', 'fee%')->orWhere('documentNumber', 'like', self::OLD_FEE_CODE.'%');
            foreach (Schemas::CHARGE_PROVIDER_LABEL as $label) {
                $q->orWhere('description', 'like', "Tarifa $label — %");
            }
        })->orderByDesc('createdAt')->value('categoryId');

        return $open()->where('name', 'Tarifas Bancárias')->value('id')
            ?? ($last ? $open()->where('id', $last)->value('id') : null)
            ?? FinancialCategory::query()->create(['tenantId' => $tenantId, 'name' => 'Tarifas Bancárias', 'color' => '#6563CF'])->id;
    }

    /** Nome do boleto nos documentos do cliente. */
    private static function slipLabel(?Bill $bill, ?FinancialEntry $entry): string
    {
        return $bill ? "Fatura nº {$bill->number}" : (string) $entry?->description;
    }

    /** Onde o aviso abre: a fatura ou o lançamento, no mês do vencimento dele. */
    private static function recordLink(?Bill $bill, ?FinancialEntry $entry): string
    {
        if ($bill) {
            return "/app/financial/bills?bill={$bill->id}";
        }

        return $entry ? '/app/financial/entries?month='.$entry->dueDate->format('Y-m').'&q='.rawurlencode(mb_substr($entry->description, 0, 80)) : '/app/charges';
    }

    /** A aba Cobranças, já na busca pelo cliente. */
    private static function chargesLink(string $name): string
    {
        return '/app/charges?q='.rawurlencode($name === 'cliente' ? '' : $name);
    }

    /** Total devolvido ao cliente, em centavos: `refunds` (os concluídos) ou o acumulado que vier pronto. */
    private static function refundedCents(array $p): int
    {
        $total = 0;
        foreach (is_array($p['refunds'] ?? null) ? $p['refunds'] : [] as $refund) {
            $total += is_array($refund) && ($refund['status'] ?? 'DONE') === 'DONE' ? Money::toCents($refund['value'] ?? 0) : 0;
        }

        return $total > 0 ? $total : Money::toCents($p['refundedValue'] ?? 0);
    }

    /**
     * "Cliente visualizou o boleto": um aviso por cobrança para quem a emitiu (o autor do lançamento), se ainda tem
     * acesso ao financeiro; sem ele (fatura sem lançamento, autor sem acesso), para quem cuida do financeiro. A primeira
     * visualização avisa; as seguintes e a reentrega do webhook não repetem (`dedupeKey`).
     *
     * @param  list<callable>  $afterCommit
     */
    private function noticeViewed(string $tenantId, string $paymentId, mixed $value, ?Bill $bill, ?FinancialEntry $entry, array &$afterCommit): void
    {
        $finance = Membership::query()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('canAccessFinancial', true)->where('isCustomerPortal', false)->pluck('userId')->all();
        $owner = $entry?->createdById;
        $recipients = Js::truthy($owner) && in_array($owner, $finance, true) ? [$owner] : $finance;
        if ($recipients === []) {
            return;
        }
        $contactId = $bill?->clientId ?? $entry?->counterpartId;
        $contact = Js::truthy($contactId) ? Contact::query()->where('id', $contactId)->first(['id', 'name']) : null;
        $value ??= $entry?->value ?? $bill?->grossValue;
        $due = $bill?->dueDate ?? $entry?->dueDate;
        $this->alerts->notifyInTransaction($recipients, [
            'tenantId' => $tenantId,
            'category' => 'FINANCIAL',
            'title' => 'Cliente visualizou a cobrança: '.($contact?->name ?? 'cliente').($value !== null ? ' — '.Money::formatBRL(Js::number($value)) : ''),
            'body' => $due ? 'Vencimento em '.$due->format('d/m/Y').'.' : null,
            'link' => self::recordLink($bill, $entry),
            'prefKey' => 'clientViewed',
            'dedupeKey' => "charge-viewed:$paymentId",
        ], 'pgsql', $afterCommit);
    }

    /**
     * Monta um payload no formato do webhook do Asaas a partir de uma cobrança (simulador/conciliação/outros provedores).
     *
     * @return array{id: string, event: string, dateCreated: string, payment: array<string, mixed>}
     */
    public static function simulatedPayload(string $event, array $payment, string $idPrefix = 'evt_sim'): array
    {
        $now = substr(str_replace('T', ' ', Js::isoFromMs(Js::now() - 3 * 3600000)), 0, 19);

        return ['id' => $idPrefix.'_'.bin2hex(random_bytes(8)), 'event' => $event, 'dateCreated' => $now, 'payment' => array_merge(['object' => 'payment'], $payment)];
    }
}
