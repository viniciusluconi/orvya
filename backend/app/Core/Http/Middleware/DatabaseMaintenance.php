<?php

namespace App\Core\Http\Middleware;

use App\Core\Database\DatabaseControl;
use App\Core\Database\DatabaseRuntime;
use App\Core\Errors\AppError;
use App\Core\Errors\ExceptionRenderer;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Barreira de manutenção antes da autenticação: bloqueia também login, webhooks e rotas públicas. */
class DatabaseMaintenance
{
    private const STATUS = ['/api/v1/auth/me', '/api/v1/auth/csrf', '/api/v1/healthz', '/api/v1/livez', '/api/v1/readyz'];

    public function __construct(private DatabaseRuntime $runtime) {}

    public function handle(Request $request, Closure $next): Response
    {
        $path = $request->getPathInfo();
        $control = (bool) preg_match('#^/api/v1/superadmin/database(?:/|$)#D', $path);
        $status = $request->getMethod() === 'GET' && in_array($path, self::STATUS, true);
        $tracked = ! $control && ! $status;

        try {
            $state = DatabaseControl::read();
        } catch (Throwable) {
            // Status e controle seguem disponíveis para diagnosticar o cadastro ilegível.
            if (! $tracked) {
                return $next($request);
            }

            return self::error($request, 'DATABASE_CONTROL_UNAVAILABLE', 'A configuração do banco está temporariamente indisponível.');
        }
        $outdated = ($state['selection']['revision'] ?? 'environment') !== DatabaseControl::revision();
        if ($tracked && (! empty($state['operation']['maintenance']) || $outdated)) {
            $response = self::error($request, 'DATABASE_MAINTENANCE', 'O banco de dados está em manutenção. Aguarde alguns instantes e tente novamente.');
            $response->headers->set('Retry-After', '10');

            return $response;
        }

        $requests = $this->presence(fn () => $tracked ? $this->runtime->enter() : 0);
        $this->presence(function () use ($requests) {
            $this->runtime->heartbeat('api', $requests);

            return 0;
        });
        try {
            $response = $next($request);
        } finally {
            if ($tracked) {
                $this->presence(fn () => $this->runtime->leave());
            }
        }
        if ($control) {
            $response->headers->set('Cache-Control', 'no-store');
        }

        return $response;
    }

    /** Envelope único dos erros da API, com o requestId (o renderizador padrão; antes saía sem ele e com acentos escapados). */
    private static function error(Request $request, string $code, string $message): Response
    {
        return ExceptionRenderer::render(new AppError(503, $code, $message), $request)
            ?? response()->json(['error' => ['code' => $code, 'message' => $message]], 503);
    }

    /** Sem Redis a API precisa responder mesmo assim: a presença é só uma confirmação periódica. */
    private function presence(Closure $fn): int
    {
        try {
            return $fn();
        } catch (Throwable) {
            return 0;
        }
    }
}
