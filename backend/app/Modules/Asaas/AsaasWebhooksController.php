<?php

namespace App\Modules\Asaas;

use App\Core\Errors\AppError;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\SettingsService;
use App\Core\Support\Network;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/** Recepção de webhooks do Asaas (doc 06 §A.6.2): sem sessão/CSRF; responde sempre 200 após persistir. */
#[PublicRoute]
#[SkipCsrf]
class AsaasWebhooksController extends Controller
{
    public function __construct(private AsaasService $asaas, private WebhooksService $webhooks, private SettingsService $settings) {}

    private static function unauthorized(): AppError
    {
        return new AppError(401, 'WEBHOOK_UNAUTHORIZED', 'Token do webhook inválido.');
    }

    private function checkIp(Request $request): void
    {
        if (! Network::ipAllowed($request->ip(), $this->settings->webhookAllowlist('asaas'))) {
            throw new AppError(403, 'WEBHOOK_IP_FORBIDDEN', 'Origem não autorizada.');
        }
    }

    #[HttpCode(200)]
    public function platformDefault(Request $request)
    {
        return $this->platform($request);
    }

    #[HttpCode(200)]
    public function platform(Request $request)
    {
        $hash = $this->asaas->platformWebhookTokenHash();
        if (! $this->webhooks->tokenMatches($request->header('asaas-access-token'), $hash)) {
            Log::warning('[AsaasWebhooks] Webhook da plataforma com token inválido (ip '.$request->ip().')');
            throw self::unauthorized();
        }
        $this->checkIp($request);
        $this->webhooks->ingest(['scope' => 'PLATFORM', 'payload' => Controller::rawBody($request)]);

        return ['received' => true];
    }

    #[HttpCode(200)]
    public function tenant(Request $request, string $tenantId)
    {
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['id', 'deletedAt', 'purgedAt']);
        if (! $tenant || $tenant->purgedAt || $tenant->deletedAt) {
            Log::warning("[AsaasWebhooks] Webhook para escritório inexistente/excluído $tenantId");

            return ['received' => true, 'ignored' => true];
        }
        $token = $request->header('asaas-access-token');
        $accounts = FinancialAccount::admin()->where('tenantId', $tenantId)->whereNotNull('chargeWebhookTokenHash')
            ->where(static fn ($q) => $q->where('chargeProvider', 'ASAAS')->orWhereNull('chargeProvider'))
            ->get(['id', 'chargeWebhookTokenHash']);
        $account = $accounts->first(fn ($a) => $this->webhooks->tokenMatches($token, $a->chargeWebhookTokenHash));
        if (! $account) {
            Log::warning("[AsaasWebhooks] Webhook do escritório $tenantId com token inválido (ip ".$request->ip().')');
            throw self::unauthorized();
        }
        $this->checkIp($request);
        $this->webhooks->ingest(['scope' => 'TENANT', 'tenantId' => $tenantId, 'accountId' => $account->id, 'payload' => Controller::rawBody($request)]);

        return ['received' => true];
    }
}
