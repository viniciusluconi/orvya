<?php

namespace App\Modules\Email;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Rotas públicas do e-mail (sem sessão nem CSRF):
 *
 * - `GET /email/unsubscribe?t=` mostra a confirmação; `POST` desliga o aviso. O `POST` também atende o descadastro em
 *   um clique dos provedores (RFC 8058, `List-Unsubscribe-Post`), que chega sem corpo de formulário além do token.
 * - `POST /webhooks/hostinger-mail`: aviso de mensagem recebida da Mail API (o segredo do webhook vem como Bearer). O
 *   corpo não é usado: o aviso só enfileira a leitura da caixa, que confere tudo pela API.
 */
#[PublicRoute]
#[SkipCsrf]
class EmailPublicController extends Controller
{
    public function __construct(private MailApiSettings $settings, private JobsService $jobs, private AuditService $audit) {}

    public function unsubscribeForm(Request $request)
    {
        $token = (string) $request->query('t', '');
        $parsed = Unsubscribe::parse($token);
        if (! $parsed) {
            return $this->page('Link inválido', '<p>Este link de descadastro não é válido ou foi alterado. Você pode escolher os avisos que recebe em <a href="'.e(Unsubscribe::preferencesUrl()).'">Meu perfil › Notificações</a>.</p>', 400);
        }
        $label = e(Unsubscribe::label($parsed['prefKey']));

        return $this->page('Parar de receber por e-mail', '<p>Confirme para não receber mais por e-mail os avisos de <strong>'.$label.'</strong>. Eles continuam na área de notificações do Orvya.</p>'
            .'<form method="post" action="'.e(rtrim((string) config('app.url'), '/').'/api/v1/email/unsubscribe?t='.rawurlencode($token)).'"><button type="submit">Parar de receber</button></form>'
            .'<p class="muted">Para escolher outros avisos, acesse <a href="'.e(Unsubscribe::preferencesUrl()).'">Meu perfil › Notificações</a>.</p>');
    }

    #[HttpCode(200)]
    public function unsubscribe(Request $request)
    {
        $parsed = Unsubscribe::parse((string) ($request->query('t') ?? $request->input('t', '')));
        if (! $parsed) {
            return $this->page('Link inválido', '<p>Este link de descadastro não é válido ou foi alterado.</p>', 400);
        }
        $user = Unsubscribe::apply($parsed['userId'], $parsed['prefKey']);
        if ($user) {
            try {
                $this->audit->log(['action' => 'user.preferences.unsubscribe', 'entity' => 'UserPreference', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['email' => [$parsed['prefKey'] => false]]]);
            } catch (Throwable) {
                // O descadastro já valeu; a auditoria não pode desfazê-lo.
            }
        }
        $label = e(Unsubscribe::label($parsed['prefKey']));

        return $this->page('Pronto', '<p>Você não vai mais receber por e-mail os avisos de <strong>'.$label.'</strong>. Se mudar de ideia, é só ligar de novo em <a href="'.e(Unsubscribe::preferencesUrl()).'">Meu perfil › Notificações</a>.</p>');
    }

    #[HttpCode(202)]
    public function webhook(Request $request)
    {
        $secret = $this->settings->webhookSecret();
        $given = (string) $request->bearerToken();
        if (! $secret || $given === '' || ! hash_equals($secret, $given)) {
            return new Response('', 401);
        }
        $this->settings->updateInbox(['lastWebhookAt' => Carbon::now()->toIso8601String()]);
        try {
            // Um job por minuto basta: a leitura pega todas as mensagens novas de uma vez.
            $this->jobs->enqueue('email.inbox.sync', ['__tenantId' => null], ['jobId' => 'email-inbox-'.Carbon::now()->format('YmdHi'), 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 30000], 'removeOnComplete' => true, 'removeOnFail' => true]);
        } catch (Throwable $e) {
            Log::warning('E-mail: leitura da caixa não enfileirada pelo webhook', ['error' => $e->getMessage()]);
        }

        return ['ok' => true];
    }

    private function page(string $title, string $body, int $status = 200): Response
    {
        $t = e($title);
        $html = <<<HTML
<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{$t} · Orvya</title>
<style>body{margin:0;background:#f5f5f5;font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#2b2b2b}main{max-width:460px;margin:12vh auto;padding:32px;background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.08)}h1{font-size:22px;font-weight:600;margin:0 0 16px}p{font-size:15px;line-height:24px;margin:0 0 16px}.muted{color:#747474;font-size:13px;line-height:20px}a{color:#2781F6}button{background:#2781F6;color:#fff;border:0;border-radius:8px;padding:12px 20px;font:500 14px Inter,sans-serif;cursor:pointer;margin:0 0 16px}button:hover{background:#206ACA}.brand{font-weight:600;color:#2781F6;margin:0 0 24px;font-size:18px}</style></head>
<body><main><p class="brand">Orvya</p><h1>{$t}</h1>{$body}</main></body></html>
HTML;

        return new Response($html, $status, ['Content-Type' => 'text/html; charset=utf-8', 'Cache-Control' => 'no-store', 'X-Robots-Tag' => 'noindex']);
    }
}
