<?php

namespace App\Core\Errors;

/** Fábrica dos erros de domínio, com os mesmos códigos e mensagens da API original. */
final class Errors
{
    public const VALIDATION_MESSAGE = 'Revise os campos indicados';

    public const GENERIC_ERROR_MESSAGE = 'Não foi possível concluir a operação. Tente novamente.';

    public static function notFound(string $message = 'Registro não encontrado.', string $code = 'NOT_FOUND'): AppError
    {
        return new AppError(404, $code, $message);
    }

    public static function forbidden(string $message = 'Você não tem permissão para esta ação.', string $code = 'FORBIDDEN'): AppError
    {
        return new AppError(403, $code, $message);
    }

    /** Sessão sem escritório ativo numa operação que depende dele (mesmo código e mensagem do `AuthGuard`). */
    public static function noTenant(): AppError
    {
        return new AppError(403, 'NO_TENANT', 'Selecione um escritório para continuar.');
    }

    public static function unauthenticated(string $message = 'Sua sessão expirou. Entre novamente.'): AppError
    {
        return new AppError(401, 'UNAUTHENTICATED', $message);
    }

    /** @param array<string, mixed>|null $details */
    public static function conflict(string $code, string $message, ?array $details = null): AppError
    {
        return new AppError(409, $code, $message, $details);
    }

    /** @param array<string, mixed>|null $details */
    public static function rule(string $code, string $message, ?array $details = null): AppError
    {
        return new AppError(422, $code, $message, $details);
    }

    /** @param list<array{path: string, message: string}> $fieldErrors */
    public static function validation(array $fieldErrors, string $message = self::VALIDATION_MESSAGE): AppError
    {
        return new AppError(422, 'VALIDATION_ERROR', $message, ['fieldErrors' => $fieldErrors]);
    }

    public static function field(string $path, string $message): AppError
    {
        return new AppError(422, 'VALIDATION_ERROR', self::VALIDATION_MESSAGE, ['fieldErrors' => [['path' => $path, 'message' => $message]]]);
    }

    /** @param array<string, mixed>|null $details */
    public static function planLimit(string $message = 'Limite do plano atingido. Faça o upgrade do seu plano.', ?array $details = null): AppError
    {
        return new AppError(402, 'PLAN_LIMIT_REACHED', $message, $details);
    }

    public static function rateLimited(string $message = 'Muitas tentativas. Aguarde e tente novamente.'): AppError
    {
        return new AppError(429, 'RATE_LIMITED', $message);
    }

    /** @param array<string, mixed>|null $details */
    public static function upstream(string $message, ?array $details = null): AppError
    {
        return new AppError(502, 'UPSTREAM_ERROR', $message, $details);
    }
}
