<?php

namespace App\Modules\Odsign;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/**
 * Recepção dos eventos do aplicativo do ODSign (sem sessão nem CSRF): a autenticidade vem do `X-Signature`, com o
 * segredo dos eventos do aplicativo Orvya.
 */
#[PublicRoute]
#[SkipCsrf]
class OdsignWebhooksController extends Controller
{
    public function __construct(private OdsignWebhooksService $webhooks) {}

    #[HttpCode(200)]
    public function receive(Request $request)
    {
        // Corpo bruto, byte a byte: a assinatura é calculada sobre ele, antes de qualquer conversão do JSON.
        return $this->webhooks->receive($request->getContent(), (string) $request->header('X-Signature', ''), (string) $request->header('X-Event', ''), (string) $request->header('X-Delivery', ''));
    }
}
