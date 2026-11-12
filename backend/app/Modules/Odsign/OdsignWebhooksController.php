<?php

namespace App\Modules\Odsign;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Recepção dos webhooks do ODSign (sem sessão nem CSRF): a autenticidade vem do token da URL e do `X-Signature`. */
#[PublicRoute]
#[SkipCsrf]
class OdsignWebhooksController extends Controller
{
    public function __construct(private OdsignWebhooksService $webhooks) {}

    #[HttpCode(200)]
    public function receive(Request $request, string $tenantId, string $token)
    {
        // Corpo bruto, byte a byte: a assinatura é calculada sobre ele, antes de qualquer conversão do JSON.
        return $this->webhooks->receive($tenantId, $token, $request->getContent(), (string) $request->header('X-Signature', ''), (string) $request->header('X-Event', ''));
    }
}
