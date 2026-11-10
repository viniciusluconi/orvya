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

/**
 * Barreira de manutenção antes da autenticação: bloqueia também login, webhooks e rotas públicas.
 *
 * O stream de tempo real não recebe o 503: com um status diferente de 200 o EventSource desiste de vez. A abertura
 * responde 200 só com `retry`, e o stream já aberto (`EventStream`) é encerrado do mesmo jeito, pelo `blocked()`.
 */
class DatabaseMaintenance
{
    private const STATUS = ['/api/v1/auth/me', '/api/v1/auth/csrf', '/api/v1/healthz', '/api/v1/livez', '/api/v1/readyz'];

    private const STREAM = '/api/v1/events/stream';

    /** Reconexão pedida ao navegador durante a manutenção: o mesmo prazo do `Retry-After`. */
    public const STREAM_RETRY_MS = 10000;

    private const MAINTENANCE = ['DATABASE_MAINTENANCE', 'O banco de dados está em manutenção. Aguarde alguns instantes e tente novamente.'];

    private const UNAVAILABLE = ['DATABASE_CONTROL_UNAVAILABLE', 'A configuração do banco está temporariamente indisponível.'];

    public function __construct(private DatabaseRuntime $runtime) {}

    public function handle(Request $request, Closure $next): Response
    {
        $path = $request->getPathInfo();
        $control = (bool) preg_match('#^/api/v1/superadmin/database(?:/|$)#D', $path);
        $status = $request->getMethod() === 'GET' && in_array($path, self::STATUS, true);
        $tracked = ! $control && ! $status;

        // Status e controle seguem disponíveis durante a manutenção e para diagnosticar o cadastro ilegível.
        $blocked = $tracked ? self::blocked() : null;
        if ($blocked !== null) {
            if ($request->getMethod() === 'GET' && $path === self::STREAM) {
                return self::streamRetry();
            }
            $response = self::error($request, ...$blocked);
            if ($blocked === self::MAINTENANCE) {
                $response->headers->set('Retry-After', (string) intdiv(self::STREAM_RETRY_MS, 1000));
            }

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

    /**
     * Código e mensagem do 503 quando a barreira está ativa (manutenção, seleção trocada depois que este processo
     * carregou a sua, ou cadastro ilegível); null quando o banco está livre. Usado também por processos longos.
     *
     * @return array{0: string, 1: string}|null
     */
    public static function blocked(): ?array
    {
        try {
            $state = DatabaseControl::read();
        } catch (Throwable) {
            return self::UNAVAILABLE;
        }
        $outdated = ($state['selection']['revision'] ?? 'environment') !== DatabaseControl::revision();

        return ! empty($state['operation']['maintenance']) || $outdated ? self::MAINTENANCE : null;
    }

    /** Abertura do stream durante a manutenção: nenhum evento, só o pedido de reconexão. */
    private static function streamRetry(): Response
    {
        return response('retry: '.self::STREAM_RETRY_MS."\n\n", 200, [
            'Content-Type' => 'text/event-stream; charset=utf-8',
            'Cache-Control' => 'no-cache, no-transform',
            'X-Accel-Buffering' => 'no',
        ]);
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
