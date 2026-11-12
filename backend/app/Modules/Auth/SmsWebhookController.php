<?php

namespace App\Modules\Auth;

use App\Core\Errors\AppError;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Services\SmsMaisService;
use App\Models\SmsMessage;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Status de entrega do SMS+ (`<APP_URL>/api/v1/webhooks/smsmais`): lista JSON com `externalid` (o id de
 * "SmsMessage") e `delivery`. Só aceita o token do webhook configurado no painel, em `Authorization: Bearer`.
 * O texto da mensagem que o SMS+ reenvia (`msg`, com o código) é descartado.
 */
#[PublicRoute]
#[SkipCsrf]
class SmsWebhookController extends Controller
{
    private const MAX_ITEMS = 500;

    public function __construct(private SmsMaisService $sms, private SettingsService $settings, private RateLimitService $rate) {}

    #[HttpCode(200)]
    public function delivery(Request $request)
    {
        $this->rate->hit('webhook:smsmais:ip:'.$request->ip(), 600, 60);
        if (! $this->sms->webhookAuthorized($request->headers->get('Authorization'))) {
            throw new AppError(401, 'WEBHOOK_UNAUTHORIZED', 'Token do webhook inválido.');
        }
        $payload = json_decode((string) $request->getContent(), true);
        $items = is_array($payload) ? (array_is_list($payload) ? $payload : [$payload]) : [];
        $updated = 0;
        foreach (array_slice($items, 0, self::MAX_ITEMS) as $item) {
            $id = is_array($item) ? ($item['externalid'] ?? $item['externalId'] ?? null) : null;
            $status = is_array($item) ? ($item['delivery'] ?? $item['status'] ?? null) : null;
            if (! is_string($id) || $id === '' || strlen($id) > 64 || ! is_string($status) || $status === '') {
                continue;
            }
            $updated += SmsMessage::admin()->where('id', $id)->update(['status' => mb_substr(mb_strtolower(trim($status)), 0, 40)]);
        }
        $this->settings->set(SmsMaisService::SETTING_KEY.'.lastWebhook', ['at' => Carbon::now()->toISOString()]);

        return ['received' => count($items), 'updated' => $updated];
    }
}
