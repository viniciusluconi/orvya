<?php

namespace App\Core\Http\Middleware;

use App\Core\Http\Multipart;
use App\Core\Support\Qs;
use App\Core\Validation\JsonShape;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Interpreta query string e corpo com as regras da API original:
 * parâmetros repetidos viram lista (o `$_GET` do PHP manteria só o último) e cada grupo de rotas tem limite próprio.
 */
class ParseRequest
{
    private const MAX_DEFAULT = 2 * 1024 * 1024;

    public function handle(Request $request, Closure $next): Response
    {
        $request->query->replace(Qs::parse((string) $request->server->get('QUERY_STRING', '')));

        $type = (string) $request->headers->get('Content-Type', '');
        if (str_contains($type, 'application/json')) {
            $content = $request->getContent();
            $this->assertSize($request, strlen($content));
            if ($content !== '') {
                $decoded = json_decode($content, true, 512, JSON_BIGINT_AS_STRING);
                if (json_last_error() !== JSON_ERROR_NONE || ! is_array($decoded)) {
                    throw new HttpException(400, 'Invalid JSON');
                }
                $request->attributes->set('orvya.body', $decoded);
                // Mesma carga, preservando `{}` × `[]`, só para a validação por esquema (REV-016).
                $request->attributes->set('orvya.json', JsonShape::decode($content));
            } else {
                $request->attributes->set('orvya.body', null);
            }
        } elseif (str_contains($type, 'application/x-www-form-urlencoded')) {
            $content = $request->getContent();
            $this->assertSize($request, strlen($content));
            // Os webhooks do original usam `urlencoded({ extended: false })`: chaves literais, sem aninhar (REV-021).
            $plain = str_starts_with($request->getPathInfo(), '/api/v1/webhooks');
            $request->attributes->set('orvya.body', $plain ? Qs::parsePlain($content) : Qs::parse($content));
            if ($request->request->count() === 0 && $content !== '') {
                // Com enable_post_data_reading = Off o PHP não preenche $_POST; mantém a mesma leitura.
                parse_str($content, $fields);
                $request->request->replace($fields);
            }
        } elseif (str_contains($type, 'multipart/form-data')) {
            $this->parseMultipart($request, $type);
        } elseif (! str_contains($type, 'multipart/form-data')) {
            $request->attributes->set('orvya.body', null);
        }

        return $next($request);
    }

    /**
     * Com `enable_post_data_reading = Off` (infra/php/php.ini) o corpo chega bruto e é interpretado por `Multipart`,
     * que preserva arquivos repetidos com o mesmo nome (REV-003). Se o PHP já preencheu `$_POST`/`$_FILES`,
     * o corpo bruto vem vazio e nada muda.
     */
    private function parseMultipart(Request $request, string $type): void
    {
        if ($request->files->count() > 0 || $request->request->count() > 0
            || ! preg_match('/boundary=(?:"([^"]+)"|([^;\s]+))/i', $type, $m)) {
            return;
        }
        $content = $request->getContent();
        if ($content === '') {
            return;
        }
        $limit = Multipart::iniBytes((string) ini_get('post_max_size'));
        if ($limit > 0 && strlen($content) > $limit) {
            throw new HttpException(413, 'Payload too large');
        }
        $parsed = Multipart::parse($content, $m[1] !== '' ? $m[1] : $m[2]);
        $request->request->replace($parsed['fields']);
        $request->files->replace($parsed['files']);
    }

    private function assertSize(Request $request, int $size): void
    {
        $path = $request->getPathInfo();
        $limit = match (true) {
            str_starts_with($path, '/api/v1/webhooks') => 256 * 1024,
            str_starts_with($path, '/api/v1/public/signatures') => 8 * 1024 * 1024,
            str_starts_with($path, '/api/v1/platform/signature-certificate') => 4 * 1024 * 1024,
            default => self::MAX_DEFAULT,
        };
        if ($size > $limit) {
            throw new HttpException(413, 'Payload too large');
        }
    }
}
