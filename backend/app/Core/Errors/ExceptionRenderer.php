<?php

namespace App\Core\Errors;

use App\Core\Context\Ctx;
use App\Core\Validation\ZodError;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use RedisException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/** Filtro global: toda falha da API sai no envelope único, como o AllExceptionsFilter original. */
final class ExceptionRenderer
{
    private const JSON_FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    public static function render(Throwable $e, Request $request): ?JsonResponse
    {
        if (! $request->is('api/*')) {
            return null;
        }

        [$status, $body] = self::classify($e);
        $response = new JsonResponse(['error' => array_filter($body, fn ($v) => $v !== null) + ['requestId' => Ctx::get()->requestId]], $status, [], self::JSON_FLAGS);
        if ($status === 503) {
            $response->headers->set('Retry-After', '5');
        }

        return $response;
    }

    /** @return array{0: int, 1: array{code: string, message: string, details?: mixed}} */
    private static function classify(Throwable $e): array
    {
        if ($e instanceof AppError) {
            return [$e->status, ['code' => $e->errorCode, 'message' => $e->getMessage(), 'details' => $e->details]];
        }
        if ($e instanceof ZodError) {
            return [422, ['code' => 'VALIDATION_ERROR', 'message' => Errors::VALIDATION_MESSAGE, 'details' => ['fieldErrors' => $e->fieldErrors()]]];
        }
        $message = $e->getMessage();
        if (str_contains($message, 'MATTER_RECORD_NUMBER_EXHAUSTED')) {
            return [422, ['code' => 'MATTER_RECORD_NUMBER_EXHAUSTED', 'message' => 'A numeração de fichas deste escritório atingiu o limite de 9999.']];
        }
        if (str_contains($message, 'MATTER_RECORD_NUMBER_IMMUTABLE')) {
            return [422, ['code' => 'MATTER_RECORD_NUMBER_IMMUTABLE', 'message' => 'O número da ficha é automático e não pode ser alterado.']];
        }
        if ($e instanceof ModelNotFoundException) {
            return [404, ['code' => 'NOT_FOUND', 'message' => 'Registro não encontrado.']];
        }
        // PDOException direta vem de commit recusado (FK diferida), fora do fluxo de QueryException.
        if ($e instanceof QueryException || $e instanceof \PDOException) {
            $state = (string) ($e instanceof \PDOException ? ($e->errorInfo[0] ?? $e->getCode()) : $e->getCode());
            if ($state === '23505') {
                return [409, ['code' => 'CONFLICT', 'message' => 'Já existe um registro com estes dados.', 'details' => ['target' => self::uniqueTarget($message)]]];
            }
            if ($state === '23503') {
                return [409, ['code' => 'IN_USE', 'message' => 'Este registro está vinculado a outros dados e não pode ser removido.']];
            }
            if (in_array($state, ['08001', '08006', '53300', '57P03'], true) || str_contains($message, 'server closed the connection') || str_contains($message, 'Connection refused')) {
                Log::warning('Banco sem conexão disponível ('.$state.')');

                return [503, ['code' => 'DATABASE_BUSY', 'message' => 'O sistema está sobrecarregado. Tente novamente em instantes.']];
            }
        }
        if ($e instanceof HttpExceptionInterface) {
            $status = $e->getStatusCode();
            if ($status === 405) {
                $status = 404;
            }

            return [$status, [
                'code' => match ($status) {
                    404 => 'NOT_FOUND', 413 => 'PAYLOAD_TOO_LARGE', 400 => 'BAD_REQUEST', default => 'HTTP_ERROR'
                },
                'message' => match ($status) {
                    404 => 'Recurso não encontrado.', 400 => 'Requisição inválida.', 413 => 'O arquivo excede o tamanho máximo permitido.', default => $message !== '' ? $message : Errors::GENERIC_ERROR_MESSAGE
                },
            ]];
        }
        if ($e instanceof RedisException || self::redisUnavailable($message)) {
            Log::warning('Redis indisponível: '.$message);

            return [503, ['code' => 'SERVICE_UNAVAILABLE', 'message' => 'Serviço temporariamente indisponível. Tente novamente em instantes.']];
        }
        Log::error($e);

        return [500, ['code' => 'INTERNAL', 'message' => Errors::GENERIC_ERROR_MESSAGE]];
    }

    private static function redisUnavailable(string $message): bool
    {
        return (bool) preg_match('/Fila temporariamente indisponível|read error on connection|Connection lost|went away/i', $message);
    }

    /** @return list<string>|null */
    private static function uniqueTarget(string $message): ?array
    {
        if (preg_match('/Key \((.+?)\)=/', $message, $m)) {
            return array_map(static fn ($c) => trim($c, ' "'), explode(',', $m[1]));
        }

        return null;
    }
}
