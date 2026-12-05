<?php

namespace App\Modules\Support\Inbox;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\SkipCsrf;
use App\Core\Http\Controller;
use App\Models\SupportInbox;
use App\Modules\Support\Schemas;
use App\Modules\Support\SupportMedia;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\HeaderUtils;
use Symfony\Component\HttpFoundation\Response;

/**
 * API pública do widget (`/api/v1/widget/*`, como a `api/v1/widget` do Chatwoot), sem sessão nem CSRF: o token público
 * da caixa em `X-Website-Token` e o do visitante em `X-Widget-Token`. A página do widget é do próprio app (mesma
 * origem): o site que embute só carrega o SDK e o iframe. `frame` é a consulta do nginx (`auth_request`) que monta o
 * `frame-ancestors` da página com os domínios permitidos da caixa.
 */
#[PublicRoute]
#[SkipCsrf]
class WidgetController extends Controller
{
    public const WEBSITE_HEADER = 'X-Website-Token';

    public function __construct(private WidgetService $widget) {}

    private function inbox(Request $request): SupportInbox
    {
        return $this->widget->inbox((string) ($request->header(self::WEBSITE_HEADER) ?? $request->query('websiteToken', '')));
    }

    private static function token(Request $request): ?string
    {
        $token = $request->header(WidgetToken::HEADER);

        return is_string($token) && $token !== '' ? $token : null;
    }

    #[HttpCode(200)]
    public function config(Request $request)
    {
        return $this->widget->config($this->inbox($request), self::token($request));
    }

    public function messages(Request $request)
    {
        $q = $this->query(Schemas::widgetPoll(), $request);

        return $this->widget->poll($this->inbox($request), self::token($request), (int) ($q['after'] ?? 0), isset($q['before']) ? (int) $q['before'] : null);
    }

    #[HttpCode(200)]
    public function send(Request $request)
    {
        $inbox = $this->inbox($request);
        $input = $this->body(Schemas::widgetMessage(), $request);

        return $this->widget->send($inbox, self::token($request), (string) $request->ip(), $input);
    }

    /** Arquivo do visitante (multipart com `file` e `caption`). */
    #[HttpCode(200)]
    public function upload(Request $request)
    {
        $inbox = $this->inbox($request);
        $file = $this->uploaded('file', SupportMedia::MAX_UPLOAD) ?? throw Errors::field('file', 'Escolha o arquivo.');
        $input = self::validated(Schemas::caption(), self::rawBody($request));

        return $this->widget->upload($inbox, self::token($request), (string) $request->ip(), $file, $input['caption'] ?? null);
    }

    public function file(Request $request, string $id)
    {
        [$contents, $mime, $name] = $this->widget->file($this->inbox($request), self::token($request), $id);
        $inline = ! $request->boolean('download') && SupportMedia::inline($mime);
        $name = trim((string) preg_replace('/[\x00-\x1F\x7F\/\\\\"%]+/u', ' ', $name)) ?: 'arquivo';
        $fallback = trim((string) preg_replace('/[^\x20-\x7E]+/', '', Str::ascii($name))) ?: 'arquivo';

        return new Response($contents, 200, [
            'Content-Type' => $inline ? $mime : 'application/octet-stream',
            'Content-Disposition' => HeaderUtils::makeDisposition($inline ? 'inline' : 'attachment', $name, $fallback),
            'Content-Security-Policy' => "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, max-age=3600',
        ]);
    }

    /** `setUser` do SDK. */
    #[HttpCode(200)]
    public function setUser(Request $request)
    {
        $inbox = $this->inbox($request);
        $input = $this->body(Schemas::widgetSetUser(), $request);

        return $this->widget->setUser($inbox, self::token($request), (string) $request->ip(), $input);
    }

    /** Formulário inicial e `setUser` sem identificador. */
    public function contact(Request $request)
    {
        $inbox = $this->inbox($request);
        $input = $this->body(Schemas::widgetContact(), $request);

        return $this->widget->updateContact($inbox, self::token($request), $input);
    }

    #[HttpCode(204)]
    public function typing(Request $request)
    {
        $inbox = $this->inbox($request);
        $input = $this->body(Schemas::widgetTyping(), $request);
        $this->widget->typing($inbox, self::token($request), (bool) $input['typing']);

        return null;
    }

    #[HttpCode(204)]
    public function seen(Request $request)
    {
        $this->widget->seen($this->inbox($request), self::token($request));

        return null;
    }

    #[HttpCode(200)]
    public function react(Request $request)
    {
        $input = $this->body(Schemas::reaction(), $request);

        return $this->widget->react($this->inbox($request), self::token($request), (string) ($input['messageId'] ?? ''), $input['emoji'] ?? null);
    }

    #[HttpCode(200)]
    public function end(Request $request)
    {
        return $this->widget->end($this->inbox($request), self::token($request));
    }

    #[HttpCode(204)]
    public function transcript(Request $request)
    {
        $this->widget->transcript($this->inbox($request), self::token($request));

        return null;
    }

    /**
     * Rota interna do relay de tempo real (`services/realtime`, pelo listener 8090 do nginx, com o `REALTIME_TOKEN`):
     * confere o token da caixa e o do visitante e devolve o canal do visitante no Redis.
     */
    public function streamAuthorize(Request $request)
    {
        $expected = (string) config('orvya.realtime_token');
        if ($expected === '' || ! hash_equals($expected, (string) $request->header('X-Realtime-Token', ''))) {
            throw Errors::notFound();
        }
        $inbox = $this->widget->inbox((string) $request->query('websiteToken', ''));
        $v = $this->widget->visitor($inbox, (string) $request->query('token', '')) ?? throw Errors::notFound();

        return ['channel' => WidgetEvents::channel($v->id)];
    }

    /**
     * Consulta do nginx antes de servir a página do widget: 204 com `X-Widget-Ancestors` (o `frame-ancestors` da
     * caixa: os domínios permitidos ou `*`) e `X-Widget-Webview` (1: aceita WebView de app); 404 com o token errado.
     * O nginx manda a URL original em `X-Original-URI`.
     */
    #[HttpCode(204)]
    public function frame(Request $request)
    {
        parse_str((string) parse_url((string) $request->header('X-Original-URI', ''), PHP_URL_QUERY), $query);
        $token = is_string($query['websiteToken'] ?? null) ? $query['websiteToken'] : (string) $request->query('websiteToken', '');
        $inbox = $this->widget->inbox($token);
        $domains = is_array($inbox->allowedDomains) ? array_values($inbox->allowedDomains) : [];
        $origin = (string) $request->header('Origin', '');
        $webview = $inbox->allowMobileWebview && ($origin === '' || $origin === 'null' || str_starts_with($origin, 'file://'));
        // O próprio app (chat do suporte para os escritórios) sempre pode embutir.
        $ancestors = $domains && ! $webview ? "'self' ".implode(' ', array_map(static fn (string $d) => str_contains($d, '://') ? $d : 'https://'.$d, $domains)) : '*';

        return response()->noContent()->withHeaders(['X-Widget-Ancestors' => $ancestors, 'Cache-Control' => 'no-store']);
    }
}
