<?php

namespace App\Modules\Efi;

use App\Core\Errors\AppError;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Core\Support\Network;
use App\Models\FinancialAccount;
use App\Models\Tenant;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * Recepção das notificações da Efí (sem sessão/CSRF). A URL de cada cobrança leva um token da conta, conferido
 * em tempo constante contra o hash salvo; o corpo (form ou JSON) traz apenas o token da notificação.
 */
#[PublicRoute]
#[SkipCsrf]
class EfiWebhooksController extends Controller
{
    public function __construct(
        private SettingsService $settings,
        private EfiNotificationsService $notifications,
    ) {}

    /** `WebhooksService.tokenMatches` do original: sha256 do token comparado em tempo constante com o hash salvo. */
    private static function tokenMatches(string $token, ?string $storedHash): bool
    {
        return $token !== '' && $storedHash !== null && $storedHash !== '' && Crypto::safeEqual(Crypto::sha256($token), $storedHash);
    }

    #[HttpCode(200)]
    public function tenant(Request $request, string $tenantId, string $token)
    {
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['id', 'deletedAt', 'purgedAt']);
        if (! $tenant || $tenant->purgedAt || $tenant->deletedAt) {
            Log::warning("[EfiWebhooks] Notificação Efí para escritório inexistente/excluído $tenantId");

            return ['received' => true, 'ignored' => true];
        }
        $accounts = FinancialAccount::admin()->where('tenantId', $tenantId)->where('chargeProvider', 'EFI')->whereNotNull('chargeWebhookTokenHash')->get(['id', 'chargeWebhookTokenHash']);
        $account = $accounts->first(static fn ($a) => self::tokenMatches($token, $a->chargeWebhookTokenHash));
        if (! $account) {
            Log::warning("[EfiWebhooks] Notificação Efí do escritório $tenantId com token inválido (ip {$request->ip()})");
            throw new AppError(401, 'WEBHOOK_UNAUTHORIZED', 'Token do webhook inválido.');
        }
        if (! Network::ipAllowed($request->ip(), $this->settings->webhookAllowlist('efi'))) {
            throw new AppError(403, 'WEBHOOK_IP_FORBIDDEN', 'Origem não autorizada.');
        }
        $body = Controller::rawBody($request);
        $notification = is_array($body) ? ($body['notification'] ?? null) : null;
        if (! $this->notifications->validToken($notification)) {
            throw new AppError(400, 'INVALID_PAYLOAD', 'Notificação inválida.');
        }
        $this->notifications->receive($tenantId, $account->id, $notification);

        return ['received' => true];
    }
}
