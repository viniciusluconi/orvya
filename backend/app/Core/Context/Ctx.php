<?php

namespace App\Core\Context;

use RuntimeException;

/**
 * Contexto corrente. No PHP cada requisição e cada job têm um único fluxo de execução,
 * então uma referência estática com restauração ao sair cumpre o papel do AsyncLocalStorage original.
 */
final class Ctx
{
    private static ?RequestCtx $current = null;

    public static function enter(RequestCtx $ctx): void
    {
        self::$current = $ctx;
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function run(RequestCtx $ctx, callable $fn): mixed
    {
        $previous = self::$current;
        self::$current = $ctx;
        try {
            return $fn();
        } finally {
            self::$current = $previous;
        }
    }

    public static function get(): RequestCtx
    {
        return self::$current ??= new RequestCtx('none');
    }

    /**
     * Executa no contexto de um escritório (jobs, worker e seeds).
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @param  array<string, mixed>  $extra
     * @return T
     */
    public static function runAsTenant(string $tenantId, callable $fn, array $extra = []): mixed
    {
        $parent = self::$current;
        $ctx = $parent ? clone $parent : new RequestCtx('job_'.(int) (microtime(true) * 1000));
        foreach ($extra as $key => $value) {
            $ctx->{$key} = $value;
        }
        $ctx->tenantId = $tenantId;

        return self::run($ctx, $fn);
    }

    /**
     * Executa como sistema (sem usuário, vínculo ou impersonação), sem alterar o contexto de quem chamou.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function asSystem(callable $fn): mixed
    {
        $parent = self::$current;
        $ctx = $parent ? clone $parent : new RequestCtx('job_'.(int) (microtime(true) * 1000));
        foreach (['userId', 'userName', 'platformRole', 'platformAreas', 'isPrimarySuperAdmin', 'sessionId', 'member', 'impersonatedBy', 'impersonationMode', 'portalContactId'] as $field) {
            $ctx->{$field} = null;
        }

        return self::run($ctx, $fn);
    }

    public static function tenantId(): string
    {
        $tenant = self::$current?->tenantId;
        if (! $tenant) {
            throw new RuntimeException('Contexto sem escritório (tenantId)');
        }

        return $tenant;
    }

    public static function userId(): string
    {
        $user = self::$current?->userId;
        if (! $user) {
            throw new RuntimeException('Contexto sem usuário');
        }

        return $user;
    }

    public static function member(): MemberCtx
    {
        $member = self::$current?->member;
        if (! $member) {
            throw new RuntimeException('Contexto sem vínculo de escritório');
        }

        return $member;
    }
}
