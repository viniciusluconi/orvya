<?php

namespace App\Modules\PublicSite;

use App\Core\Errors\AppError;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Rotas /public/site/* chamadas pelo servidor do site externo (servidor a servidor): exigem a chave de
 * `SITE_API_KEY` no cabeçalho `X-Site-Key` e, com ela, passam a valer o IP e o navegador do visitante repassados
 * pelo site ({@see SiteVisitor}).
 */
class SiteKey
{
    public function handle(Request $request, Closure $next): Response
    {
        $key = config('brand.site_api_key');
        if (! is_string($key) || $key === '') {
            throw new AppError(503, 'SITE_NOT_CONFIGURED', 'Integração do site não configurada.');
        }
        $sent = $request->headers->get('X-Site-Key');
        if (! is_string($sent) || $sent === '' || ! hash_equals($key, $sent)) {
            throw new AppError(401, 'SITE_KEY_INVALID', 'Chave do site inválida.');
        }
        SiteVisitor::capture($request);

        return $next($request);
    }
}
