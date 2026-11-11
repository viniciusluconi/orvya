<?php

namespace App\Core\Support;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Models\AuditLog;

/**
 * Recibo de idempotência na auditoria, confirmado na mesma transação da criação (core/request-intent.ts).
 * Chamar dentro de Db::tx: o lock serializa a mesma intenção entre processos.
 */
final class RequestIntent
{
    private static function canonical(mixed $value): mixed
    {
        if (is_array($value)) {
            if (array_is_list($value)) {
                return array_map(self::canonical(...), $value);
            }
            uksort($value, static fn ($a, $b) => collator_compare(collator_create('en'), (string) $a, (string) $b));

            return array_map(self::canonical(...), $value);
        }

        return $value;
    }

    private static function json(mixed $value): string
    {
        return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /** @return array{id: string, fingerprint: string} */
    private static function identity(string $key, string $operation, mixed $input): array
    {
        if (! preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iD', $key)) {
            throw Errors::field('request', 'Identificador da solicitação inválido.');
        }
        $ctx = Ctx::get();

        return [
            'id' => 'intent_'.hash('sha256', self::json([$ctx->tenantId, $ctx->userId, $ctx->impersonatedBy, $operation, $key])),
            'fingerprint' => hash('sha256', $key.':'.self::json(self::canonical($input))),
        ];
    }

    /** @return array{ids: list<string>, replayed: bool}|null */
    public static function find(string $key, string $operation, mixed $input): ?array
    {
        ['id' => $id, 'fingerprint' => $fingerprint] = self::identity($key, $operation, $input);
        $receipt = AuditLog::on('pgsql')->find($id);
        if (! $receipt) {
            return null;
        }
        $after = is_array($receipt->after) ? $receipt->after : null;
        $ids = $after['ids'] ?? null;
        if ($receipt->tenantId !== Ctx::tenantId() || $receipt->actorId !== Ctx::userId() || ($after['fingerprint'] ?? null) !== $fingerprint || ! is_array($ids) || array_filter($ids, static fn ($v) => ! is_string($v)) !== []) {
            throw Errors::conflict('REQUEST_INTENT_CONFLICT', 'Esta solicitação já foi usada com outros dados. Confira o registro anterior antes de iniciar outra.');
        }

        return ['ids' => $ids, 'replayed' => true];
    }

    /**
     * @param  callable(): list<string>  $create
     * @return array{ids: list<string>, replayed: bool}
     */
    public static function accept(?string $key, string $operation, mixed $input, callable $create): array
    {
        if (! $key) {
            return ['ids' => $create(), 'replayed' => false];
        }
        ['id' => $id, 'fingerprint' => $fingerprint] = self::identity($key, $operation, $input);
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [$id]);
        $previous = self::find($key, $operation, $input);
        if ($previous) {
            return $previous;
        }
        $ids = $create();
        $ctx = Ctx::get();
        AuditLog::on('pgsql')->create([
            'id' => $id, 'tenantId' => Ctx::tenantId(), 'actorId' => Ctx::userId(), 'impersonatorId' => $ctx->impersonatedBy,
            'action' => 'request.accepted', 'entity' => $operation, 'entityId' => $ids[0],
            'after' => ['fingerprint' => $fingerprint, 'ids' => $ids], 'requestId' => $ctx->requestId,
        ]);

        return ['ids' => $ids, 'replayed' => false];
    }
}
