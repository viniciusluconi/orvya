<?php

namespace App\Core\Http\Middleware;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Http\ResponseCookies;
use App\Core\Services\SessionService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** Identificador da requisição, cookie CSRF, contexto e cabeçalhos de segurança. */
class RequestContext
{
    public function __construct(private SessionService $sessions) {}

    public function handle(Request $request, Closure $next): Response
    {
        $requestId = 'req_'.bin2hex(random_bytes(8));
        ResponseCookies::reset();
        Ctx::enter(new RequestCtx($requestId, $request->ip(), (string) $request->header('user-agent', '')));
        $this->sessions->ensureCsrf($request);

        /** @var Response $response */
        $response = $next($request);

        $response->headers->set('X-Request-Id', $requestId);
        if (str_starts_with($request->getPathInfo(), '/api/v1/public/signatures')) {
            $response->headers->set('Cache-Control', 'private, no-store');
            $response->headers->set('Referrer-Policy', 'no-referrer');
        }
        foreach ([
            'Cross-Origin-Opener-Policy' => 'same-origin',
            'Cross-Origin-Resource-Policy' => 'same-site',
            'Origin-Agent-Cluster' => '?1',
            'X-Content-Type-Options' => 'nosniff',
            'X-DNS-Prefetch-Control' => 'off',
            'X-Download-Options' => 'noopen',
            'X-Frame-Options' => 'SAMEORIGIN',
            'X-Permitted-Cross-Domain-Policies' => 'none',
            'X-XSS-Protection' => '0',
        ] as $name => $value) {
            if (! $response->headers->has($name)) {
                $response->headers->set($name, $value);
            }
        }
        if (! $response->headers->has('Referrer-Policy')) {
            $response->headers->set('Referrer-Policy', 'no-referrer');
        }
        ResponseCookies::flush($response);

        return $response;
    }
}
