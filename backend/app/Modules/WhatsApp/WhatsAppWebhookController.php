<?php

namespace App\Modules\WhatsApp;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/**
 * Webhook da Meta (sem sessão nem CSRF): GET é a verificação do endereço (hub.challenge com o token de verificação);
 * POST traz as mensagens, os status e as mudanças em modelos, números e conta, assinado com o segredo do app.
 */
#[PublicRoute]
#[SkipCsrf]
class WhatsAppWebhookController extends Controller
{
    public function __construct(private WhatsAppWebhookService $webhooks) {}

    public function verify(Request $request)
    {
        return $this->webhooks->verify($request->query->all());
    }

    #[HttpCode(200)]
    public function receive(Request $request)
    {
        // Corpo bruto, byte a byte: a assinatura é calculada sobre ele, antes de qualquer conversão do JSON.
        return $this->webhooks->receive($request->getContent(), $request->header('X-Hub-Signature-256'));
    }
}
